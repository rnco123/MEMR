-- Partner prices, bookings and Partner Credit. Additive only.
--
-- Every table is service-role only (row security on, no policies). The functions are
-- SECURITY INVOKER on purpose: called with a browser key they see no rows and refuse.

ALTER TABLE public.partner_settings
  ADD COLUMN IF NOT EXISTS slot_minutes INTEGER NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 5 AND 240),
  ADD COLUMN IF NOT EXISTS slot_capacity INTEGER NOT NULL DEFAULT 1 CHECK (slot_capacity BETWEEN 1 AND 50);

-- A price change is a new row; the newest row per service is the current one.
CREATE TABLE IF NOT EXISTS public.partner_prices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  service_id BIGINT NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
  price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
  -- covered: Partner Credit pays. approval: pays once someone approves. patient_pays: never.
  coverage TEXT NOT NULL CHECK (coverage IN ('covered', 'approval', 'patient_pays', 'urgent_care')),
  offered BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL
);
CREATE INDEX IF NOT EXISTS partner_prices_current_idx ON public.partner_prices (tenant_id, service_id, id DESC);

CREATE TABLE IF NOT EXISTS public.partner_bookings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  appointment_id BIGINT NOT NULL UNIQUE REFERENCES public.appointments(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  service_id BIGINT NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
  visit_date DATE NOT NULL,
  visit_time TIME NOT NULL,
  -- What the partner typed. Kept here and never written over an existing chart.
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  date_of_birth DATE NOT NULL,
  sex TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  reason TEXT NOT NULL,
  -- The terms on the day it was booked, so a later price change never alters it.
  price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
  coverage TEXT NOT NULL,
  -- not_used: staff moved the visit to the clinic, so the partner is not billed.
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'cancelled', 'not_used')),
  request_key TEXT NOT NULL,
  booked_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, request_key)
);
CREATE INDEX IF NOT EXISTS partner_bookings_day_idx ON public.partner_bookings (location_id, visit_date, status);
CREATE INDEX IF NOT EXISTS partner_bookings_tenant_idx ON public.partner_bookings (tenant_id, visit_date DESC);

CREATE TABLE IF NOT EXISTS public.partner_booking_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES public.partner_bookings(id) ON DELETE RESTRICT,
  event TEXT NOT NULL,
  actor_id UUID,
  actor_name TEXT,
  reason TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_booking_events_booking_idx ON public.partner_booking_events (booking_id, id);

CREATE TABLE IF NOT EXISTS public.partner_credit_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  -- 1, 2, 3 ... per partner; shown as PC-<CODE>-000123.
  entry_no BIGINT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('monthly', 'top_up', 'charge', 'reversal', 'expiry')),
  amount_cents BIGINT NOT NULL,
  balance_after_cents BIGINT NOT NULL,
  booking_id BIGINT REFERENCES public.partner_bookings(id) ON DELETE RESTRICT,
  item_key TEXT,
  item_name TEXT,
  location_id BIGINT REFERENCES public.locations(id) ON DELETE RESTRICT,
  reverses_entry_id BIGINT UNIQUE REFERENCES public.partner_credit_entries(id) ON DELETE RESTRICT,
  period DATE,
  note TEXT,
  approved_by TEXT,
  request_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entry_no),
  UNIQUE (tenant_id, request_key),
  CHECK (CASE kind WHEN 'monthly' THEN amount_cents > 0 AND period IS NOT NULL
                   WHEN 'top_up' THEN amount_cents > 0
                   WHEN 'charge' THEN amount_cents <= 0 AND booking_id IS NOT NULL AND item_key IS NOT NULL
                   WHEN 'reversal' THEN amount_cents >= 0 AND reverses_entry_id IS NOT NULL
                   ELSE amount_cents <= 0 END)
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_credit_one_monthly_idx
  ON public.partner_credit_entries (tenant_id, period) WHERE kind = 'monthly';
