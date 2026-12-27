-- Joining the QR form to a partner booking, and staff corrections. Additive only.
-- Every action is recorded in partner_booking_events with who, when and why.

-- Joins a patient's form to the booking. Safe to repeat: returns the same visit until the
-- form's answers are saved, so a retry after a failed upload cannot create a second visit.
CREATE OR REPLACE FUNCTION public.partner_attach_form(p_booking_id BIGINT)
RETURNS TABLE (appointment_id BIGINT, patient_id BIGINT)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_visit public.appointments;
BEGIN
  SELECT * INTO v_booking FROM public.partner_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  SELECT * INTO v_visit FROM public.appointments a WHERE a.id = v_booking.appointment_id;
  IF v_booking.status NOT IN ('booked', 'arrived') OR v_visit.status = 'cancelled'
     OR EXISTS (SELECT 1 FROM public.intake_form f WHERE f.appointment_id = v_visit.id) THEN
    RAISE EXCEPTION 'PARTNER_BOOKING_CLOSED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.partner_booking_events e WHERE e.booking_id = p_booking_id AND e.event = 'form_attached') THEN
    INSERT INTO public.partner_booking_events (booking_id, event, actor_name) VALUES (p_booking_id, 'form_attached', 'QR form');
  END IF;
  UPDATE public.partner_bookings SET status = 'arrived', updated_at = now() WHERE id = p_booking_id AND status = 'booked';
  RETURN QUERY SELECT v_visit.id, v_visit.patient_id;
END;
$$;

-- "Move to clinic": the partner is not billed, and anything already charged is returned.
CREATE OR REPLACE FUNCTION public.partner_move_to_clinic(
  p_booking_id BIGINT, p_actor_id UUID, p_actor_name TEXT, p_reason TEXT
) RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_tenant BIGINT;
  v_entry RECORD;
BEGIN
  SELECT tenant_id INTO v_tenant FROM public.partner_bookings WHERE id = p_booking_id;
  -- Same lock order as charging: partner first, then the booking.
  PERFORM 1 FROM public.partner_settings WHERE tenant_id = v_tenant FOR UPDATE;
  SELECT * INTO v_booking FROM public.partner_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  IF v_booking.status = 'not_used' THEN RETURN; END IF;
  IF v_booking.status = 'cancelled' THEN RAISE EXCEPTION 'PARTNER_BOOKING_CLOSED'; END IF;
  FOR v_entry IN
    SELECT c.id FROM public.partner_credit_entries c
    WHERE c.booking_id = p_booking_id AND c.kind = 'charge'
      AND NOT EXISTS (SELECT 1 FROM public.partner_credit_entries r WHERE r.reverses_entry_id = c.id)
    ORDER BY c.id
  LOOP
    PERFORM public.partner_credit_post(
      v_tenant, 'reversal', 0, 'reversal:' || v_entry.id, p_actor_name,
      p_booking_id, NULL, NULL, v_entry.id, NULL, p_reason, NULL);
  END LOOP;
  UPDATE public.partner_bookings SET status = 'not_used', updated_at = now() WHERE id = p_booking_id;
  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name, reason, details)
  VALUES (p_booking_id, 'moved_to_clinic', p_actor_id, p_actor_name, p_reason,
          pg_catalog.jsonb_build_object('from_status', v_booking.status));
END;
$$;

-- Undoes "Move to clinic". Returned charges stay returned; checkout can charge again.
CREATE OR REPLACE FUNCTION public.partner_undo_move(
  p_booking_id BIGINT, p_actor_id UUID, p_actor_name TEXT, p_reason TEXT
) RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_status TEXT;
BEGIN
  SELECT * INTO v_booking FROM public.partner_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  IF v_booking.status <> 'not_used' THEN RAISE EXCEPTION 'PARTNER_NOTHING_TO_UNDO'; END IF;
  SELECT details->>'from_status' INTO v_status FROM public.partner_booking_events
  WHERE booking_id = p_booking_id AND event = 'moved_to_clinic' ORDER BY id DESC LIMIT 1;
  UPDATE public.partner_bookings SET status = COALESCE(v_status, 'arrived'), updated_at = now() WHERE id = p_booking_id;
  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name, reason)
  VALUES (p_booking_id, 'move_undone', p_actor_id, p_actor_name, p_reason);
END;
$$;

-- "Link to partner booking": the visit the form created becomes the booked one, and the
-- empty booked appointment is cancelled. No chart is changed.
CREATE OR REPLACE FUNCTION public.partner_link_visit(
  p_booking_id BIGINT, p_appointment_id BIGINT, p_actor_id UUID, p_actor_name TEXT, p_reason TEXT
) RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_visit public.appointments;
  v_old public.appointments;
