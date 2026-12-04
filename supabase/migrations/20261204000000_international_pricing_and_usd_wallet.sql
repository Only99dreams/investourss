-- ============================================================
-- International USD pricing + USD Wallet
-- ============================================================
-- 1) Platform credit packs gain a USD price list.
-- 2) Orders, payments, wallet ledger rows and withdrawals remember the
--    currency they were charged in.
-- 3) USD earnings (subscriptions and credit packs) are credited to the
--    member's USD Wallet (the existing gfe_wallet_balance column, renamed in
--    the UI only) so NGN and international income stay separate.
-- 4) USD withdrawals have a $20 minimum; NGN keeps its ₦5,000 minimum.
--
-- Existing NGN prices, VAT and fee rules are unchanged. NGN checkout still
-- adds 7.5% VAT; USD is charged exactly as listed.
--
-- Idempotent and safe to re-run.

-- ============================================================
-- 1. Credit pack USD prices
-- ============================================================
ALTER TABLE public.audit_credit_packs
  ADD COLUMN IF NOT EXISTS price_usd NUMERIC(10,2) DEFAULT 0;

COMMENT ON COLUMN public.audit_credit_packs.price_usd IS
  'International price in USD. NGN continues to use price.';

UPDATE public.audit_credit_packs
SET price_usd = CASE
  WHEN name ILIKE '%starter%' THEN 2.99
  WHEN name ILIKE '%standard%' THEN 9.99
  WHEN name ILIKE '%annual%' THEN 39.99
  ELSE price_usd
END
WHERE COALESCE(price_usd, 0) = 0;

-- ============================================================
-- 2. Currency columns on orders / payments / ledger rows
-- ============================================================
ALTER TABLE public.user_credit_packs
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE public.audit_pack_payments
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE public.wallet_transactions
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE public.withdrawal_requests
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'NGN';

ALTER TABLE public.user_credit_packs DROP CONSTRAINT IF EXISTS user_credit_packs_currency_check;
ALTER TABLE public.user_credit_packs ADD CONSTRAINT user_credit_packs_currency_check
  CHECK (currency IN ('NGN', 'USD'));

ALTER TABLE public.audit_pack_payments DROP CONSTRAINT IF EXISTS audit_pack_payments_currency_check;
ALTER TABLE public.audit_pack_payments ADD CONSTRAINT audit_pack_payments_currency_check
  CHECK (currency IN ('NGN', 'USD'));

ALTER TABLE public.subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_currency_check;
ALTER TABLE public.subscription_payments ADD CONSTRAINT subscription_payments_currency_check
  CHECK (currency IN ('NGN', 'USD'));

ALTER TABLE public.wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_currency_check;
ALTER TABLE public.wallet_transactions ADD CONSTRAINT wallet_transactions_currency_check
  CHECK (currency IN ('NGN', 'USD'));

ALTER TABLE public.withdrawal_requests DROP CONSTRAINT IF EXISTS withdrawal_requests_currency_check;
ALTER TABLE public.withdrawal_requests ADD CONSTRAINT withdrawal_requests_currency_check
  CHECK (currency IN ('NGN', 'USD'));

-- ============================================================
-- 3. Commission routing: USD earnings go to the USD Wallet
-- ============================================================
DROP FUNCTION IF EXISTS public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT);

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
  v_referrer_id UUID;          -- the paying customer's direct referrer
  v_referrer_profile RECORD;
  v_referrer_active_b2b BOOLEAN := FALSE;
  v_source TEXT := lower(COALESCE(p_source, 'subscription'));
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_symbol TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN '$' ELSE '₦' END;
  v_ambassador_id UUID;
  v_direct_wallet_id UUID;
  v_referral_id UUID;
  v_commission_id UUID;
  v_commission_type TEXT;
  v_rate NUMERIC;
  v_commission_amount NUMERIC;
  v_base NUMERIC;              -- actual price, VAT-exclusive for NGN
  v_first_exists BOOLEAN;
  v_vat_rate NUMERIC := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 0 ELSE 0.075 END;
  v_direct_rate NUMERIC := 0.30;     -- 30% first-time
  v_recurring_rate NUMERIC;          -- resolved from source + referrer tier
  v_indirect_rate NUMERIC := 0.10;   -- 10% indirect (level-2) bonus
  v_indirect_referrer_id UUID;
  v_indirect_ambassador_id UUID;
  v_indirect_referral_id UUID;
  v_indirect_wallet_id UUID;
  v_indirect_amount NUMERIC;
