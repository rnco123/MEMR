-- Partner prices for products sold at the front desk. Additive only.
--
-- Products live in the portal, so product_id is the portal's products.product_id and the
-- name is a copy for reading. A product without an offered price here keeps working as
-- before: the clinic's own price, and only with an approval.

CREATE TABLE IF NOT EXISTS public.partner_product_prices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL,
  product_name TEXT NOT NULL,
  -- For one unit.
  price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
  coverage TEXT NOT NULL CHECK (coverage IN ('covered', 'approval', 'patient_pays', 'urgent_care')),
  offered BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL
);
CREATE INDEX IF NOT EXISTS partner_product_prices_current_idx
  ON public.partner_product_prices (tenant_id, product_id, id DESC);

-- Service role only: row security on, no policies.
ALTER TABLE public.partner_product_prices ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE TRIGGER partner_product_prices_append_only BEFORE UPDATE OR DELETE ON public.partner_product_prices
  FOR EACH ROW EXECUTE FUNCTION public.partner_refuse_rewrite();

-- As in 141, plus partner prices for products. A product line sent with its quantity is
-- priced here: covered needs no approval, patient_pays is refused, the rest need one.
CREATE OR REPLACE FUNCTION public.partner_charge_visit(
  p_tenant_id BIGINT, p_booking_id BIGINT, p_items JSONB, p_request_key TEXT, p_created_by TEXT
) RETURNS SETOF public.partner_credit_entries
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_price public.partner_prices;
  v_product_price public.partner_product_prices;
  v_product BIGINT;
  v_quantity BIGINT;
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
      v_product := pg_catalog.substring(v_key, '^product:([0-9]{1,18})$')::BIGINT;
      v_quantity := (v_item->>'quantity')::BIGINT;
      IF v_product IS NOT NULL AND v_quantity IS NOT NULL THEN
        IF v_quantity < 1 THEN RAISE EXCEPTION 'PARTNER_ITEM_INVALID'; END IF;
        SELECT * INTO v_product_price FROM public.partner_product_prices
        WHERE tenant_id = p_tenant_id AND product_id = v_product ORDER BY id DESC LIMIT 1;
        IF FOUND AND v_product_price.offered THEN
          IF v_product_price.coverage = 'patient_pays' THEN RAISE EXCEPTION 'PARTNER_NOT_COVERED'; END IF;
          v_amount := v_product_price.price_cents * v_quantity;
          v_needs_approval := v_product_price.coverage <> 'covered';
        END IF;
      ELSIF v_product IS NOT NULL AND EXISTS (
        -- What the patient keeps after a part return: accepted once already, at the price sold.
        SELECT 1 FROM public.partner_credit_entries c
        JOIN public.partner_credit_entries r ON r.reverses_entry_id = c.id
        WHERE c.booking_id = p_booking_id AND c.item_key = v_key AND c.kind = 'charge'
          AND -c.amount_cents >= v_amount
      ) THEN
        v_needs_approval := FALSE;
      END IF;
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
