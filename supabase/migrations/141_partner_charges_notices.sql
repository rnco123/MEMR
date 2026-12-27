-- Partner visit charges, email notices and termination. Additive only.

ALTER TABLE public.partner_settings
  ADD COLUMN IF NOT EXISTS terminated_at TIMESTAMPTZ,
  -- Unused credit is kept for 6 months after termination, then expires.
  ADD COLUMN IF NOT EXISTS credit_expires_on DATE;

-- One row per bill, alert or statement, so each is emailed once even with several servers.
CREATE TABLE IF NOT EXISTS public.partner_notices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  notice_key TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, notice_key)
);
ALTER TABLE public.partner_notices ENABLE ROW LEVEL SECURITY;

-- True for exactly one caller. A failed or abandoned send may be claimed again, each time
-- after a longer wait, for about 11 hours.
CREATE OR REPLACE FUNCTION public.partner_claim_notice(p_tenant_id BIGINT, p_notice_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.partner_notices AS n (tenant_id, notice_key) VALUES (p_tenant_id, p_notice_key)
  ON CONFLICT (tenant_id, notice_key) DO UPDATE
    SET state = 'sending', attempts = n.attempts + 1, updated_at = now()
    WHERE n.state <> 'sent' AND n.attempts < 10
      AND n.updated_at < now() - pg_catalog.make_interval(mins => 15 * n.attempts);
  RETURN FOUND;
END;
$$;

-- Charges a visit to Partner Credit, all lines or none. The rules live here so MEMR and the
-- front desk (through mcm-bridge) cannot disagree:
--   the booked service      : price agreed when it was booked
--   any other listed service: today's list price, needs an approval or urgent care
--   anything else           : the given price, needs an approval or urgent care
-- p_items: [{ "service_id"?, "key"?, "name"?, "amount_cents"?, "approved_by"?, "urgent_care_by"? }]
-- A visit already booked is charged even when that takes the balance below zero; new
-- bookings stay blocked until credit is added.
CREATE OR REPLACE FUNCTION public.partner_charge_visit(
  p_tenant_id BIGINT, p_booking_id BIGINT, p_items JSONB, p_request_key TEXT, p_created_by TEXT
) RETURNS SETOF public.partner_credit_entries
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_price public.partner_prices;
  v_item JSONB;
  v_service BIGINT;
  v_key TEXT;
  v_name TEXT;
  v_amount BIGINT;
  v_approval TEXT;
  v_urgent TEXT;
  v_needs_approval BOOLEAN;
BEGIN
  PERFORM 1 FROM public.partner_settings WHERE tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_NOT_FOUND'; END IF;
  SELECT * INTO v_booking FROM public.partner_bookings
  WHERE id = p_booking_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  IF v_booking.status NOT IN ('booked', 'arrived') THEN RAISE EXCEPTION 'PARTNER_BOOKING_CLOSED'; END IF;
  IF pg_catalog.jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'PARTNER_NO_ITEMS';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_service := (v_item->>'service_id')::BIGINT;
    v_approval := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'approved_by', '')), '');
    v_urgent := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'urgent_care_by', '')), '');
    v_name := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'name', '')), '');
    v_amount := (v_item->>'amount_cents')::BIGINT;
    v_needs_approval := TRUE;

    IF v_service IS NOT NULL THEN
      v_key := 'service:' || v_service;
      SELECT COALESCE(title_en, v_name) INTO v_name FROM public.services WHERE id = v_service;
      IF v_service = v_booking.service_id THEN
        IF v_booking.coverage = 'patient_pays' THEN RAISE EXCEPTION 'PARTNER_NOT_COVERED'; END IF;
        v_amount := v_booking.price_cents;
        v_needs_approval := v_booking.coverage = 'approval';
      ELSE
        SELECT * INTO v_price FROM public.partner_prices
        WHERE tenant_id = p_tenant_id AND service_id = v_service ORDER BY id DESC LIMIT 1;
        IF FOUND THEN
          IF v_price.coverage = 'patient_pays' THEN RAISE EXCEPTION 'PARTNER_NOT_COVERED'; END IF;
          v_amount := v_price.price_cents;
        END IF;
      END IF;
    ELSE
      v_key := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'key', '')), '');
    END IF;

    IF v_key IS NULL OR v_name IS NULL OR v_amount IS NULL OR v_amount < 0 THEN
      RAISE EXCEPTION 'PARTNER_ITEM_INVALID';
    END IF;
    IF v_needs_approval AND v_approval IS NULL AND v_urgent IS NULL THEN
      RAISE EXCEPTION 'PARTNER_APPROVAL_REQUIRED: %', v_name;
    END IF;

    RETURN NEXT public.partner_credit_post(
      p_tenant_id, 'charge', v_amount, p_request_key || ':' || v_key, p_created_by,
      p_booking_id, v_key, v_name, NULL, NULL,
      CASE WHEN v_urgent IS NOT NULL THEN 'Urgent care' WHEN v_approval IS NOT NULL THEN 'Approved by partner' END,
      COALESCE(v_urgent, v_approval));
  END LOOP;

  IF v_booking.status = 'booked' THEN
    UPDATE public.partner_bookings SET status = 'arrived', updated_at = now() WHERE id = p_booking_id;
    INSERT INTO public.partner_booking_events (booking_id, event, actor_name)
    VALUES (p_booking_id, 'arrived', p_created_by);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.partner_claim_notice(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_charge_visit(BIGINT, BIGINT, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.partner_claim_notice(BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.partner_charge_visit(BIGINT, BIGINT, JSONB, TEXT, TEXT) TO service_role;
