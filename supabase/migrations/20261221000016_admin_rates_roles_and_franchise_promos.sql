-- Admin-managed platform rates, synchronized user roles, and fixed-price
-- franchise promo codes.

ALTER TABLE public.promo_codes
  ADD COLUMN IF NOT EXISTS franchise_fixed_price BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.promo_codes
  DROP CONSTRAINT IF EXISTS promo_codes_franchise_fixed_price_check;
ALTER TABLE public.promo_codes
  ADD CONSTRAINT promo_codes_franchise_fixed_price_check
  CHECK (
    NOT franchise_fixed_price
    OR (applies_to = 'franchise' AND franchise_plan IN ('ebooks', 'audiobooks', 'complete'))
  );

INSERT INTO public.system_settings (key, value, updated_at)
VALUES
  ('general_withdrawal_fee', '0.15'::jsonb, now()),
  ('premium_withdrawal_fee', '0.10'::jsonb, now()),
  ('kudiplace_marketplace_commission', '0.20'::jsonb, now()),
  ('franchise_default_margin', '0.30'::jsonb, now()),
  ('franchise_affiliate_commission', '0.10'::jsonb, now()),
  ('franchise_sub_affiliate_commission', '0.05'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.admin_update_user_account(
  p_user_id UUID,
  p_assigned_role TEXT,
  p_user_type TEXT,
  p_subscription_type TEXT,
  p_has_active_subscription BOOLEAN,
  p_subscription_expires_at TIMESTAMPTZ
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.app_role;
  v_admin_count INTEGER;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'User ID is required'; END IF;
  IF p_assigned_role IS NULL
     OR p_assigned_role NOT IN ('admin', 'moderator', 'user', 'gfe', 'firm_admin', 'firm_staff') THEN
    RAISE EXCEPTION 'Invalid user role';
  END IF;
  IF p_user_type IS NULL OR p_user_type NOT IN ('individual', 'group', 'firm') THEN
    RAISE EXCEPTION 'Invalid user type';
  END IF;

  v_role := p_assigned_role::public.app_role;
  PERFORM pg_advisory_xact_lock(hashtext('admin-role-update')::BIGINT);

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User profile not found'; END IF;

  IF v_role <> 'admin'::public.app_role
     AND EXISTS (
       SELECT 1 FROM public.user_roles
       WHERE user_id = p_user_id AND role = 'admin'::public.app_role
     ) THEN
    SELECT COUNT(*) INTO v_admin_count
    FROM public.user_roles
    WHERE role = 'admin'::public.app_role AND user_id <> p_user_id;
    IF v_admin_count = 0 THEN
      RAISE EXCEPTION 'The last administrator cannot be removed';
    END IF;
  END IF;

  UPDATE public.profiles
  SET assigned_role = v_role::TEXT,
      user_type = p_user_type::public.user_type,
      subscription_type = CASE WHEN p_has_active_subscription THEN p_subscription_type ELSE NULL END,
      has_active_subscription = COALESCE(p_has_active_subscription, FALSE),
      subscription_expires_at = CASE WHEN p_has_active_subscription THEN p_subscription_expires_at ELSE NULL END,
      updated_at = now()
  WHERE id = p_user_id;

  DELETE FROM public.user_roles
  WHERE user_id = p_user_id AND role <> v_role;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (p_user_id, v_role)
  ON CONFLICT (user_id, role) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_user_account(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_user_account(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.kudiplace_apply_default_franchise_margin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.franchise_commission_rate :=
    public.read_commission_setting('franchise_default_margin', 0.30);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS apply_default_franchise_margin ON public.marketplace_products;
CREATE TRIGGER apply_default_franchise_margin
  BEFORE INSERT ON public.marketplace_products
  FOR EACH ROW
  EXECUTE FUNCTION public.kudiplace_apply_default_franchise_margin();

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
  v_user_id UUID := auth.uid();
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
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Not authenticated.');
  END IF;
  IF p_wallet_type NOT IN ('user_wallet', 'gfe_wallet') THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Invalid wallet type.');
  END IF;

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
  FROM public.profiles WHERE id = v_user_id;
  IF COALESCE(v_profile.has_active_subscription, FALSE)
     OR v_profile.user_tier IN ('premium', 'exclusive') THEN
    v_fee_rate := public.read_commission_setting('premium_withdrawal_fee', 0.10);
  ELSE
    v_fee_rate := public.read_commission_setting('general_withdrawal_fee', 0.15);
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_user_id;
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
    UPDATE public.wallets
    SET gfe_wallet_balance = gfe_wallet_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  ELSE
    IF COALESCE(v_wallet.user_wallet_balance, 0) < p_amount THEN
      RETURN jsonb_build_object('success', FALSE, 'message', 'Insufficient funds in User Wallet.');
    END IF;
    UPDATE public.wallets
    SET user_wallet_balance = user_wallet_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  END IF;

  INSERT INTO public.wallet_transactions (
    wallet_id, amount, transaction_type, narration, source, status, currency
  ) VALUES (
    v_wallet.id, p_amount, 'debit', 'Withdrawal request (pending approval)', 'withdrawal', 'pending', v_currency
  ) RETURNING id INTO v_txn_id;

  INSERT INTO public.withdrawal_requests (
    user_id, amount, gross_amount, fee_amount, fee_rate, wallet_type,
    status, wallet_transaction_id, currency
  ) VALUES (
    v_user_id, v_net, p_amount, v_fee, v_fee_rate, p_wallet_type, 'pending', v_txn_id, v_currency
  ) RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'success', TRUE, 'request_id', v_req_id, 'gross_amount', p_amount,
    'fee_rate', v_fee_rate, 'fee_amount', v_fee, 'net_amount', v_net, 'currency', v_currency
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_marketplace_order(
  p_product_id UUID,
  p_reseller_product_id UUID DEFAULT NULL,
  p_promoter_code TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT 'NGN'
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buyer UUID := auth.uid();
  v_product public.marketplace_products;
  v_reseller public.reseller_products;
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
  v_marketplace_rate NUMERIC := public.read_commission_setting('kudiplace_marketplace_commission', 0.20);
  v_affiliate_rate NUMERIC := public.read_commission_setting('affiliate_non_subscription_commission', 0.20);
  v_base NUMERIC;
  v_sale NUMERIC;
  v_platform NUMERIC := 0;
  v_promoter_fee NUMERIC := 0;
  v_seller_fee NUMERIC := 0;
  v_vat NUMERIC := 0;
  v_subtotal NUMERIC;
  v_final NUMERIC;
  v_sale_type TEXT;
  v_promoter UUID;
  v_promo_profile RECORD;
  v_franchise RECORD;
  v_reseller_id UUID;
  v_reseller_owner UUID;
  v_ref TEXT;
  v_order public.marketplace_orders;
BEGIN
  IF v_buyer IS NULL THEN RAISE EXCEPTION 'Sign in to buy a product'; END IF;

  SELECT * INTO v_product FROM public.marketplace_products
  WHERE id = p_product_id AND is_published = TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF v_product.owner_id = v_buyer THEN RAISE EXCEPTION 'You cannot buy your own product'; END IF;

  v_base := CASE WHEN v_currency = 'USD' THEN v_product.base_price_usd ELSE v_product.base_price_ngn END;
  v_sale := v_base;

  IF p_reseller_product_id IS NOT NULL THEN
    SELECT * INTO v_reseller FROM public.reseller_products
    WHERE id = p_reseller_product_id AND product_id = p_product_id AND is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reseller product not found'; END IF;
    v_sale_type := 'reseller';
    v_sale := CASE WHEN v_currency = 'USD' THEN v_reseller.price_usd ELSE v_reseller.price_ngn END;
    v_reseller_id := v_reseller.id;
    v_reseller_owner := v_reseller.reseller_id;
  ELSE
    IF p_promoter_code IS NOT NULL AND trim(p_promoter_code) <> '' THEN
      SELECT id, referral_code INTO v_promo_profile FROM public.profiles
      WHERE upper(referral_code) = upper(trim(p_promoter_code)) LIMIT 1;
      IF FOUND THEN v_promoter := v_promo_profile.id; END IF;
    END IF;
    IF v_promoter = v_buyer OR v_promoter = v_product.owner_id THEN v_promoter := NULL; END IF;

    IF v_promoter IS NOT NULL THEN
      SELECT * INTO v_franchise FROM public.franchise_subscriptions
      WHERE user_id = v_promoter
        AND status = 'active'
        AND starts_at <= now()
        AND expires_at > now()
        AND public.kudiplace_plan_allows_product(plan_code, v_product.product_type)
      ORDER BY expires_at DESC
      LIMIT 1;
      v_sale_type := CASE WHEN FOUND THEN 'franchisee' ELSE 'affiliate' END;
    ELSE
      v_sale_type := 'direct';
    END IF;
  END IF;

  IF v_sale_type = 'reseller' THEN
    v_platform := ROUND(v_sale * v_marketplace_rate, 2);
    v_seller_fee := ROUND(GREATEST(v_sale - v_base, 0), 2);
    v_subtotal := ROUND(v_sale + v_platform, 2);
  ELSIF v_sale_type = 'franchisee' THEN
    v_platform := ROUND(v_base * v_marketplace_rate, 2);
    v_promoter_fee := ROUND(v_base * COALESCE(v_product.franchise_commission_rate, 0.30), 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSIF v_sale_type = 'affiliate' THEN
    v_platform := ROUND(v_base * v_marketplace_rate, 2);
    v_promoter_fee := ROUND(v_base * v_affiliate_rate, 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSE
    v_platform := ROUND(v_base * LEAST(v_marketplace_rate * 2, 1), 2);
    v_subtotal := ROUND(v_base + v_platform, 2);
  END IF;

  v_vat := CASE WHEN v_currency = 'NGN' THEN ROUND(v_subtotal * 0.075, 2) ELSE 0 END;
  v_final := ROUND(v_subtotal + v_vat, 2);
  v_ref := 'KP-ORD-' || upper(substring(md5(random()::TEXT || clock_timestamp()::TEXT) from 1 for 12));

  INSERT INTO public.marketplace_orders (
    reference, buyer_id, product_id, reseller_product_id, sale_type,
    promoter_id, promoter_code, owner_id, reseller_id, currency,
    base_price, sale_price, platform_fee, promoter_commission,
    seller_commission, vat_amount, final_price, status
  ) VALUES (
    v_ref, v_buyer, p_product_id, v_reseller_id, v_sale_type,
    v_promoter, NULLIF(trim(COALESCE(p_promoter_code, '')), ''), v_product.owner_id,
    v_reseller_owner, v_currency, v_base, v_sale, v_platform, v_promoter_fee,
    v_seller_fee, v_vat, v_final, 'pending'
  ) RETURNING * INTO v_order;

  PERFORM public.kudiplace_log(
    v_buyer, 'order_created', 'marketplace_order', v_order.id,
    jsonb_build_object('product_id', p_product_id, 'title', v_product.title,
      'sale_type', v_sale_type, 'currency', v_currency, 'final_price', v_final,
      'reference', v_ref, 'promoter_id', v_promoter, 'promoter_code', p_promoter_code)
  );

  RETURN jsonb_build_object(
    'success', TRUE, 'order_id', v_order.id, 'reference', v_ref,
    'product_id', p_product_id, 'product_title', v_product.title,
    'sale_type', v_sale_type, 'currency', v_currency, 'base_price', v_base,
    'sale_price', v_sale, 'platform_fee', v_platform, 'promoter_commission', v_promoter_fee,
    'seller_commission', v_seller_fee, 'vat_amount', v_vat,
    'final_price', v_final, 'amount_kobo', ROUND(v_final * 100)
  );
END;
$$;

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
  v_direct_rate NUMERIC := public.read_commission_setting('franchise_affiliate_commission', 0.10);
  v_sub_rate NUMERIC := public.read_commission_setting('franchise_sub_affiliate_commission', 0.05);
BEGIN
  v_currency := p_row.currency;
  v_base := GREATEST(p_row.amount - p_row.discount_amount, 0);

  UPDATE public.franchise_subscriptions
  SET status = 'expired', updated_at = now()
  WHERE user_id = p_row.user_id AND status = 'active' AND id <> p_row.id;

  UPDATE public.franchise_subscriptions
  SET status = 'active', starts_at = now(), expires_at = now() + INTERVAL '12 months', updated_at = now()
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
    SELECT referred_by INTO v_sub_affiliate FROM public.profiles WHERE id = v_referrer;
    IF v_sub_affiliate = v_row.user_id OR v_sub_affiliate = v_referrer THEN v_sub_affiliate := NULL; END IF;

    v_direct_commission := ROUND(v_base * v_direct_rate, 2);
    IF v_direct_commission > 0 THEN
      INSERT INTO public.franchise_referral_commissions (
        referrer_id, buyer_id, franchise_subscription_id, amount, currency, commission_type
      ) VALUES (v_referrer, v_row.user_id, v_row.id, v_direct_commission, v_currency, 'direct');
      PERFORM public.kudiplace_credit_wallet(
        v_referrer, v_direct_commission, v_currency,
        'Direct franchise affiliate commission - ' || v_row.plan_name,
        'franchise_referral', v_row.user_id
      );
    END IF;

    IF v_sub_affiliate IS NOT NULL THEN
      v_sub_commission := ROUND(v_base * v_sub_rate, 2);
      IF v_sub_commission > 0 THEN
        INSERT INTO public.franchise_referral_commissions (
          referrer_id, buyer_id, franchise_subscription_id, amount, currency, commission_type
        ) VALUES (v_sub_affiliate, v_row.user_id, v_row.id, v_sub_commission, v_currency, 'sub_affiliate');
        PERFORM public.kudiplace_credit_wallet(
          v_sub_affiliate, v_sub_commission, v_currency,
          'Sub-affiliate franchise commission - ' || v_row.plan_name,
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
    jsonb_build_object('plan_code', v_row.plan_code, 'plan_name', v_row.plan_name,
      'currency', v_currency, 'amount', v_row.amount, 'discount_amount', v_row.discount_amount,
      'payable_amount', v_row.payable_amount, 'monthly_ad_allowance', v_row.monthly_ad_allowance,
      'referrer_id', v_row.referrer_id, 'direct_referral_commission', v_direct_commission,
      'sub_affiliate_commission', v_sub_commission)
  );

  SELECT * INTO v_row FROM public.franchise_subscriptions WHERE id = p_row.id;
  RETURN v_row;
END;
$$;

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
  v_fixed_price NUMERIC;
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

  IF v_promo.franchise_fixed_price THEN
    v_fixed_price := CASE p_plan_code
      WHEN 'ebooks' THEN 60000
      WHEN 'audiobooks' THEN 180000
      WHEN 'complete' THEN 540000
      ELSE NULL
    END;
  END IF;

  RETURN json_build_object(
    'valid', TRUE,
    'discount_percentage', v_promo.discount_percentage,
    'promo_code_id', v_promo.id,
    'franchise_plan', v_promo.franchise_plan,
    'fixed_price_ngn', v_fixed_price,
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
  v_fixed_price NUMERIC;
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
    RAISE EXCEPTION 'Unknown franchise plan.';
  END IF;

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
      RAISE EXCEPTION 'Promo code usage limit exceeded';
    END IF;
    v_discount_pct := COALESCE(v_promo.discount_percentage, 0);
    v_promo_id := v_promo.id;
  END IF;

  IF v_currency = 'NGN' AND COALESCE(v_promo.franchise_fixed_price, FALSE) THEN
    v_fixed_price := CASE v_plan
      WHEN 'ebooks' THEN 60000
      WHEN 'audiobooks' THEN 180000
      WHEN 'complete' THEN 540000
      ELSE NULL
    END;
  END IF;

  IF v_fixed_price IS NOT NULL THEN
    v_base := LEAST(v_price, v_fixed_price);
    v_discount := v_price - v_base;
  ELSE
    v_discount := ROUND(v_price * v_discount_pct / 100.0, 2);
    v_base := GREATEST(v_price - v_discount, 0);
  END IF;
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

CREATE OR REPLACE FUNCTION public.get_public_commission_rates()
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'generalWithdrawalFee', public.read_commission_setting('general_withdrawal_fee', 0.15),
    'premiumWithdrawalFee', public.read_commission_setting('premium_withdrawal_fee', 0.10),
    'marketplaceCommission', public.read_commission_setting('kudiplace_marketplace_commission', 0.20),
    'affiliateCommission', public.read_commission_setting('affiliate_non_subscription_commission', 0.20),
    'franchiseDefaultMargin', public.read_commission_setting('franchise_default_margin', 0.30),
    'franchiseAffiliateCommission', public.read_commission_setting('franchise_affiliate_commission', 0.10),
    'franchiseSubAffiliateCommission', public.read_commission_setting('franchise_sub_affiliate_commission', 0.05),
    'directCommission', public.read_commission_setting('affiliate_direct_commission', 0.30),
    'recurringCommission', public.read_commission_setting('affiliate_recurring_commission', 0.10),
    'b2bRecurringCommission', public.read_commission_setting('affiliate_b2b_recurring_commission', 0.30),
    'indirectBonus', public.read_commission_setting('affiliate_indirect_commission', 0.10)
  );
$$;

REVOKE ALL ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.create_marketplace_order(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_marketplace_order(UUID, UUID, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.get_public_commission_rates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_commission_rates() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
