-- Franchisees can adjust the price and promoter commission on their own
-- products while their franchise is active. Franchise benefits also extend
-- BookMaker and non-BDE education access for the matching plan duration.

ALTER TABLE public.franchise_subscriptions
  ADD COLUMN IF NOT EXISTS ad_allowance_cycles_paid INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.franchise_subscriptions
  DROP CONSTRAINT IF EXISTS franchise_subscriptions_ad_allowance_cycles_paid_check;
ALTER TABLE public.franchise_subscriptions
  ADD CONSTRAINT franchise_subscriptions_ad_allowance_cycles_paid_check
  CHECK (ad_allowance_cycles_paid BETWEEN 0 AND 12);

UPDATE public.franchise_subscriptions
SET ad_allowance_cycles_paid = LEAST(
  12,
  GREATEST(
    0,
    CEIL(
      ((ad_allowance_paid_through - COALESCE(starts_at, created_at)::DATE + 1)::NUMERIC) / 30
    )::INTEGER
  )
)
WHERE ad_allowance_paid_through IS NOT NULL
  AND ad_allowance_cycles_paid = 0;

CREATE OR REPLACE FUNCTION public.pay_franchise_ad_allowances()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.franchise_subscriptions;
  v_count INTEGER := 0;
  v_total NUMERIC := 0;
  v_next_cycle INTEGER;
  v_paid_through DATE;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  FOR v_row IN
    SELECT *
    FROM public.franchise_subscriptions
    WHERE status = 'active'
      AND starts_at <= now()
      AND expires_at > now()
      AND ad_allowance_cycles_paid < 12
      AND now() >= starts_at + (ad_allowance_cycles_paid * INTERVAL '30 days')
    ORDER BY starts_at
    FOR UPDATE
  LOOP
    IF COALESCE(v_row.monthly_ad_allowance, 0) <= 0 THEN
      CONTINUE;
    END IF;

    PERFORM public.kudiplace_credit_wallet(
      v_row.user_id,
      v_row.monthly_ad_allowance,
      v_row.currency,
      '30-day ad allowance - ' || v_row.plan_name,
      'franchise_ad_allowance',
      NULL
    );

    v_next_cycle := v_row.ad_allowance_cycles_paid + 1;
    v_paid_through := (v_row.starts_at + (v_next_cycle * INTERVAL '30 days'))::DATE;
    UPDATE public.franchise_subscriptions
    SET ad_allowance_cycles_paid = v_next_cycle,
        ad_allowance_paid_through = v_paid_through,
        updated_at = now()
    WHERE id = v_row.id;

    PERFORM public.kudiplace_log(
      v_row.user_id,
      'franchise_ad_allowance_paid',
      'franchise_subscription',
      v_row.id,
      jsonb_build_object(
        'amount', v_row.monthly_ad_allowance,
        'currency', v_row.currency,
        'paid_through', v_paid_through,
        'cycle', v_next_cycle
      )
    );
    v_count := v_count + 1;
    v_total := v_total + v_row.monthly_ad_allowance;
  END LOOP;

  RETURN jsonb_build_object('success', TRUE, 'paid_count', v_count, 'total', v_total);
END;
$$;

ALTER TABLE public.marketplace_products
  ADD COLUMN IF NOT EXISTS franchise_commission_rate NUMERIC(5,4) NOT NULL DEFAULT 0.30;

ALTER TABLE public.marketplace_products
  DROP CONSTRAINT IF EXISTS marketplace_products_franchise_commission_rate_check;
ALTER TABLE public.marketplace_products
  ADD CONSTRAINT marketplace_products_franchise_commission_rate_check
  CHECK (franchise_commission_rate BETWEEN 0 AND 1);

CREATE OR REPLACE FUNCTION public.kudiplace_guard_franchise_product_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.base_price_ngn IS DISTINCT FROM OLD.base_price_ngn
     OR NEW.base_price_usd IS DISTINCT FROM OLD.base_price_usd
     OR NEW.franchise_commission_rate IS DISTINCT FROM OLD.franchise_commission_rate THEN
    IF public.has_role(auth.uid(), 'admin'::public.app_role) THEN
      RETURN NEW;
    END IF;

    IF auth.uid() IS NULL OR auth.uid() <> OLD.owner_id OR NOT EXISTS (
      SELECT 1
      FROM public.franchise_subscriptions fs
      WHERE fs.user_id = OLD.owner_id
        AND fs.status = 'active'
        AND fs.starts_at <= now()
        AND fs.expires_at > now()
    ) THEN
      RAISE EXCEPTION 'An active franchise is required to change product prices or commissions.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_franchise_product_settings ON public.marketplace_products;
