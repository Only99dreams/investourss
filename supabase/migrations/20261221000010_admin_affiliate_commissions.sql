-- Admin-configurable affiliate commission rates.
--
-- Historic rates lived as literals inside record_ambassador_commission(), so
-- editing a commission row in Admin / Settings had no effect. This migration
-- seeds explicit percentage settings and teaches the commission function to
-- read them at payout time. Values are fractions (0.30 = 30%).

INSERT INTO public.system_settings (key, value, updated_at)
VALUES
  ('affiliate_direct_commission', '0.30'::jsonb, now()),
  ('affiliate_recurring_commission', '0.10'::jsonb, now()),
  ('affiliate_b2b_recurring_commission', '0.30'::jsonb, now()),
  ('affiliate_indirect_commission', '0.10'::jsonb, now()),
  ('affiliate_non_subscription_commission', '0.20'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.read_commission_setting(p_key TEXT, p_default NUMERIC)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_value JSONB;
  v_number NUMERIC;
BEGIN
  SELECT value INTO v_value FROM public.system_settings WHERE key = p_key;
  IF v_value IS NULL THEN RETURN p_default; END IF;

  IF jsonb_typeof(v_value) = 'number' THEN
    v_number := v_value::text::NUMERIC;
  ELSIF jsonb_typeof(v_value) = 'string' THEN
    v_number := NULLIF(regexp_replace(v_value #>> '{}', '[^0-9.]', '', 'g'), '')::NUMERIC;
  ELSE
    v_number := NULLIF(v_value ->> 'value', '')::NUMERIC;
  END IF;

  IF v_number IS NULL THEN RETURN p_default; END IF;
  -- Accept both fraction (0.30) and whole percentage (30) values in Admin.
  IF v_number > 1 THEN v_number := v_number / 100; END IF;
  IF v_number < 0 OR v_number > 1 THEN RETURN p_default; END IF;
  RETURN v_number;
EXCEPTION WHEN OTHERS THEN
  RETURN p_default;
END;
$$;

REVOKE ALL ON FUNCTION public.read_commission_setting(TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_commission_setting(TEXT, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_ambassador_commission(
  p_user_id UUID,
  p_amount NUMERIC,
  p_is_renewal BOOLEAN DEFAULT FALSE,
  p_source TEXT DEFAULT 'subscription',
  p_currency TEXT DEFAULT 'NGN'
)
RETURNS TABLE (
  out_commission_id UUID,
  out_amount NUMERIC,
  out_commission_type TEXT,
  out_ambassador_id UUID,
  out_referral_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_referrer_id UUID;
  v_referrer_profile RECORD;
  v_referrer_active_b2b BOOLEAN := FALSE;
  v_source TEXT := lower(COALESCE(p_source, 'subscription'));
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_symbol TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN '$' ELSE '₦' END;
  v_ambassador_id UUID;
  v_referral_id UUID;
  v_commission_id UUID;
  v_commission_type TEXT;
  v_rate NUMERIC;
  v_commission_amount NUMERIC;
  v_base NUMERIC;
  v_first_exists BOOLEAN;
  v_vat_rate NUMERIC := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 0 ELSE 0.075 END;
  v_direct_rate NUMERIC := public.read_commission_setting('affiliate_direct_commission', 0.30);
  v_recurring_rate NUMERIC;
  v_indirect_rate NUMERIC := public.read_commission_setting('affiliate_indirect_commission', 0.10);
  v_b2b_recurring_rate NUMERIC := public.read_commission_setting('affiliate_b2b_recurring_commission', 0.30);
  v_standard_recurring_rate NUMERIC := public.read_commission_setting('affiliate_recurring_commission', 0.10);
  v_non_subscription_rate NUMERIC := public.read_commission_setting('affiliate_non_subscription_commission', 0.20);
  v_indirect_referrer_id UUID;
  v_indirect_ambassador_id UUID;
  v_indirect_referral_id UUID;
  v_indirect_wallet_id UUID;
  v_indirect_amount NUMERIC;
BEGIN
  v_base := COALESCE(p_amount, 0) / (1 + v_vat_rate);

  SELECT referred_by INTO v_referrer_id FROM profiles WHERE id = p_user_id;

  IF v_source = 'subscription' THEN
    SELECT subscription_type, has_active_subscription, subscription_expires_at
    INTO v_referrer_profile
    FROM profiles
    WHERE id = v_referrer_id;

    v_referrer_active_b2b :=
      lower(COALESCE(v_referrer_profile.subscription_type, '')) IN ('b2b_quarterly', 'b2b_annual')
      AND (
        (COALESCE(v_referrer_profile.has_active_subscription, FALSE)
          AND (v_referrer_profile.subscription_expires_at IS NULL
               OR v_referrer_profile.subscription_expires_at > now()))
        OR (v_referrer_profile.subscription_expires_at IS NOT NULL
            AND v_referrer_profile.subscription_expires_at > now())
      );

    v_recurring_rate := CASE WHEN v_referrer_active_b2b THEN v_b2b_recurring_rate ELSE v_standard_recurring_rate END;
  ELSE
    v_recurring_rate := v_non_subscription_rate;
  END IF;

  SELECT id INTO v_ambassador_id
  FROM ambassadors
  WHERE user_id = v_referrer_id AND is_active = TRUE;

  IF v_ambassador_id IS NOT NULL THEN
    INSERT INTO referrals (ambassador_id, referred_user_id, status, created_at)
    VALUES (v_ambassador_id, p_user_id, 'active', now())
    ON CONFLICT (ambassador_id, referred_user_id) DO UPDATE SET status = 'active';

    SELECT r.id INTO v_referral_id
    FROM referrals r
    WHERE r.ambassador_id = v_ambassador_id AND r.referred_user_id = p_user_id;

    SELECT EXISTS (
      SELECT 1 FROM commissions c
      WHERE c.referral_id = v_referral_id AND c.commission_type = 'first_time'
    ) INTO v_first_exists;

    IF v_first_exists OR COALESCE(p_is_renewal, FALSE) THEN
      v_commission_type := 'recurring';
      v_rate := v_recurring_rate;
    ELSE
      v_commission_type := 'first_time';
      v_rate := v_direct_rate;
    END IF;

    v_commission_amount := round(v_base * v_rate, 2);

    INSERT INTO commissions (
      ambassador_id, referral_id, referred_user_id, amount, currency,
      commission_type, rate, status, source, created_at
    )
    VALUES (
      v_ambassador_id, v_referral_id, p_user_id, v_commission_amount, v_currency,
      v_commission_type, v_rate, 'paid', v_source, now()
    )
    RETURNING id INTO v_commission_id;

    UPDATE ambassadors
    SET total_earnings = COALESCE(total_earnings, 0) + v_commission_amount
    WHERE id = v_ambassador_id;

    UPDATE referral_stats
    SET total_earnings = COALESCE(total_earnings, 0) + v_commission_amount
    WHERE ambassador_id = v_ambassador_id;

    -- Wallet credit: USD uses the GFE wallet, NGN uses the main wallet.
    IF v_currency = 'USD' THEN
      INSERT INTO wallets (user_id, currency, balance, gfe_wallet_balance, updated_at)
      VALUES (v_referrer_id, 'USD', 0, v_commission_amount, now())
      ON CONFLICT (user_id, currency) DO UPDATE
        SET gfe_wallet_balance = COALESCE(wallets.gfe_wallet_balance, 0) + EXCLUDED.gfe_wallet_balance,
            updated_at = now();
    ELSE
      INSERT INTO wallets (user_id, currency, balance, user_wallet_balance, updated_at)
      VALUES (v_referrer_id, 'NGN', 0, v_commission_amount, now())
      ON CONFLICT (user_id, currency) DO UPDATE
        SET user_wallet_balance = COALESCE(wallets.user_wallet_balance, 0) + EXCLUDED.user_wallet_balance,
            updated_at = now();
    END IF;

    INSERT INTO wallet_transactions (
      user_id, amount, currency, type, description, reference, status, created_at
    )
    VALUES (
      v_referrer_id, v_commission_amount, v_currency, 'credit',
      v_symbol || format(' affiliate commission (%s)', v_commission_type),
      v_commission_id::TEXT, 'completed', now()
    );

    INSERT INTO notifications (user_id, title, message, type, created_at)
    VALUES (
      v_referrer_id,
      'Affiliate commission earned',
      'You earned ' || v_symbol || round(v_commission_amount, 2) || ' from a referral.',
      'commission',
      now()
    );

    -- Second-level bonus, only when the direct referrer was itself referred.
    SELECT referred_by INTO v_indirect_referrer_id FROM profiles WHERE id = v_referrer_id;
    IF v_indirect_referrer_id IS NOT NULL AND v_indirect_referrer_id <> v_referrer_id THEN
      SELECT id INTO v_indirect_ambassador_id
      FROM ambassadors
      WHERE user_id = v_indirect_referrer_id AND is_active = TRUE;

      IF v_indirect_ambassador_id IS NOT NULL THEN
        INSERT INTO referrals (ambassador_id, referred_user_id, status, created_at)
        VALUES (v_indirect_ambassador_id, p_user_id, 'indirect', now())
        ON CONFLICT (ambassador_id, referred_user_id) DO UPDATE SET status = 'indirect';

        SELECT id INTO v_indirect_referral_id
        FROM referrals
        WHERE ambassador_id = v_indirect_ambassador_id AND referred_user_id = p_user_id;

        v_indirect_amount := round(v_base * v_indirect_rate, 2);

        INSERT INTO commissions (
          ambassador_id, referral_id, referred_user_id, amount, currency,
          commission_type, rate, status, source, created_at
        )
        VALUES (
          v_indirect_ambassador_id, v_indirect_referral_id, p_user_id, v_indirect_amount, v_currency,
          'indirect', v_indirect_rate, 'paid', v_source, now()
        );

        UPDATE ambassadors
        SET total_earnings = COALESCE(total_earnings, 0) + v_indirect_amount
        WHERE id = v_indirect_ambassador_id;

        UPDATE referral_stats
        SET total_earnings = COALESCE(total_earnings, 0) + v_indirect_amount
        WHERE ambassador_id = v_indirect_ambassador_id;

        IF v_currency = 'USD' THEN
          INSERT INTO wallets (user_id, currency, balance, gfe_wallet_balance, updated_at)
          VALUES (v_indirect_referrer_id, 'USD', 0, v_indirect_amount, now())
          ON CONFLICT (user_id, currency) DO UPDATE
            SET gfe_wallet_balance = COALESCE(wallets.gfe_wallet_balance, 0) + EXCLUDED.gfe_wallet_balance,
                updated_at = now();
        ELSE
          INSERT INTO wallets (user_id, currency, balance, user_wallet_balance, updated_at)
          VALUES (v_indirect_referrer_id, 'NGN', 0, v_indirect_amount, now())
          ON CONFLICT (user_id, currency) DO UPDATE
            SET user_wallet_balance = COALESCE(wallets.user_wallet_balance, 0) + EXCLUDED.user_wallet_balance,
                updated_at = now();
        END IF;

        INSERT INTO wallet_transactions (
          user_id, amount, currency, type, description, reference, status, created_at
        )
        VALUES (
          v_indirect_referrer_id, v_indirect_amount, v_currency, 'credit',
          v_symbol || ' indirect affiliate commission',
          v_commission_id::TEXT, 'completed', now()
        );
      END IF;
    END IF;

    RETURN QUERY SELECT v_commission_id, v_commission_amount, v_commission_type, v_ambassador_id, v_referral_id;
  END IF;
  RETURN;
END;
$$;

DROP FUNCTION IF EXISTS public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT);
REVOKE ALL ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) TO service_role;