CREATE INDEX IF NOT EXISTS partner_credit_booking_idx ON public.partner_credit_entries (booking_id);

ALTER TABLE public.partner_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_booking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_credit_entries ENABLE ROW LEVEL SECURITY;

-- Money entries, price history and booking history can only be added to.
CREATE OR REPLACE FUNCTION public.partner_refuse_rewrite()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'PARTNER_APPEND_ONLY: % rows cannot be changed or removed', TG_TABLE_NAME;
END;
$$;
CREATE OR REPLACE TRIGGER partner_credit_append_only BEFORE UPDATE OR DELETE ON public.partner_credit_entries
  FOR EACH ROW EXECUTE FUNCTION public.partner_refuse_rewrite();
CREATE OR REPLACE TRIGGER partner_prices_append_only BEFORE UPDATE OR DELETE ON public.partner_prices
  FOR EACH ROW EXECUTE FUNCTION public.partner_refuse_rewrite();
CREATE OR REPLACE TRIGGER partner_events_append_only BEFORE UPDATE OR DELETE ON public.partner_booking_events
  FOR EACH ROW EXECUTE FUNCTION public.partner_refuse_rewrite();

CREATE OR REPLACE FUNCTION public.partner_credit_balance(p_tenant_id BIGINT)
RETURNS BIGINT LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((SELECT balance_after_cents FROM public.partner_credit_entries
                   WHERE tenant_id = p_tenant_id ORDER BY entry_no DESC LIMIT 1), 0);
$$;

-- The only way credit moves. Locks the partner, so concurrent calls line up, and
-- returns the existing entry when the same request arrives twice.
CREATE OR REPLACE FUNCTION public.partner_credit_post(
  p_tenant_id BIGINT, p_kind TEXT, p_amount_cents BIGINT, p_request_key TEXT, p_created_by TEXT,
  p_booking_id BIGINT DEFAULT NULL, p_item_key TEXT DEFAULT NULL, p_item_name TEXT DEFAULT NULL,
  p_reverses_entry_id BIGINT DEFAULT NULL, p_period DATE DEFAULT NULL,
  p_note TEXT DEFAULT NULL, p_approved_by TEXT DEFAULT NULL
) RETURNS public.partner_credit_entries
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_entry public.partner_credit_entries;
  v_original public.partner_credit_entries;
  v_booking public.partner_bookings;
  v_amount BIGINT := p_amount_cents;
  v_location BIGINT;
  v_no BIGINT;
