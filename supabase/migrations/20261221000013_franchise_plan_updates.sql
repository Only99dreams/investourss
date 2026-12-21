CREATE OR REPLACE FUNCTION public.kudiplace_franchise_price(p_plan_code TEXT, p_currency TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE upper(COALESCE(p_currency, 'NGN'))
    WHEN 'USD' THEN CASE p_plan_code
      WHEN 'ebooks' THEN 99.00
      WHEN 'audiobooks' THEN 299.00
      WHEN 'complete' THEN 899.00
      ELSE 0 END
    ELSE CASE p_plan_code
      WHEN 'ebooks' THEN 195000.00
      WHEN 'audiobooks' THEN 585000.00
      WHEN 'complete' THEN 1755000.00
      ELSE 0 END
  END::NUMERIC;
$$;

ALTER TABLE public.franchise_referral_commissions
  ADD COLUMN IF NOT EXISTS commission_type TEXT NOT NULL DEFAULT 'direct';

ALTER TABLE public.franchise_referral_commissions
  DROP CONSTRAINT IF EXISTS franchise_referral_commissions_commission_type_check;
ALTER TABLE public.franchise_referral_commissions
  ADD CONSTRAINT franchise_referral_commissions_commission_type_check
  CHECK (commission_type IN ('direct', 'sub_affiliate'));

CREATE OR REPLACE FUNCTION public.kudiplace_activate_franchise_row(
  p_row public.franchise_subscriptions
) RETURNS public.franchise_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.franchise_subscriptions;
  v_referrer UUID;
  v_sub_affiliate UUID;
  v_direct_commission NUMERIC := 0;
  v_sub_commission NUMERIC := 0;
  v_base NUMERIC;
  v_currency TEXT;
BEGIN
  v_currency := p_row.currency;
  v_base := GREATEST(p_row.amount - p_row.discount_amount, 0);

  UPDATE public.franchise_subscriptions
  SET status = 'expired', updated_at = now()
  WHERE user_id = p_row.user_id AND status = 'active' AND id <> p_row.id;

  UPDATE public.franchise_subscriptions
  SET status = 'active',
      starts_at = now(),
      expires_at = now() + INTERVAL '12 months',
      updated_at = now()
  WHERE id = p_row.id
  RETURNING * INTO v_row;

  IF v_row.promo_code_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.promo_code_uses
    WHERE promo_code_id = v_row.promo_code_id AND user_id = v_row.user_id
  ) THEN
    INSERT INTO public.promo_code_uses (promo_code_id, user_id, discount_applied, plan_type)
    VALUES (v_row.promo_code_id, v_row.user_id, v_row.discount_amount, 'franchise_' || v_row.plan_code);
    UPDATE public.promo_codes
    SET used_count = COALESCE(used_count, 0) + 1
    WHERE id = v_row.promo_code_id;
  END IF;

  v_referrer := v_row.referrer_id;
  IF v_referrer IS NOT NULL AND v_referrer <> v_row.user_id THEN
    SELECT referred_by
    INTO v_sub_affiliate
    FROM public.profiles
    WHERE id = v_referrer;

    IF v_sub_affiliate = v_row.user_id OR v_sub_affiliate = v_referrer THEN
      v_sub_affiliate := NULL;
    END IF;

    v_direct_commission := ROUND(v_base * 0.10, 2);
    IF v_direct_commission > 0 THEN
      INSERT INTO public.franchise_referral_commissions (
        referrer_id, buyer_id, franchise_subscription_id, amount, currency, commission_type
      ) VALUES (
        v_referrer, v_row.user_id, v_row.id, v_direct_commission, v_currency, 'direct'
      );

      PERFORM public.kudiplace_credit_wallet(
        v_referrer, v_direct_commission, v_currency,
        'Direct franchise affiliate commission (10%) - ' || v_row.plan_name,
        'franchise_referral', v_row.user_id
      );
    END IF;

    IF v_sub_affiliate IS NOT NULL THEN
      v_sub_commission := ROUND(v_base * 0.05, 2);
      IF v_sub_commission > 0 THEN
        INSERT INTO public.franchise_referral_commissions (
          referrer_id, buyer_id, franchise_subscription_id, amount, currency, commission_type
        ) VALUES (
          v_sub_affiliate, v_row.user_id, v_row.id, v_sub_commission, v_currency, 'sub_affiliate'
        );

        PERFORM public.kudiplace_credit_wallet(
          v_sub_affiliate, v_sub_commission, v_currency,
          'Sub-affiliate franchise commission (5%) - ' || v_row.plan_name,
          'franchise_referral', v_row.user_id
        );
      END IF;
    END IF;

    UPDATE public.franchise_subscriptions
    SET referral_commission = v_direct_commission + v_sub_commission
    WHERE id = v_row.id;
  END IF;

  PERFORM public.kudiplace_log(
    v_row.user_id, 'franchise_activated', 'franchise_subscription', v_row.id,
    jsonb_build_object(
      'plan_code', v_row.plan_code,
      'plan_name', v_row.plan_name,
      'currency', v_currency,
      'amount', v_row.amount,
      'discount_amount', v_row.discount_amount,
      'payable_amount', v_row.payable_amount,
      'monthly_ad_allowance', v_row.monthly_ad_allowance,
      'referrer_id', v_row.referrer_id,
      'direct_referral_commission', v_direct_commission,
      'sub_affiliate_commission', v_sub_commission
    )
  );

  SELECT * INTO v_row
  FROM public.franchise_subscriptions
  WHERE id = p_row.id;

  RETURN v_row;
END;
$$;