CREATE TRIGGER guard_franchise_product_settings
  BEFORE UPDATE ON public.marketplace_products
  FOR EACH ROW
  EXECUTE FUNCTION public.kudiplace_guard_franchise_product_settings();

CREATE OR REPLACE FUNCTION public.kudiplace_update_franchise_product(
  p_product_id UUID,
  p_price_ngn NUMERIC,
  p_price_usd NUMERIC,
  p_commission_rate NUMERIC
) RETURNS public.marketplace_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
  v_ngn NUMERIC := ROUND(COALESCE(p_price_ngn, 0), 2);
  v_usd NUMERIC := ROUND(COALESCE(p_price_usd, 0), 2);
  v_rate NUMERIC := COALESCE(p_commission_rate, 0.30);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF v_ngn <= 0 OR v_usd <= 0 THEN
    RAISE EXCEPTION 'Both product prices must be greater than zero.';
  END IF;
  IF v_rate < 0 OR v_rate > 1 THEN
    RAISE EXCEPTION 'Commission must be between 0%% and 100%%.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.franchise_subscriptions fs
    WHERE fs.user_id = auth.uid()
      AND fs.status = 'active'
      AND fs.starts_at <= now()
      AND fs.expires_at > now()
  ) THEN
    RAISE EXCEPTION 'An active franchise is required to change product prices or commissions.';
  END IF;

  UPDATE public.marketplace_products
  SET base_price_ngn = v_ngn,
      base_price_usd = v_usd,
      franchise_commission_rate = v_rate,
      updated_at = now()
  WHERE id = p_product_id
    AND owner_id = auth.uid()
  RETURNING * INTO v_product;

  IF NOT FOUND THEN RAISE EXCEPTION 'This product is not in your store.'; END IF;

  PERFORM public.kudiplace_log(
    auth.uid(), 'franchise_product_updated', 'product', v_product.id,
    jsonb_build_object(
      'price_ngn', v_ngn,
      'price_usd', v_usd,
      'franchise_commission_rate', v_rate
    )
  );
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_update_franchise_product(UUID, NUMERIC, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_update_franchise_product(UUID, NUMERIC, NUMERIC, NUMERIC) TO authenticated;

-- Select the live personal subscription or, when it lasts longer, the
-- franchise's matching 3/6/12-month BookMaker grant. Neither rewrites the
-- user's paid subscription record.
CREATE OR REPLACE FUNCTION public.bookmaker_ensure_subscription_grant(p_user_id UUID)
RETURNS public.bookmaker_subscription_credits
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_franchise public.franchise_subscriptions;
  v_profile_active BOOLEAN;
  v_type TEXT;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_granted INTEGER;
  v_grant public.bookmaker_subscription_credits;
BEGIN
  IF p_user_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_profile_active :=
    (COALESCE(v_profile.has_active_subscription, FALSE)
      AND (v_profile.subscription_expires_at IS NULL OR v_profile.subscription_expires_at > now()))
    OR (v_profile.subscription_expires_at IS NOT NULL AND v_profile.subscription_expires_at > now());

  SELECT *
  INTO v_franchise
  FROM public.franchise_subscriptions fs
  WHERE fs.user_id = p_user_id
    AND fs.status = 'active'
    AND fs.starts_at <= now()
    AND fs.expires_at > now()
  ORDER BY fs.expires_at DESC
  LIMIT 1;

  IF FOUND AND (
    NOT v_profile_active
    OR (
      v_profile.subscription_expires_at IS NOT NULL
      AND v_franchise.expires_at > v_profile.subscription_expires_at
    )
  ) THEN
    v_type := CASE v_franchise.plan_code
      WHEN 'ebooks' THEN 'quarterly'
      WHEN 'audiobooks' THEN 'biennial'
      WHEN 'complete' THEN 'annual'
      ELSE NULL
    END;
    v_start := v_franchise.starts_at;
    v_end := v_franchise.expires_at;
  ELSIF v_profile_active THEN
    v_type := COALESCE(v_profile.subscription_type, 'monthly');
    IF v_profile.subscription_expires_at IS NOT NULL
       AND v_profile.subscription_expires_at > now() THEN
      v_end := v_profile.subscription_expires_at;
      v_start := CASE v_type
        WHEN 'monthly' THEN v_end - INTERVAL '1 month'
        WHEN 'quarterly' THEN v_end - INTERVAL '3 months'
        WHEN 'biennial' THEN v_end - INTERVAL '6 months'
        WHEN 'annual' THEN v_end - INTERVAL '1 year'
        WHEN 'b2b_quarterly' THEN v_end - INTERVAL '1 year'
        WHEN 'b2b_annual' THEN v_end - INTERVAL '1 year'
        ELSE v_end - INTERVAL '1 month'
      END;
    ELSE
      v_start := date_trunc('month', now());
      v_end := date_trunc('month', now()) + INTERVAL '1 month';
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  v_granted := CASE v_type
    WHEN 'monthly' THEN 24
    WHEN 'quarterly' THEN 48
    WHEN 'biennial' THEN 96
    WHEN 'annual' THEN 192
    WHEN 'b2b_quarterly' THEN 144
    WHEN 'b2b_annual' THEN 144
    ELSE 24
  END;

  INSERT INTO public.bookmaker_subscription_credits
    (user_id, subscription_type, period_start, period_end, credits_granted)
  VALUES (p_user_id, v_type, v_start, v_end, v_granted)
  ON CONFLICT (user_id, period_start, period_end) DO UPDATE
    SET subscription_type = EXCLUDED.subscription_type,
        credits_granted = GREATEST(
          public.bookmaker_subscription_credits.credits_granted,
          EXCLUDED.credits_granted
        )
  RETURNING * INTO v_grant;

  RETURN v_grant;
END;
$$;

REVOKE ALL ON FUNCTION public.bookmaker_ensure_subscription_grant(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bookmaker_ensure_subscription_grant(UUID) TO service_role;

-- Marketplace commissions remain 20% for regular affiliates. Active
-- franchisee promoters receive the product's configured franchise rate;
-- expired franchises no longer qualify for that rate.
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

  SELECT * INTO v_product
  FROM public.marketplace_products
  WHERE id = p_product_id AND is_published = TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF v_product.owner_id = v_buyer THEN RAISE EXCEPTION 'You cannot buy your own product'; END IF;

  v_base := CASE WHEN v_currency = 'USD' THEN v_product.base_price_usd ELSE v_product.base_price_ngn END;
  v_sale := v_base;

  IF p_reseller_product_id IS NOT NULL THEN
    SELECT * INTO v_reseller
    FROM public.reseller_products
    WHERE id = p_reseller_product_id
      AND product_id = p_product_id
      AND is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reseller product not found'; END IF;
    v_sale_type := 'reseller';
    v_sale := CASE WHEN v_currency = 'USD' THEN v_reseller.price_usd ELSE v_reseller.price_ngn END;
    v_reseller_id := v_reseller.id;
    v_reseller_owner := v_reseller.reseller_id;
  ELSE
    IF p_promoter_code IS NOT NULL AND trim(p_promoter_code) <> '' THEN
      SELECT id, referral_code INTO v_promo_profile
      FROM public.profiles
      WHERE upper(referral_code) = upper(trim(p_promoter_code))
      LIMIT 1;
      IF FOUND THEN v_promoter := v_promo_profile.id; END IF;
    END IF;
    IF v_promoter = v_buyer OR v_promoter = v_product.owner_id THEN v_promoter := NULL; END IF;

    IF v_promoter IS NOT NULL THEN
      SELECT * INTO v_franchise
      FROM public.franchise_subscriptions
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
    v_platform := ROUND(v_sale * 0.20, 2);
    v_seller_fee := ROUND(GREATEST(v_sale - v_base, 0), 2);
    v_subtotal := ROUND(v_sale + v_platform, 2);
  ELSIF v_sale_type = 'franchisee' THEN
    v_platform := ROUND(v_base * 0.20, 2);
    v_promoter_fee := ROUND(v_base * COALESCE(v_product.franchise_commission_rate, 0.30), 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSIF v_sale_type = 'affiliate' THEN
    v_platform := ROUND(v_base * 0.20, 2);
    v_promoter_fee := ROUND(v_base * 0.20, 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSE
    v_platform := ROUND(v_base * 0.40, 2);
    v_subtotal := ROUND(v_base + v_platform, 2);
  END IF;

  v_vat := CASE WHEN v_currency = 'NGN' THEN ROUND(v_subtotal * 0.075, 2) ELSE 0 END;
  v_final := ROUND(v_subtotal + v_vat, 2);
  v_ref := 'KP-ORD-' || upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 12));

  INSERT INTO public.marketplace_orders (
    reference, buyer_id, product_id, reseller_product_id, sale_type,
    promoter_id, promoter_code, owner_id, reseller_id,
    currency, base_price, sale_price, platform_fee, promoter_commission,
    seller_commission, vat_amount, final_price, status
  ) VALUES (
    v_ref, v_buyer, p_product_id, v_reseller_id, v_sale_type,
    v_promoter, NULLIF(trim(COALESCE(p_promoter_code, '')), ''), v_product.owner_id,
    v_reseller_owner, v_currency, v_base, v_sale, v_platform, v_promoter_fee,
    v_seller_fee, v_vat, v_final, 'pending'
  ) RETURNING * INTO v_order;

  PERFORM public.kudiplace_log(
    v_buyer, 'order_created', 'marketplace_order', v_order.id,
    jsonb_build_object(
      'product_id', p_product_id,
      'title', v_product.title,
      'sale_type', v_sale_type,
      'currency', v_currency,
      'final_price', v_final,
      'reference', v_ref,
      'promoter_id', v_promoter,
      'promoter_code', p_promoter_code
    )
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'order_id', v_order.id,
    'reference', v_ref,
    'product_id', p_product_id,
    'product_title', v_product.title,
    'sale_type', v_sale_type,
    'currency', v_currency,
    'base_price', v_base,
    'sale_price', v_sale,
    'platform_fee', v_platform,
    'promoter_commission', v_promoter_fee,
    'seller_commission', v_seller_fee,
    'vat_amount', v_vat,
    'final_price', v_final,
    'amount_kobo', ROUND(v_final * 100)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_marketplace_order(
  p_user_id UUID,
  p_reference TEXT,
  p_amount_kobo INTEGER DEFAULT 0
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.marketplace_orders;
  v_product public.marketplace_products;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL THEN
    RAISE EXCEPTION 'user_id and reference are required';
  END IF;

  SELECT * INTO v_order
  FROM public.marketplace_orders
  WHERE reference = p_reference
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF v_order.buyer_id <> p_user_id THEN RAISE EXCEPTION 'Order belongs to another account'; END IF;
  IF v_order.status = 'paid' THEN RETURN TRUE; END IF;
  IF v_order.status <> 'pending' THEN RAISE EXCEPTION 'Order is not pending'; END IF;

  UPDATE public.marketplace_orders
  SET status = 'paid', paid_at = now()
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  SELECT * INTO v_product
  FROM public.marketplace_products
  WHERE id = v_order.product_id;

  PERFORM public.kudiplace_credit_wallet(
    v_order.owner_id,
    v_order.base_price,
    v_order.currency,
    'KudiPlace sale: ' || COALESCE(v_product.title, 'Digital product'),
    'marketplace_sale',
    v_order.buyer_id
  );

  IF v_order.sale_type = 'reseller' AND v_order.reseller_id IS NOT NULL THEN
    PERFORM public.kudiplace_credit_wallet(
      v_order.reseller_id,
      v_order.seller_commission,
      v_order.currency,
      'KudiPlace reseller markup profit: ' || COALESCE(v_product.title, 'Digital product'),
      'marketplace_reseller',
      v_order.buyer_id
    );
  END IF;

  IF v_order.promoter_id IS NOT NULL AND v_order.promoter_commission > 0 THEN
    PERFORM public.kudiplace_credit_wallet(
      v_order.promoter_id,
      v_order.promoter_commission,
      v_order.currency,
      CASE
        WHEN v_order.sale_type = 'franchisee' THEN 'KudiPlace franchisee commission: '
        ELSE 'KudiPlace affiliate commission (20%): '
      END || COALESCE(v_product.title, 'Digital product'),
      CASE
        WHEN v_order.sale_type = 'franchisee' THEN 'franchisee_commission'
        ELSE 'affiliate_commission'
      END,
      v_order.buyer_id
    );
  END IF;

  PERFORM public.kudiplace_log(
    v_order.buyer_id,
    'order_paid',
    'marketplace_order',
    v_order.id,
    jsonb_build_object(
      'reference', v_order.reference,
      'product_id', v_order.product_id,
      'title', v_product.title,
      'sale_type', v_order.sale_type,
      'currency', v_order.currency,
      'final_price', v_order.final_price,
      'vat_amount', v_order.vat_amount,
      'platform_fee', v_order.platform_fee,
      'promoter_commission', v_order.promoter_commission,
      'seller_commission', v_order.seller_commission,
      'owner_id', v_order.owner_id,
      'promoter_id', v_order.promoter_id,
      'reseller_id', v_order.reseller_id
    )
  );

  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (
    v_order.owner_id,
    'KudiPlace Sale!',
    'Your product "' || COALESCE(v_product.title, 'Digital product') || '" was sold.',
    'marketplace_sale'
  );

  RETURN TRUE;
END;
$$;

NOTIFY pgrst, 'reload schema';