BEGIN
  SELECT * INTO v_booking FROM public.partner_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  IF v_booking.appointment_id = p_appointment_id THEN RETURN; END IF;
  IF v_booking.status NOT IN ('booked', 'arrived') THEN RAISE EXCEPTION 'PARTNER_BOOKING_CLOSED'; END IF;
  SELECT * INTO v_old FROM public.appointments WHERE id = v_booking.appointment_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.encounters e WHERE e.appointment_id = v_old.id) THEN
    RAISE EXCEPTION 'PARTNER_VISIT_STARTED';
  END IF;
  SELECT * INTO v_visit FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND OR v_visit.status = 'cancelled' OR v_visit.booked_via = 'partner'
     OR v_visit.location_id IS DISTINCT FROM v_booking.location_id
     OR v_visit.appointment_date IS DISTINCT FROM v_old.appointment_date THEN
    RAISE EXCEPTION 'PARTNER_VISIT_NOT_LINKABLE';
  END IF;
  UPDATE public.partner_bookings SET appointment_id = p_appointment_id, status = 'arrived', updated_at = now()
  WHERE id = p_booking_id;
  UPDATE public.appointments SET booked_via = 'partner' WHERE id = p_appointment_id;
  UPDATE public.appointments SET status = 'cancelled', cancelled_at = now() WHERE id = v_old.id;
  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name, reason, details)
  VALUES (p_booking_id, 'linked', p_actor_id, p_actor_name, p_reason, pg_catalog.jsonb_build_object(
    'from_appointment_id', v_old.id, 'from_appointment_status', v_old.status, 'from_status', v_booking.status,
    'to_appointment_id', p_appointment_id, 'to_booked_via', v_visit.booked_via));
END;
$$;

CREATE OR REPLACE FUNCTION public.partner_unlink_visit(
  p_booking_id BIGINT, p_actor_id UUID, p_actor_name TEXT, p_reason TEXT
) RETURNS VOID
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_booking public.partner_bookings;
  v_last public.partner_booking_events;
BEGIN
  SELECT * INTO v_booking FROM public.partner_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PARTNER_BOOKING_NOT_FOUND'; END IF;
  SELECT * INTO v_last FROM public.partner_booking_events
  WHERE booking_id = p_booking_id AND event IN ('linked', 'unlinked') ORDER BY id DESC LIMIT 1;
  IF NOT FOUND OR v_last.event <> 'linked' OR v_booking.status NOT IN ('booked', 'arrived')
     OR v_booking.appointment_id <> (v_last.details->>'to_appointment_id')::BIGINT THEN
    RAISE EXCEPTION 'PARTNER_NOTHING_TO_UNDO';
  END IF;
  -- Money first: a charged visit goes through "Move to clinic", which returns the credit.
  IF EXISTS (SELECT 1 FROM public.partner_credit_entries c WHERE c.booking_id = p_booking_id AND c.kind = 'charge'
             AND NOT EXISTS (SELECT 1 FROM public.partner_credit_entries r WHERE r.reverses_entry_id = c.id)) THEN
    RAISE EXCEPTION 'PARTNER_ALREADY_CHARGED';
  END IF;
  UPDATE public.partner_bookings SET appointment_id = (v_last.details->>'from_appointment_id')::BIGINT,
    status = v_last.details->>'from_status', updated_at = now() WHERE id = p_booking_id;
  UPDATE public.appointments SET booked_via = v_last.details->>'to_booked_via' WHERE id = v_booking.appointment_id;
  UPDATE public.appointments SET status = v_last.details->>'from_appointment_status', cancelled_at = NULL
  WHERE id = (v_last.details->>'from_appointment_id')::BIGINT;
  INSERT INTO public.partner_booking_events (booking_id, event, actor_id, actor_name, reason, details)
  VALUES (p_booking_id, 'unlinked', p_actor_id, p_actor_name, p_reason, v_last.details);
END;
$$;

REVOKE ALL ON FUNCTION public.partner_attach_form(BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_move_to_clinic(BIGINT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_undo_move(BIGINT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_link_visit(BIGINT, BIGINT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_unlink_visit(BIGINT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.partner_attach_form(BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.partner_move_to_clinic(BIGINT, UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.partner_undo_move(BIGINT, UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.partner_link_visit(BIGINT, BIGINT, UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.partner_unlink_visit(BIGINT, UUID, TEXT, TEXT) TO service_role;