BEGIN
  PERFORM 1 FROM public.partner_settings WHERE tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_NOT_FOUND'; END IF;

  SELECT * INTO v_entry FROM public.partner_credit_entries
  WHERE tenant_id = p_tenant_id AND request_key = p_request_key;
  IF FOUND THEN
    IF v_entry.kind <> p_kind THEN RAISE EXCEPTION 'PARTNER_REQUEST_KEY_REUSED'; END IF;
    RETURN v_entry;
  END IF;

  IF p_kind = 'top_up' AND v_amount < 100000 THEN RAISE EXCEPTION 'PARTNER_TOP_UP_TOO_SMALL'; END IF;

  IF p_kind = 'charge' THEN
    SELECT * INTO v_booking FROM public.partner_bookings
    WHERE id = p_booking_id AND tenant_id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
    IF v_booking.status NOT IN ('booked', 'arrived') THEN RAISE EXCEPTION 'PARTNER_BOOKING_CLOSED'; END IF;
    v_amount := -abs(v_amount);
    v_location := v_booking.location_id;
    -- One live charge per item on a visit; a reversed one may be charged again.
    SELECT c.* INTO v_entry FROM public.partner_credit_entries c
    WHERE c.booking_id = p_booking_id AND c.item_key = p_item_key AND c.kind = 'charge'
      AND NOT EXISTS (SELECT 1 FROM public.partner_credit_entries r WHERE r.reverses_entry_id = c.id);
    IF FOUND THEN RETURN v_entry; END IF;
  ELSIF p_kind = 'reversal' THEN
    SELECT * INTO v_original FROM public.partner_credit_entries
    WHERE id = p_reverses_entry_id AND tenant_id = p_tenant_id AND kind = 'charge';
    IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_CHARGE_NOT_FOUND'; END IF;
    SELECT * INTO v_entry FROM public.partner_credit_entries WHERE reverses_entry_id = v_original.id;
    IF FOUND THEN RETURN v_entry; END IF;
    v_amount := -v_original.amount_cents;
    v_location := v_original.location_id;
  END IF;

  SELECT COALESCE(max(entry_no), 0) + 1 INTO v_no
  FROM public.partner_credit_entries WHERE tenant_id = p_tenant_id;

  INSERT INTO public.partner_credit_entries (
    tenant_id, entry_no, kind, amount_cents, balance_after_cents, booking_id, item_key, item_name,
    location_id, reverses_entry_id, period, note, approved_by, request_key, created_by)
  VALUES (
    p_tenant_id, v_no, p_kind, v_amount, public.partner_credit_balance(p_tenant_id) + v_amount,
    COALESCE(p_booking_id, v_original.booking_id), COALESCE(p_item_key, v_original.item_key),
    COALESCE(p_item_name, v_original.item_name), v_location, p_reverses_entry_id, p_period,
    p_note, p_approved_by, p_request_key, p_created_by)
  RETURNING * INTO v_entry;
  RETURN v_entry;
END;
$$;

CREATE OR REPLACE FUNCTION public.partner_book(
  p_tenant_id BIGINT, p_booked_by UUID, p_booked_by_name TEXT, p_request_key TEXT,
  p_location_id BIGINT, p_service_id BIGINT, p_date DATE, p_time TIME,
  p_first_name TEXT, p_last_name TEXT, p_date_of_birth DATE, p_sex TEXT,
  p_phone TEXT, p_email TEXT, p_reason TEXT
) RETURNS BIGINT
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_settings public.partner_settings;
  v_price public.partner_prices;
  v_booking_id BIGINT;
  v_patient_id BIGINT;
  v_matches BIGINT[];
  v_appointment_id BIGINT;
  v_taken INTEGER;