BEGIN
  -- USD is charged without VAT; NGN commission is based on the VAT-exclusive price.
  v_base := COALESCE(p_amount, 0) / (1 + v_vat_rate);

  SELECT referred_by INTO v_referrer_id
  FROM profiles
  WHERE id = p_user_id;

  -- Recurring rate for subscriptions depends on the REFERRER's live plan.
  -- Non-subscription sources (platform credit packs) keep the legacy 20%.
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

    v_recurring_rate := CASE WHEN v_referrer_active_b2b THEN 0.30 ELSE 0.10 END;
  ELSE
    v_recurring_rate := 0.20;
  END IF;

  -- ============ DIRECT INCOME ============
  -- The direct referrer must be an active ambassador.
  SELECT id INTO v_ambassador_id
  FROM ambassadors
  WHERE user_id = v_referrer_id
    AND is_active = TRUE;

  IF v_ambassador_id IS NOT NULL THEN
    -- Ensure an (active) referral record exists
    INSERT INTO referrals (ambassador_id, referred_user_id, status, created_at)
    VALUES (v_ambassador_id, p_user_id, 'active', now())
    ON CONFLICT (ambassador_id, referred_user_id) DO UPDATE
      SET status = 'active';

    SELECT r.id INTO v_referral_id
    FROM referrals r
    WHERE r.ambassador_id = v_ambassador_id
      AND r.referred_user_id = p_user_id;

    -- A referral earns first_time (30%) exactly once; anything after is recurring.
    SELECT EXISTS (
      SELECT 1 FROM commissions c
      WHERE c.referral_id = v_referral_id
        AND c.commission_type = 'first_time'
    ) INTO v_first_exists;

    IF v_first_exists OR COALESCE(p_is_renewal, FALSE) THEN
      v_commission_type := 'recurring';
      v_rate := v_recurring_rate;
    ELSE
      v_commission_type := 'first_time';
      v_rate := v_direct_rate;
    END IF;

    v_commission_amount := v_base * v_rate;

    -- Only record an actual payout; a 0 amount must NOT burn the first-time slot.
    IF v_commission_amount > 0 THEN
      -- Record the commission
      INSERT INTO commissions (ambassador_id, referral_id, amount, commission_type, source)
      VALUES (v_ambassador_id, v_referral_id, v_commission_amount, v_commission_type, p_source)
      RETURNING id INTO v_commission_id;

      -- Mirror into the ambassador's running total
      UPDATE ambassadors
      SET total_earnings = total_earnings + v_commission_amount,
          updated_at = now()
      WHERE id = v_ambassador_id;

      -- Keep the Referrals dashboard "Total Earnings" in sync
      INSERT INTO referral_stats (user_id, total_earnings)
      VALUES (v_referrer_id, v_commission_amount)
      ON CONFLICT (user_id) DO UPDATE
        SET total_earnings = public.referral_stats.total_earnings + EXCLUDED.total_earnings,
            updated_at = now();

      -- Credit the ambassador's wallet (if one exists). USD earnings live in
      -- the USD Wallet; NGN earnings stay in the user wallet.
      SELECT id INTO v_direct_wallet_id
      FROM wallets
      WHERE user_id = v_referrer_id;

      IF v_direct_wallet_id IS NOT NULL THEN
        IF v_currency = 'USD' THEN
          UPDATE wallets
          SET gfe_wallet_balance = gfe_wallet_balance + v_commission_amount,
              updated_at = now()
          WHERE id = v_direct_wallet_id;
        ELSE
          UPDATE wallets
          SET user_wallet_balance = user_wallet_balance + v_commission_amount,
              updated_at = now()
          WHERE id = v_direct_wallet_id;
        END IF;

        INSERT INTO wallet_transactions (
          wallet_id, amount, transaction_type, narration, source, status, currency
        ) VALUES (
          v_direct_wallet_id,
          v_commission_amount,
          'credit',
          'Ambassador ' || v_commission_type || ' commission',
          'ambassador_commission',
          'completed',
          v_currency
        );

        -- Notify the ambassador
        INSERT INTO notifications (user_id, title, message, type)
        VALUES (
          v_referrer_id,
          'Ambassador Commission Earned!',
          'You earned ' || v_symbol || v_commission_amount::TEXT || ' (' || v_commission_type || ') from a referred purchase.',
          'ambassador_commission'
        );
      END IF;
    END IF;
  END IF;

  -- ============ INDIRECT INCOME (10% level-2 bonus) ============
  -- Resolve the middle person's referrer; if THAT user is an active
  -- ambassador they earn 10% of this customer's payment.
  IF v_referrer_id IS NOT NULL THEN
    SELECT referred_by INTO v_indirect_referrer_id
    FROM profiles
    WHERE id = v_referrer_id;

    IF v_indirect_referrer_id IS NOT NULL
       AND v_indirect_referrer_id <> p_user_id THEN
      SELECT id INTO v_indirect_ambassador_id
      FROM ambassadors
      WHERE user_id = v_indirect_referrer_id
        AND is_active = TRUE;

      IF v_indirect_ambassador_id IS NOT NULL THEN
        v_indirect_amount := v_base * v_indirect_rate;

        IF v_indirect_amount > 0 THEN
          -- Link the bonus to the grandparent's referral of the middle person.
          INSERT INTO referrals (ambassador_id, referred_user_id, status, created_at)
          VALUES (v_indirect_ambassador_id, v_referrer_id, 'active', now())
          ON CONFLICT (ambassador_id, referred_user_id) DO UPDATE
            SET status = 'active';

          SELECT r.id INTO v_indirect_referral_id
          FROM referrals r
          WHERE r.ambassador_id = v_indirect_ambassador_id
            AND r.referred_user_id = v_referrer_id;

          INSERT INTO commissions (ambassador_id, referral_id, amount, commission_type, source)
          VALUES (v_indirect_ambassador_id, v_indirect_referral_id, v_indirect_amount, 'indirect', p_source);

          UPDATE ambassadors
          SET total_earnings = total_earnings + v_indirect_amount,
              updated_at = now()
          WHERE id = v_indirect_ambassador_id;

          -- Keep the indirect ambassador's Referrals "Total Earnings" in sync
          INSERT INTO referral_stats (user_id, total_earnings)
          VALUES (v_indirect_referrer_id, v_indirect_amount)
          ON CONFLICT (user_id) DO UPDATE
            SET total_earnings = public.referral_stats.total_earnings + EXCLUDED.total_earnings,
                updated_at = now();

          SELECT id INTO v_indirect_wallet_id
          FROM wallets
          WHERE user_id = v_indirect_referrer_id;

          IF v_indirect_wallet_id IS NOT NULL THEN
            IF v_currency = 'USD' THEN
              UPDATE wallets
              SET gfe_wallet_balance = gfe_wallet_balance + v_indirect_amount,
                  updated_at = now()
              WHERE id = v_indirect_wallet_id;
            ELSE
              UPDATE wallets
              SET user_wallet_balance = user_wallet_balance + v_indirect_amount,
                  updated_at = now()
              WHERE id = v_indirect_wallet_id;
            END IF;

            INSERT INTO wallet_transactions (
              wallet_id, amount, transaction_type, narration, source, status, currency
            ) VALUES (
              v_indirect_wallet_id,
              v_indirect_amount,
              'credit',
              'Ambassador indirect bonus (10%) on referral network purchase',
              'ambassador_commission',
              'completed',
              v_currency
            );

            INSERT INTO notifications (user_id, title, message, type)
            VALUES (
              v_indirect_referrer_id,
              'Ambassador Indirect Bonus Earned!',
              'You earned ' || v_symbol || v_indirect_amount::TEXT || ' (10% indirect bonus) from your referral network.',
              'ambassador_commission'
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_commission_id IS NULL THEN
    -- No direct commission (indirect may still have been paid out above).
    RETURN QUERY SELECT NULL::UUID, 0::NUMERIC, 'none'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT v_commission_id, v_commission_amount, v_commission_type, v_ambassador_id, v_referral_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_ambassador_commission(UUID, NUMERIC, BOOLEAN, TEXT, TEXT) TO anon;

-- ============================================================
-- 4. purchase_audit_pack: choose the NGN or USD price
-- ============================================================
DROP FUNCTION IF EXISTS public.purchase_audit_pack(UUID);
DROP FUNCTION IF EXISTS public.purchase_audit_pack(UUID, UUID);
DROP FUNCTION IF EXISTS public.purchase_audit_pack(UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.purchase_audit_pack(
  p_pack_id UUID,
  p_promo_code_id UUID DEFAULT NULL,
  p_currency TEXT DEFAULT 'NGN'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_pack RECORD;
  v_promo RECORD;
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_ref TEXT;
  v_order_id UUID;
  v_discount NUMERIC := 0;
  v_discount_amount NUMERIC := 0;
  v_base_price NUMERIC;
  v_amount NUMERIC;
  v_expiry TIMESTAMPTZ;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Not authenticated.');
  END IF;

  SELECT name, credits, price, price_usd, validity_days INTO v_pack
  FROM audit_credit_packs
  WHERE id = p_pack_id AND is_active = TRUE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Audit credit pack not found or inactive.');
  END IF;

  v_base_price := CASE
    WHEN v_currency = 'USD' THEN COALESCE(
      NULLIF(v_pack.price_usd, 0),
      CASE
        WHEN v_pack.name ILIKE '%starter%' THEN 2.99
        WHEN v_pack.name ILIKE '%standard%' THEN 9.99
        WHEN v_pack.name ILIKE '%annual%' THEN 39.99
        ELSE 0
      END
    )
    ELSE v_pack.price
  END;

  IF p_promo_code_id IS NOT NULL THEN
    SELECT * INTO v_promo
    FROM promo_codes
    WHERE id = p_promo_code_id
      AND is_active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
      AND applies_to IN ('credits', 'both')
      AND (credit_pack_id IS NULL OR credit_pack_id = p_pack_id);

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'This promo code is not valid for this credit pack.');
    END IF;

    IF v_promo.used_count >= v_promo.max_uses THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'This promo code has reached its usage limit.');
    END IF;

    IF EXISTS (
      SELECT 1 FROM promo_code_uses
      WHERE promo_code_id = p_promo_code_id AND user_id = v_user_id
    ) THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'This promo code has already been used on this account.');
    END IF;

    v_discount := v_promo.discount_percentage;
  END IF;

  v_discount_amount := ROUND(v_base_price * v_discount / 100.0, 2);
  v_amount := GREATEST(v_base_price - v_discount_amount, 0);

  v_ref := 'AC-' || UPPER(SUBSTRING(MD5(RANDOM()::TEXT) FROM 1 FOR 10));

  INSERT INTO user_credit_packs (
    user_id, pack_id, pack_name, credits, amount,
    original_amount, discount_amount, discount_percentage, promo_code_id,
    reference, status, currency
  )
  VALUES (
    v_user_id, p_pack_id, v_pack.name, v_pack.credits, v_amount,
    v_base_price, v_discount_amount, v_discount, p_promo_code_id,
    v_ref, 'pending', v_currency
  )
  RETURNING id INTO v_order_id;

  -- A 100%-off code needs no Paystack charge: grant the pack immediately and
  -- record the promo use here, since no payment activation will run.
  IF v_amount <= 0 THEN
    v_expiry := now() + (COALESCE(v_pack.validity_days, 30) || ' days')::INTERVAL;

    UPDATE user_credit_packs
    SET status = 'active',
        credits_remaining = v_pack.credits,
        expires_at = v_expiry,
        activated_at = now()
    WHERE id = v_order_id;

    UPDATE profiles
    SET audit_credits = COALESCE(audit_credits, 0) + v_pack.credits,
        updated_at = now()
    WHERE id = v_user_id;

    IF p_promo_code_id IS NOT NULL THEN
      INSERT INTO promo_code_uses (promo_code_id, user_id, discount_applied, plan_type)
      VALUES (p_promo_code_id, v_user_id, v_discount_amount, 'credits');

      UPDATE promo_codes
      SET used_count = used_count + 1
      WHERE id = p_promo_code_id;
    END IF;

    INSERT INTO notifications (user_id, title, message, type)
    VALUES (
      v_user_id,
      'Platform Credits Added!',
      'Your ' || v_pack.name || ' (' || v_pack.credits || ' credits) has been activated with a 100% promo code.',
      'audit_credits_added'
    );

    RETURN jsonb_build_object(
      'success', TRUE,
      'free', TRUE,
      'order_id', v_order_id,
      'reference', v_ref,
      'pack_name', v_pack.name,
      'amount', 0,
      'original_amount', v_base_price,
      'discount_amount', v_discount_amount,
      'discount_percentage', v_discount,
      'credits', v_pack.credits,
      'validity_days', v_pack.validity_days,
      'currency', v_currency
    );
  END IF;

  RETURN jsonb_build_object(
    'success', TRUE,
    'free', FALSE,
    'order_id', v_order_id,
    'reference', v_ref,
    'pack_name', v_pack.name,
    'amount', v_amount,
    'original_amount', v_base_price,
    'discount_amount', v_discount_amount,
    'discount_percentage', v_discount,
    'credits', v_pack.credits,
    'validity_days', v_pack.validity_days,
    'currency', v_currency
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_audit_pack(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purchase_audit_pack(UUID, UUID, TEXT) TO authenticated;

-- ============================================================
-- 5. activate_audit_pack_payment: preserve the charge currency
-- ============================================================
DROP FUNCTION IF EXISTS public.activate_audit_pack_payment(UUID, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.activate_audit_pack_payment(UUID, TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.activate_audit_pack_payment(
  p_user_id UUID,
  p_reference TEXT,
  p_amount_kobo INTEGER DEFAULT 0,
  p_currency TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_validity INTEGER;
  v_expiry TIMESTAMPTZ;
  v_admin_id UUID;
  v_amount NUMERIC;
  v_currency TEXT;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL OR p_reference = '' THEN
    RAISE EXCEPTION 'user_id and reference are required';
  END IF;

  -- Idempotency: this reference was already processed -> nothing to do.
  IF EXISTS (SELECT 1 FROM user_credit_packs WHERE reference = p_reference AND status = 'active') THEN
    RETURN TRUE;
  END IF;

  SELECT * INTO v_order
  FROM user_credit_packs
  WHERE reference = p_reference AND user_id = p_user_id AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending audit pack order not found for reference %', p_reference;
  END IF;

  v_currency := CASE
    WHEN upper(COALESCE(p_currency, v_order.currency, 'NGN')) = 'USD' THEN 'USD'
    ELSE 'NGN'
  END;
  v_amount := COALESCE(p_amount_kobo, 0) / 100.0;

  SELECT id INTO v_admin_id FROM profiles
  WHERE role IN ('admin', 'super_admin')
  ORDER BY created_at ASC
  LIMIT 1;

  -- Record the payment
  INSERT INTO audit_pack_payments (user_id, reference, amount_kobo, status, currency)
  VALUES (p_user_id, p_reference, COALESCE(p_amount_kobo, 0), 'completed', v_currency)
  ON CONFLICT (reference) DO NOTHING;

  SELECT validity_days INTO v_validity
  FROM audit_credit_packs WHERE id = v_order.pack_id;
  v_validity := COALESCE(v_validity, 30);

  v_expiry := now() + (v_validity || ' days')::INTERVAL;

  -- Activate the order
  UPDATE user_credit_packs
  SET status = 'active',
      credits_remaining = v_order.credits,
      expires_at = v_expiry,
      activated_at = now(),
      activated_by = v_admin_id,
      currency = v_currency
  WHERE id = v_order.id;

  -- Credit the user's audit credits
  UPDATE profiles
  SET audit_credits = COALESCE(audit_credits, 0) + v_order.credits,
      updated_at = now()
  WHERE id = p_user_id;

  -- Record the promo use exactly once per account.
  IF v_order.promo_code_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM promo_code_uses
    WHERE promo_code_id = v_order.promo_code_id AND user_id = p_user_id
  ) THEN
    INSERT INTO promo_code_uses (promo_code_id, user_id, discount_applied, plan_type)
    VALUES (
      v_order.promo_code_id,
      p_user_id,
      COALESCE(v_order.discount_amount, 0),
      'credits'
    );

    UPDATE promo_codes
    SET used_count = used_count + 1
    WHERE id = v_order.promo_code_id;
  END IF;

  -- Wallet ledger entry for the pack (no balance change).
  IF v_admin_id IS NOT NULL THEN
    INSERT INTO wallet_transactions (wallet_id, amount, transaction_type, narration, source, status, actor_id, currency)
    SELECT w.id, v_amount, 'credit',
           'Paystack Audit Credit Pack - ' || v_order.pack_name || ' (Ref: ' || p_reference || ')',
           'audit_pack_payment', 'completed', v_admin_id, v_currency
    FROM wallets w
    WHERE w.user_id = p_user_id;
  END IF;

  -- Notification
  INSERT INTO notifications (user_id, title, message, type)
  VALUES (
    v_order.user_id,
    'Audit Credits Added!',
    'Your ' || v_order.pack_name || ' (' || v_order.credits || ' audit credits) has been activated via Paystack.',
    'audit_credits_added'
  );

  -- Credit packs keep the existing 30% first / 20% recurring behaviour.
  PERFORM public.record_ambassador_commission(p_user_id, v_amount, FALSE, 'audit_pack', v_currency);

  RETURN TRUE;
END;
$$;

-- Activation is only ever performed by trusted server code (the Paystack
-- webhook and the verify-payment edge function), both of which use the service
-- role. Keep it off the client, and make sure the new signature is executable
-- by service_role (dropping the old signature removed its previous grant).
REVOKE ALL ON FUNCTION public.activate_audit_pack_payment(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_audit_pack_payment(UUID, TEXT, INTEGER, TEXT) FROM authenticated, anon;
GRANT EXECUTE ON FUNCTION public.activate_audit_pack_payment(UUID, TEXT, INTEGER, TEXT) TO service_role;

-- ============================================================
-- 6. activate_paystack_subscription: preserve the charge currency
-- ============================================================
DROP FUNCTION IF EXISTS public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER, UUID);
DROP FUNCTION IF EXISTS public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.activate_paystack_subscription(
  p_user_id UUID,
  p_reference TEXT,
  p_plan_type TEXT,
  p_amount_kobo INTEGER DEFAULT 0,
  p_promo_code_id UUID DEFAULT NULL,
  p_currency TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id UUID;
  v_amount NUMERIC;
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_expires_at TIMESTAMPTZ;
  v_promo RECORD;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL OR p_plan_type IS NULL THEN
    RAISE EXCEPTION 'user_id, reference and plan_type are required';
  END IF;

  -- Idempotency: this reference was already processed -> nothing to do.
  IF EXISTS (SELECT 1 FROM subscription_payments WHERE reference = p_reference AND status = 'completed') THEN
    RETURN TRUE;
  END IF;

  v_amount := COALESCE(p_amount_kobo, 0) / 100.0;
  v_expires_at := public.subscription_expiry_for_plan(p_plan_type);

  SELECT id INTO v_admin_id FROM profiles
  WHERE role IN ('admin', 'super_admin')
  ORDER BY created_at ASC
  LIMIT 1;

  -- The discount was quoted to the browser, so record the use only if the code
  -- is still usable for this plan and this account. A stale code must never
  -- block a payment the member has already made, so drop it instead of raising.
  IF p_promo_code_id IS NOT NULL THEN
    SELECT * INTO v_promo
    FROM promo_codes
    WHERE id = p_promo_code_id
      AND is_active = TRUE
      AND (expires_at IS NULL OR expires_at > NOW())
      AND applies_to IN ('subscription', 'both')
      AND (plan_type = p_plan_type OR plan_type = 'all');

    IF NOT FOUND
      OR v_promo.used_count >= v_promo.max_uses
      OR EXISTS (
        SELECT 1 FROM promo_code_uses
        WHERE promo_code_id = p_promo_code_id AND user_id = p_user_id
      )
    THEN
      RAISE NOTICE 'Promo code % was not recorded for reference %', p_promo_code_id, p_reference;
      p_promo_code_id := NULL;
    END IF;
  END IF;

  -- Record the payment (already exists -> keep going).
  INSERT INTO subscription_payments (user_id, reference, plan_type, amount_kobo, status, promo_code_id, currency)
  VALUES (p_user_id, p_reference, p_plan_type, COALESCE(p_amount_kobo, 0), 'completed', p_promo_code_id, v_currency)
  ON CONFLICT (reference) DO NOTHING;

  -- Record promo usage (if this payment used a promo code)
  IF p_promo_code_id IS NOT NULL THEN
    INSERT INTO promo_code_uses (promo_code_id, user_id, discount_applied, plan_type)
    VALUES (p_promo_code_id, p_user_id, v_amount, p_plan_type);

    UPDATE promo_codes
    SET used_count = used_count + 1
    WHERE id = p_promo_code_id;
  END IF;

  -- Activate premium tier
  UPDATE profiles
  SET user_tier = 'premium',
      subscription_type = p_plan_type,
      has_active_subscription = TRUE,
      subscription_expires_at = v_expires_at,
      updated_at = NOW()
  WHERE id = p_user_id;

  -- Wallet ledger entry for the subscription (no balance change).
  IF v_admin_id IS NOT NULL THEN
    INSERT INTO wallet_transactions (wallet_id, amount, transaction_type, narration, source, status, actor_id, currency)
    SELECT w.id, v_amount, 'credit',
           'Paystack Premium Subscription - ' || p_plan_type || ' (Ref: ' || p_reference || ')',
           'subscription_payment', 'completed', v_admin_id, v_currency
    FROM wallets w
    WHERE w.user_id = p_user_id;
  END IF;

  -- Notification
  INSERT INTO notifications (user_id, title, message, type)
  VALUES (
    p_user_id,
    '🎉 Premium Subscription Activated!',
    'Your premium subscription has been activated via Paystack. You now have access to all premium features.',
    'subscription_activated'
  );

  -- Ambassador commission (BEST-EFFORT: never blocks subscription activation).
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'record_ambassador_commission'
      AND n.nspname = 'public'
  ) THEN
    BEGIN
      PERFORM public.record_ambassador_commission(p_user_id, v_amount, FALSE, 'subscription', v_currency);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.commission_failures (user_id, reference, amount, error_text)
      VALUES (p_user_id, p_reference, v_amount, LEFT(SQLERRM, 500));
      RAISE NOTICE 'Ambassador commission failed for %: %', p_reference, SQLERRM;
    END;
  END IF;

  -- Ambassador status re-check (BEST-EFFORT).
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'recheck_ambassador_status'
      AND n.nspname = 'public'
  ) THEN
    BEGIN
      PERFORM public.recheck_ambassador_status(p_user_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Ambassador status re-check skipped for %: %', p_reference, SQLERRM;
    END;
  END IF;

  RETURN TRUE;
END;
$$;

-- Service-role only; see the note on activate_audit_pack_payment above.
REVOKE ALL ON FUNCTION public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER, UUID, TEXT) FROM authenticated, anon;
GRANT EXECUTE ON FUNCTION public.activate_paystack_subscription(UUID, TEXT, TEXT, INTEGER, UUID, TEXT) TO service_role;

-- ============================================================
-- 7. Withdrawals: USD Wallet uses a $20 minimum
-- ============================================================
DROP FUNCTION IF EXISTS public.request_withdrawal(NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.request_withdrawal(NUMERIC, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.request_withdrawal(
  p_amount NUMERIC,
  p_wallet_type TEXT DEFAULT 'user_wallet',
  p_currency TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_profile RECORD;
  v_wallet RECORD;
  v_currency TEXT;
  v_symbol TEXT;
  v_minimum NUMERIC;
  v_fee_rate NUMERIC;
  v_fee NUMERIC;
  v_net NUMERIC;
  v_txn_id UUID;
  v_req_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Not authenticated.');
  END IF;

  IF p_wallet_type NOT IN ('user_wallet', 'gfe_wallet') THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Invalid wallet type.');
  END IF;

  -- The USD Wallet (gfe_wallet) is the international balance; the user wallet
  -- remains naira. p_currency is accepted for clarity but the wallet decides.
  v_currency := CASE WHEN p_wallet_type = 'gfe_wallet' THEN 'USD' ELSE 'NGN' END;
  v_symbol := CASE WHEN v_currency = 'USD' THEN '$' ELSE '₦' END;
  v_minimum := CASE WHEN v_currency = 'USD' THEN 20 ELSE 5000 END;

  IF p_amount IS NULL OR p_amount < v_minimum THEN
    RETURN jsonb_build_object(
      'success', FALSE,
      'message', 'Minimum withdrawal is ' || v_symbol || v_minimum::TEXT || '.'
    );
  END IF;

  SELECT id, user_tier, has_active_subscription INTO v_profile
  FROM profiles
  WHERE id = v_user_id;

  IF COALESCE(v_profile.has_active_subscription, FALSE)
     OR v_profile.user_tier IN ('premium', 'exclusive') THEN
    v_fee_rate := 0.10;  -- Paying users
  ELSE
    v_fee_rate := 0.15;  -- Free users
  END IF;

  SELECT * INTO v_wallet
  FROM wallets
  WHERE user_id = v_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Wallet not found.');
  END IF;

  IF COALESCE(v_wallet.bank_account_number, '') = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Add your bank details before requesting a withdrawal.');
  END IF;

  v_fee := ROUND(p_amount * v_fee_rate, 2);
  v_net := p_amount - v_fee;

  IF p_wallet_type = 'gfe_wallet' THEN
    IF COALESCE(v_wallet.gfe_wallet_balance, 0) < p_amount THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'Insufficient funds in USD Wallet.');
    END IF;
  ELSE
    IF COALESCE(v_wallet.user_wallet_balance, 0) < p_amount THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'Insufficient funds in User Wallet.');
    END IF;
  END IF;

  -- Hold the full requested amount (gross) by deducting it from the wallet.
  IF p_wallet_type = 'gfe_wallet' THEN
    UPDATE wallets
    SET gfe_wallet_balance = gfe_wallet_balance - p_amount,
        updated_at = now()
    WHERE id = v_wallet.id;
  ELSE
    UPDATE wallets
    SET user_wallet_balance = user_wallet_balance - p_amount,
        updated_at = now()
    WHERE id = v_wallet.id;
  END IF;

  -- Pending debit transaction (completed on approval, cancelled + refunded on rejection).
  INSERT INTO wallet_transactions (wallet_id, amount, transaction_type, narration, source, status, currency)
  VALUES (v_wallet.id, p_amount, 'debit', 'Withdrawal request (pending approval)', 'withdrawal', 'pending', v_currency)
  RETURNING id INTO v_txn_id;

  INSERT INTO withdrawal_requests (
    user_id, amount, gross_amount, fee_amount, fee_rate, wallet_type, status, wallet_transaction_id, currency
  )
  VALUES (v_user_id, v_net, p_amount, v_fee, v_fee_rate, p_wallet_type, 'pending', v_txn_id, v_currency)
  RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'request_id', v_req_id,
    'gross_amount', p_amount,
    'fee_rate', v_fee_rate,
    'fee_amount', v_fee,
    'net_amount', v_net,
    'currency', v_currency
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_withdrawal(NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(NUMERIC, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.process_withdrawal_request(
  p_request_id UUID,
  p_admin_id UUID,
  p_action TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_admin_name TEXT;
  v_symbol TEXT;
BEGIN
  IF NOT public.has_role(p_admin_id, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin privileges required';
  END IF;

  SELECT * INTO v_req
  FROM withdrawal_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal request not found';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Withdrawal request already processed';
  END IF;

  v_symbol := CASE WHEN upper(COALESCE(v_req.currency, 'NGN')) = 'USD' THEN '$' ELSE '₦' END;

  SELECT full_name INTO v_admin_name FROM profiles WHERE id = p_admin_id;

  IF p_action = 'approve' THEN
    UPDATE withdrawal_requests
    SET status = 'approved',
        processed_by = p_admin_id,
        processed_at = now(),
        notes = CONCAT('Approved by ', COALESCE(v_admin_name, 'Admin'))
    WHERE id = p_request_id;

    -- The gross amount was already held; completing the debit finalises the payout.
    IF v_req.wallet_transaction_id IS NOT NULL THEN
      UPDATE wallet_transactions
      SET status = 'completed'
      WHERE id = v_req.wallet_transaction_id;
    END IF;

    INSERT INTO notifications (user_id, title, message, type)
    VALUES (
      v_req.user_id,
      '✅ Withdrawal Approved',
      'Your withdrawal of ' || v_symbol || v_req.amount::TEXT || ' has been approved and is being processed to your bank account.',
      'withdrawal_approved'
    );

  ELSIF p_action = 'reject' THEN
    UPDATE withdrawal_requests
    SET status = 'rejected',
        processed_by = p_admin_id,
        processed_at = now(),
        notes = CONCAT('Rejected by ', COALESCE(v_admin_name, 'Admin'))
    WHERE id = p_request_id;

    -- Return the full held amount.
    IF v_req.wallet_type = 'gfe_wallet' THEN
      UPDATE wallets
      SET gfe_wallet_balance = gfe_wallet_balance + v_req.gross_amount,
          updated_at = now()
      WHERE user_id = v_req.user_id;
    ELSE
      UPDATE wallets
      SET user_wallet_balance = user_wallet_balance + v_req.gross_amount,
          updated_at = now()
      WHERE user_id = v_req.user_id;
    END IF;

    IF v_req.wallet_transaction_id IS NOT NULL THEN
      UPDATE wallet_transactions
      SET status = 'cancelled'
      WHERE id = v_req.wallet_transaction_id;
    END IF;

    INSERT INTO wallet_transactions (wallet_id, amount, transaction_type, narration, source, status, currency)
    SELECT w.id, v_req.gross_amount, 'credit', 'Withdrawal rejected - funds returned', 'withdrawal_refund', 'completed', v_req.currency
    FROM wallets w
    WHERE w.user_id = v_req.user_id;

    INSERT INTO notifications (user_id, title, message, type)
    VALUES (
      v_req.user_id,
      'Withdrawal Rejected',
      'Your withdrawal request of ' || v_symbol || v_req.gross_amount::TEXT || ' was rejected. The amount has been returned to your wallet.',
      'withdrawal_rejected'
    );
  ELSE
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.process_withdrawal_request(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_withdrawal_request(UUID, UUID, TEXT) TO authenticated;
