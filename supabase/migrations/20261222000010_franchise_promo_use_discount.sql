-- Make franchise promo codes use their discount percentage on the current plan price.
-- This removes the old fixed 60,000 / 180,000 / 540,000 NGN promo prices.

CREATE OR REPLACE FUNCTION public.validate_franchise_promo_code(
  p_code TEXT,
  p_plan_code TEXT,
  p_user_id UUID
) RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_promo public.promo_codes;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RETURN json_build_object('valid', FALSE, 'message', 'Sign in to validate this promo code');
  END IF;

  SELECT * INTO v_promo FROM public.promo_codes
  WHERE code = UPPER(trim(COALESCE(p_code, '')))
    AND is_active = TRUE
    AND (expires_at IS NULL OR expires_at > now())
    AND applies_to = 'franchise'
    AND (franchise_plan = 'all' OR franchise_plan = p_plan_code)
    AND plan_type = 'all';
  IF NOT FOUND THEN
    RETURN json_build_object('valid', FALSE, 'message', 'Invalid or expired promo code for this franchise plan');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.promo_code_uses
    WHERE promo_code_id = v_promo.id AND user_id = p_user_id
  ) THEN
    RETURN json_build_object('valid', FALSE, 'message', 'Promo code already used by this account');
  END IF;
  IF COALESCE(v_promo.used_count, 0) >= COALESCE(v_promo.max_uses, 1) THEN
    RETURN json_build_object('valid', FALSE, 'message', 'Promo code usage limit exceeded');
  END IF;

  RETURN json_build_object(
    'valid', TRUE,
    'discount_percentage', v_promo.discount_percentage,
    'promo_code_id', v_promo.id,
    'franchise_plan', v_promo.franchise_plan,
    'fixed_price_ngn', NULL,
    'message', 'Promo code applied successfully'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_franchise_order(
  p_plan_code TEXT,
  p_promo_code TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT 'NGN',
  p_referral_code TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_plan TEXT := lower(trim(COALESCE(p_plan_code, '')));
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_price NUMERIC;
  v_discount_pct NUMERIC := 0;
  v_discount NUMERIC := 0;
  v_base NUMERIC;
  v_vat NUMERIC := 0;
  v_payable NUMERIC;
  v_promo public.promo_codes;
  v_promo_id UUID;
  v_referrer UUID;
  v_ref TEXT;
  v_allowance NUMERIC;
  v_row public.franchise_subscriptions;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF v_plan NOT IN ('ebooks', 'audiobooks', 'complete') THEN
    RAISE EXCEPTION 'Unknown franchise plan.'; END IF;

  v_price := public.kudiplace_franchise_price(v_plan, v_currency);
  IF v_price <= 0 THEN RAISE EXCEPTION 'Plan price not configured.'; END IF;

  IF p_promo_code IS NOT NULL AND trim(p_promo_code) <> '' THEN
    SELECT * INTO v_promo FROM public.promo_codes
    WHERE code = upper(trim(p_promo_code))
      AND is_active = TRUE
      AND (expires_at IS NULL OR expires_at > now())
      AND applies_to = 'franchise'
      AND (franchise_plan = 'all' OR franchise_plan = v_plan)
      AND plan_type = 'all';
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired promo code for this franchise plan'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.promo_code_uses
      WHERE promo_code_id = v_promo.id AND user_id = v_user
    ) THEN RAISE EXCEPTION 'Promo code already used by this account'; END IF;
    IF COALESCE(v_promo.used_count, 0) >= COALESCE(v_promo.max_uses, 1) THEN
      RAISE EXCEPTION 'Promo code usage limit exceeded'; END IF;
    v_discount_pct := COALESCE(v_promo.discount_percentage, 0);
    v_promo_id := v_promo.id;
  END IF;

  v_discount := ROUND(v_price * v_discount_pct / 100.0, 2);
  v_base := GREATEST(v_price - v_discount, 0);
  v_vat := CASE WHEN v_currency = 'NGN' THEN ROUND(v_base * 0.075, 2) ELSE 0 END;
  v_payable := ROUND(v_base + v_vat, 2);
  v_allowance := ROUND(v_price * 0.40 / 12.0, 2);

  IF p_referral_code IS NOT NULL AND trim(p_referral_code) <> '' THEN
    SELECT id INTO v_referrer FROM public.profiles
    WHERE upper(referral_code) = upper(trim(p_referral_code)) LIMIT 1;
  ELSE
    SELECT referred_by INTO v_referrer FROM public.profiles WHERE id = v_user;
  END IF;
  IF v_referrer = v_user THEN v_referrer := NULL; END IF;

  v_ref := 'KP-FR-' || upper(substring(md5(random()::TEXT || clock_timestamp()::TEXT) from 1 for 12));
  INSERT INTO public.franchise_subscriptions (
    user_id, plan_code, plan_name, currency, amount, discount_amount, vat_amount,
    payable_amount, promo_code_id, referrer_id, monthly_ad_allowance, reference, status
  ) VALUES (
    v_user, v_plan, public.kudiplace_franchise_name(v_plan), v_currency, v_price,
    v_discount, v_vat, v_payable, v_promo_id, v_referrer, v_allowance, v_ref, 'pending'
  ) RETURNING * INTO v_row;

  PERFORM public.kudiplace_log(
    v_user, 'franchise_order_created', 'franchise_subscription', v_row.id,
    jsonb_build_object('plan_code', v_plan, 'currency', v_currency, 'amount', v_price,
      'discount_amount', v_discount, 'vat_amount', v_vat, 'payable_amount', v_payable,
      'promo_code_id', v_promo_id, 'reference', v_ref)
  );

  IF v_payable <= 0 THEN
    v_row := public.kudiplace_activate_franchise_row(v_row);
    RETURN jsonb_build_object(
      'success', TRUE, 'free', TRUE, 'order_id', v_row.id, 'reference', v_ref,
      'plan_code', v_plan, 'plan_name', v_row.plan_name, 'currency', v_currency,
      'amount', v_price, 'discount_amount', v_discount, 'vat_amount', v_vat,
      'payable_amount', 0, 'amount_kobo', 0,
      'monthly_ad_allowance', v_allowance, 'expires_at', v_row.expires_at
    );
  END IF;
  RETURN jsonb_build_object(
    'success', TRUE, 'free', FALSE, 'order_id', v_row.id, 'reference', v_ref,
    'plan_code', v_plan, 'plan_name', v_row.plan_name, 'currency', v_currency,
    'amount', v_price, 'discount_amount', v_discount, 'vat_amount', v_vat,
    'payable_amount', v_payable, 'amount_kobo', ROUND(v_payable * 100),
    'monthly_ad_allowance', v_allowance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';