BEGIN
  SELECT * INTO v_settings FROM public.partner_settings WHERE tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND OR v_settings.status <> 'active' THEN RAISE EXCEPTION 'PARTNER_SUSPENDED'; END IF;

  SELECT id INTO v_booking_id FROM public.partner_bookings
  WHERE tenant_id = p_tenant_id AND request_key = p_request_key;
  IF FOUND THEN RETURN v_booking_id; END IF;

  IF public.partner_credit_balance(p_tenant_id) <= 0 THEN RAISE EXCEPTION 'PARTNER_CREDIT_EMPTY'; END IF;

  PERFORM 1 FROM public.partner_locations pl JOIN public.locations l ON l.id = pl.location_id
  WHERE pl.tenant_id = p_tenant_id AND pl.location_id = p_location_id AND pl.allowed AND l.is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_LOCATION_NOT_ALLOWED'; END IF;

  SELECT * INTO v_price FROM public.partner_prices
  WHERE tenant_id = p_tenant_id AND service_id = p_service_id ORDER BY id DESC LIMIT 1;
  IF NOT FOUND OR NOT v_price.offered OR NOT EXISTS (
    SELECT 1 FROM public.location_services WHERE location_id = p_location_id AND service_id = p_service_id
  ) THEN RAISE EXCEPTION 'PARTNER_SERVICE_NOT_OFFERED'; END IF;

  -- Different partners share a clinic's day, so the slot itself is locked too.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('partner_slot:' || p_location_id || ':' || p_date, 0));
  SELECT count(*) INTO v_taken FROM public.appointments
  WHERE location_id = p_location_id AND appointment_date = p_date
    AND status IS DISTINCT FROM 'cancelled'
    AND appointment_time >= p_time
    AND appointment_time < p_time + pg_catalog.make_interval(mins => v_settings.slot_minutes);
  IF v_taken >= v_settings.slot_capacity THEN RAISE EXCEPTION 'PARTNER_SLOT_TAKEN'; END IF;

  -- Reuse a chart only when birth date, phone and full name all agree on exactly one,
  -- and never write to it. The caller is told "booked" either way.
  SELECT pg_catalog.array_agg(id) INTO v_matches FROM public.patients
  WHERE date_of_birth = p_date_of_birth
    AND pg_catalog.right(pg_catalog.regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10)
      = pg_catalog.right(pg_catalog.regexp_replace(p_phone, '\D', '', 'g'), 10)
    AND pg_catalog.lower(pg_catalog.btrim(first_name)) = pg_catalog.lower(pg_catalog.btrim(p_first_name))
    AND pg_catalog.lower(pg_catalog.btrim(last_name)) = pg_catalog.lower(pg_catalog.btrim(p_last_name));

  IF pg_catalog.cardinality(v_matches) = 1 THEN
    v_patient_id := v_matches[1];
  ELSE
    INSERT INTO public.patients (first_name, last_name, date_of_birth, gender, phone, email, location_id, created_by_source)
    VALUES (pg_catalog.btrim(p_first_name), pg_catalog.btrim(p_last_name), p_date_of_birth,
            p_sex::public.gender_enum, p_phone, p_email, p_location_id, 'Direct')
    RETURNING id INTO v_patient_id;
  END IF;

  INSERT INTO public.appointments (
    patient_id, location_id, service_id, onsite_type, appointment_date, appointment_time, duration_minutes, booked_via)
  VALUES (v_patient_id, p_location_id, p_service_id, 'onsite', p_date, p_time, v_settings.slot_minutes, 'partner')
  RETURNING id INTO v_appointment_id;

  INSERT INTO public.partner_bookings (
    tenant_id, appointment_id, location_id, service_id, visit_date, visit_time, first_name, last_name,
    date_of_birth, sex, phone, email, reason, price_cents, coverage, request_key, booked_by)
  VALUES (
    p_tenant_id, v_appointment_id, p_location_id, p_service_id, p_date, p_time, pg_catalog.btrim(p_first_name),
    pg_catalog.btrim(p_last_name), p_date_of_birth, p_sex, p_phone, p_email, p_reason,
    v_price.price_cents, v_price.coverage, p_request_key, p_booked_by)
  RETURNING id INTO v_booking_id;

  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name)
  VALUES (v_booking_id, 'booked', p_booked_by, p_booked_by_name);
  RETURN v_booking_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.partner_cancel_booking(
  p_tenant_id BIGINT, p_booking_id BIGINT, p_actor_id UUID, p_actor_name TEXT, p_reason TEXT
) RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_booking public.partner_bookings;
BEGIN
  SELECT * INTO v_booking FROM public.partner_bookings
  WHERE id = p_booking_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  IF v_booking.status = 'cancelled' THEN RETURN; END IF;
  -- Once the clinic has started the visit, only the clinic can change it.
  IF v_booking.status <> 'booked'
     OR EXISTS (SELECT 1 FROM public.encounters WHERE appointment_id = v_booking.appointment_id) THEN
    RAISE EXCEPTION 'PARTNER_VISIT_STARTED';
  END IF;
  UPDATE public.appointments SET status = 'cancelled', cancelled_at = now() WHERE id = v_booking.appointment_id;
  UPDATE public.partner_bookings SET status = 'cancelled', updated_at = now() WHERE id = p_booking_id;
  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name, reason)
  VALUES (p_booking_id, 'cancelled', p_actor_id, p_actor_name, p_reason);
END;
$$;
