-- ============================================================
-- KudiPlace (by Investours) — Digital Products Marketplace & Franchising
-- ============================================================
-- Adds:
--   * user_stores / marketplace_products / reseller_products
--   * franchise_subscriptions + 15% franchise referral commissions
--   * marketplace_orders with 20% platform + 20% promoter + 7.5% VAT (NGN)
--     - no referral: platform keeps 40%
--     - franchisee promoter: 30%
--     - reseller markup: replaces the 20% affiliate commission
--   * marketplace_history audit log
--   * franchise promo codes (promo_codes.franchise_plan)
--   * monthly franchisee ad allowance (40% of plan / 12)
--
-- Idempotent and safe to re-run.
-- ============================================================

-- ============================================================
-- 0. Promo code extension for franchise plans
-- ============================================================
ALTER TABLE public.promo_codes
  ADD COLUMN IF NOT EXISTS franchise_plan TEXT NOT NULL DEFAULT 'all';

ALTER TABLE public.promo_codes DROP CONSTRAINT IF EXISTS promo_codes_franchise_plan_check;
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_franchise_plan_check
  CHECK (franchise_plan IN ('all', 'ebooks', 'audiobooks', 'complete'));

ALTER TABLE public.promo_codes DROP CONSTRAINT IF EXISTS promo_codes_applies_to_check;
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_applies_to_check
  CHECK (applies_to IN ('subscription', 'credits', 'franchise', 'both'));

-- ============================================================
-- 1. Tables
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  store_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.marketplace_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_book_id UUID REFERENCES public.bookmaker_books(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  product_type TEXT NOT NULL DEFAULT 'ebook' CHECK (product_type IN ('ebook', 'audiobook')),
  cover_url TEXT,
  base_price_ngn NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (base_price_ngn >= 0),
  base_price_usd NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (base_price_usd >= 0),
  is_published BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketplace_products_owner ON public.marketplace_products(owner_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_products_published ON public.marketplace_products(is_published);

CREATE TABLE IF NOT EXISTS public.reseller_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reseller_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.marketplace_products(id) ON DELETE CASCADE,
  price_ngn NUMERIC(15,2) NOT NULL CHECK (price_ngn > 0),
  price_usd NUMERIC(15,2) NOT NULL CHECK (price_usd > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reseller_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_reseller_products_product ON public.reseller_products(product_id);
CREATE INDEX IF NOT EXISTS idx_reseller_products_reseller ON public.reseller_products(reseller_id);

CREATE TABLE IF NOT EXISTS public.franchise_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL CHECK (plan_code IN ('ebooks', 'audiobooks', 'complete')),
  plan_name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency IN ('NGN', 'USD')),
  amount NUMERIC(15,2) NOT NULL,             -- list price in chosen currency
  discount_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  vat_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  payable_amount NUMERIC(15,2) NOT NULL,
  promo_code_id UUID REFERENCES public.promo_codes(id) ON DELETE SET NULL,
  referrer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  referral_commission NUMERIC(15,2) NOT NULL DEFAULT 0,
  monthly_ad_allowance NUMERIC(15,2) NOT NULL DEFAULT 0,
  ad_allowance_paid_through DATE,
  reference TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired', 'cancelled')),
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_franchise_subscriptions_user ON public.franchise_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_franchise_subscriptions_status ON public.franchise_subscriptions(status);

CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  buyer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.marketplace_products(id) ON DELETE CASCADE,
  reseller_product_id UUID REFERENCES public.reseller_products(id) ON DELETE SET NULL,
  sale_type TEXT NOT NULL CHECK (sale_type IN ('direct', 'affiliate', 'franchisee', 'reseller')),
  promoter_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  promoter_code TEXT,
  owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reseller_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency IN ('NGN', 'USD')),
  base_price NUMERIC(15,2) NOT NULL,          -- publisher's own price
  sale_price NUMERIC(15,2) NOT NULL,          -- reseller price or publisher price
  platform_fee NUMERIC(15,2) NOT NULL,
  promoter_commission NUMERIC(15,2) NOT NULL DEFAULT 0,
  seller_commission NUMERIC(15,2) NOT NULL DEFAULT 0, -- reseller markup profit
  vat_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  final_price NUMERIC(15,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_buyer ON public.marketplace_orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_product ON public.marketplace_orders(product_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_promoter ON public.marketplace_orders(promoter_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_created ON public.marketplace_orders(created_at DESC);

CREATE TABLE IF NOT EXISTS public.franchise_referral_commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  franchise_subscription_id UUID REFERENCES public.franchise_subscriptions(id) ON DELETE CASCADE,
  amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency IN ('NGN', 'USD')),
  status TEXT NOT NULL DEFAULT 'recorded',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.marketplace_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketplace_history_created ON public.marketplace_history(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_history_user ON public.marketplace_history(user_id);

-- ============================================================
-- 2. Access helpers
-- ============================================================
-- A user who has ever paid (active or expired subscription, a credit pack,
-- a completed subscription payment, or a franchise plan) keeps both storefronts.
CREATE OR REPLACE FUNCTION public.kudiplace_has_access(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = p_user_id
        AND (
          COALESCE(p.has_active_subscription, FALSE)
          OR p.subscription_expires_at IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM subscription_payments sp
            WHERE sp.user_id = p_user_id AND sp.status = 'completed'
          )
        )
    )
    OR EXISTS (SELECT 1 FROM user_credit_packs ucp WHERE ucp.user_id = p_user_id)
    OR EXISTS (SELECT 1 FROM franchise_subscriptions fs WHERE fs.user_id = p_user_id)
  );
$$;

-- Active premium subscription: required to rename a store or mark up a product.
CREATE OR REPLACE FUNCTION public.kudiplace_has_active_premium(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = p_user_id
      AND COALESCE(p.has_active_subscription, FALSE) = TRUE
      AND (p.subscription_expires_at IS NULL OR p.subscription_expires_at > now())
      AND lower(COALESCE(p.subscription_type, '')) NOT IN ('', 'free')
  );
$$;

-- Product type is available to a franchisee on the given franchise plan.
CREATE OR REPLACE FUNCTION public.kudiplace_plan_allows_product(p_plan_code TEXT, p_product_type TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_plan_code = 'complete' THEN TRUE
    WHEN p_plan_code = 'ebooks' THEN p_product_type = 'ebook'
    WHEN p_plan_code = 'audiobooks' THEN p_product_type = 'audiobook'
    ELSE FALSE
  END;
$$;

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

CREATE OR REPLACE FUNCTION public.kudiplace_franchise_name(p_plan_code TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_plan_code
    WHEN 'ebooks' THEN 'Ebooks Franchise'
    WHEN 'audiobooks' THEN 'Audiobooks Franchise'
    WHEN 'complete' THEN 'Complete Franchise'
    ELSE p_plan_code
  END;
$$;

-- ============================================================
-- 3. Audit log + wallet helpers
-- ============================================================
CREATE OR REPLACE FUNCTION public.kudiplace_log(
  p_user_id UUID,
  p_action TEXT,
  p_entity_type TEXT DEFAULT NULL,
  p_entity_id UUID DEFAULT NULL,
  p_details JSONB DEFAULT '{}'::jsonb
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
BEGIN
  SELECT full_name INTO v_name FROM profiles WHERE id = p_user_id;
  INSERT INTO marketplace_history (user_id, actor_name, action, entity_type, entity_id, details)
  VALUES (p_user_id, v_name, p_action, p_entity_type, p_entity_id, COALESCE(p_details, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.kudiplace_credit_wallet(
  p_user_id UUID,
  p_amount NUMERIC,
  p_currency TEXT,
  p_narration TEXT,
  p_source TEXT,
  p_actor_id UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet_id UUID;
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
BEGIN
  IF p_user_id IS NULL OR COALESCE(p_amount, 0) <= 0 THEN RETURN; END IF;

  SELECT id INTO v_wallet_id FROM wallets WHERE user_id = p_user_id;
  IF v_wallet_id IS NULL THEN
    INSERT INTO wallets (user_id) VALUES (p_user_id) RETURNING id INTO v_wallet_id;
  END IF;

  IF v_currency = 'USD' THEN
    UPDATE wallets
    SET gfe_wallet_balance = COALESCE(gfe_wallet_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  ELSE
    UPDATE wallets
    SET user_wallet_balance = COALESCE(user_wallet_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  END IF;

  INSERT INTO wallet_transactions (wallet_id, transaction_type, amount, narration, source, status, actor_id, currency)
  VALUES (
    v_wallet_id,
    'credit',
    ROUND(p_amount, 2),
    p_narration,
    p_source,
    'completed',
    p_actor_id,
    v_currency
  );
END;
$$;

-- Ensure the user has a store row (default name from profile).
CREATE OR REPLACE FUNCTION public.kudiplace_ensure_store(p_user_id UUID)
RETURNS public.user_stores
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_store public.user_stores;
  v_name TEXT;
BEGIN
  SELECT * INTO v_store FROM user_stores WHERE user_id = p_user_id;
  IF FOUND THEN RETURN v_store; END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), 'My') || '''s Store'
  INTO v_name FROM profiles WHERE id = p_user_id;
  v_name := COALESCE(v_name, 'My Store');

  INSERT INTO user_stores (user_id, store_name)
  VALUES (p_user_id, v_name)
  ON CONFLICT (user_id) DO UPDATE SET store_name = user_stores.store_name
  RETURNING * INTO v_store;

  RETURN v_store;
END;
$$;

-- ============================================================
-- 4. Row Level Security
-- ============================================================
ALTER TABLE public.user_stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.franchise_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.franchise_referral_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_history ENABLE ROW LEVEL SECURITY;

-- user_stores: stores are public (shareable); owner manages their own.
DROP POLICY IF EXISTS "Stores are public" ON public.user_stores;
CREATE POLICY "Stores are public" ON public.user_stores FOR SELECT USING (true);
DROP POLICY IF EXISTS "Owners insert own store" ON public.user_stores;
CREATE POLICY "Owners insert own store" ON public.user_stores FOR INSERT WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "Owners update own store" ON public.user_stores;
CREATE POLICY "Owners update own store" ON public.user_stores FOR UPDATE USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admins manage stores" ON public.user_stores;
CREATE POLICY "Admins manage stores" ON public.user_stores FOR ALL
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

-- marketplace_products: published products are public; owner manages own.
DROP POLICY IF EXISTS "Published products are public" ON public.marketplace_products;
CREATE POLICY "Published products are public" ON public.marketplace_products FOR SELECT
  USING (is_published = true OR owner_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Owners insert products" ON public.marketplace_products;
CREATE POLICY "Owners insert products" ON public.marketplace_products FOR INSERT
  WITH CHECK (owner_id = auth.uid() AND public.kudiplace_has_access(auth.uid()));
DROP POLICY IF EXISTS "Owners update products" ON public.marketplace_products;
CREATE POLICY "Owners update products" ON public.marketplace_products FOR UPDATE
  USING (owner_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Owners delete products" ON public.marketplace_products;
CREATE POLICY "Owners delete products" ON public.marketplace_products FOR DELETE
  USING (owner_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));

-- reseller_products: active entries are public for personal storefronts.
DROP POLICY IF EXISTS "Reseller products are public" ON public.reseller_products;
CREATE POLICY "Reseller products are public" ON public.reseller_products FOR SELECT
  USING (is_active = true OR reseller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Resellers insert markup" ON public.reseller_products;
CREATE POLICY "Resellers insert markup" ON public.reseller_products FOR INSERT
  WITH CHECK (reseller_id = auth.uid() AND public.kudiplace_has_active_premium(auth.uid()));
DROP POLICY IF EXISTS "Resellers update markup" ON public.reseller_products;
CREATE POLICY "Resellers update markup" ON public.reseller_products FOR UPDATE
  USING (reseller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.kudiplace_has_active_premium(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Resellers delete markup" ON public.reseller_products;
CREATE POLICY "Resellers delete markup" ON public.reseller_products FOR DELETE
  USING (reseller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));

-- franchise_subscriptions: owner + admins read; writes happen through RPCs.
DROP POLICY IF EXISTS "Franchise owners read own" ON public.franchise_subscriptions;
CREATE POLICY "Franchise owners read own" ON public.franchise_subscriptions FOR SELECT
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role));
DROP POLICY IF EXISTS "Admins manage franchises" ON public.franchise_subscriptions;
CREATE POLICY "Admins manage franchises" ON public.franchise_subscriptions FOR ALL
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

-- marketplace_orders: buyer, seller, promoter and admins can read.
DROP POLICY IF EXISTS "Marketplace orders read" ON public.marketplace_orders;
CREATE POLICY "Marketplace orders read" ON public.marketplace_orders FOR SELECT
  USING (
    buyer_id = auth.uid()
    OR promoter_id = auth.uid()
    OR owner_id = auth.uid()
    OR reseller_id = auth.uid()
    OR public.has_role(auth.uid(), 'admin'::public.app_role)
  );
DROP POLICY IF EXISTS "Admins manage orders" ON public.marketplace_orders;
CREATE POLICY "Admins manage orders" ON public.marketplace_orders FOR ALL
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

-- franchise referral commissions
DROP POLICY IF EXISTS "Franchise referral read" ON public.franchise_referral_commissions;
CREATE POLICY "Franchise referral read" ON public.franchise_referral_commissions FOR SELECT
  USING (
    referrer_id = auth.uid()
    OR buyer_id = auth.uid()
    OR public.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- marketplace_history: admins read all; writes go through security definer RPCs.
DROP POLICY IF EXISTS "Admins read marketplace history" ON public.marketplace_history;
CREATE POLICY "Admins read marketplace history" ON public.marketplace_history FOR SELECT
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- ============================================================
-- 5. Store + product RPCs
-- ============================================================
CREATE OR REPLACE FUNCTION public.kudiplace_get_store()
RETURNS public.user_stores
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN public.kudiplace_ensure_store(auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.kudiplace_rename_store(p_store_name TEXT)
RETURNS public.user_stores
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_store public.user_stores;
  v_name TEXT := trim(COALESCE(p_store_name, ''));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.kudiplace_has_access(auth.uid()) THEN
    RAISE EXCEPTION 'Only paid users can rename a store.';
  END IF;
  IF NOT public.kudiplace_has_active_premium(auth.uid()) THEN
    RAISE EXCEPTION 'An active premium plan is required to rename your store.';
  END IF;
  IF length(v_name) < 2 OR length(v_name) > 60 THEN
    RAISE EXCEPTION 'Store name must be between 2 and 60 characters.';
  END IF;

  PERFORM public.kudiplace_ensure_store(auth.uid());
  UPDATE user_stores
  SET store_name = v_name, updated_at = now()
  WHERE user_id = auth.uid()
  RETURNING * INTO v_store;

  PERFORM public.kudiplace_log(
    auth.uid(), 'store_renamed', 'store', v_store.id, jsonb_build_object('store_name', v_name)
  );
  RETURN v_store;
END;
$$;

CREATE OR REPLACE FUNCTION public.kudiplace_publish_product(
  p_title TEXT,
  p_description TEXT DEFAULT NULL,
  p_product_type TEXT DEFAULT 'ebook',
  p_cover_url TEXT DEFAULT NULL,
  p_price_ngn NUMERIC DEFAULT 0,
  p_price_usd NUMERIC DEFAULT 0,
  p_source_book_id UUID DEFAULT NULL
) RETURNS public.marketplace_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
  v_type TEXT := CASE WHEN lower(COALESCE(p_product_type, 'ebook')) = 'audiobook' THEN 'audiobook' ELSE 'ebook' END;
  v_ngn NUMERIC := ROUND(COALESCE(p_price_ngn, 0), 2);
  v_usd NUMERIC := ROUND(COALESCE(p_price_usd, 0), 2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.kudiplace_has_access(auth.uid()) THEN
    RAISE EXCEPTION 'Only paid users can publish products on KudiPlace.';
  END IF;
  IF trim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'Product title is required.'; END IF;
  IF v_ngn <= 0 AND v_usd <= 0 THEN RAISE EXCEPTION 'Set a price greater than zero.'; END IF;
  IF v_ngn <= 0 THEN v_ngn := ROUND(v_usd * 1500, 2); END IF;
  IF v_usd <= 0 THEN v_usd := ROUND(v_ngn / 1500, 2); END IF;

  PERFORM public.kudiplace_ensure_store(auth.uid());

  INSERT INTO marketplace_products (
    owner_id, source_book_id, title, description, product_type, cover_url,
    base_price_ngn, base_price_usd, is_published
  ) VALUES (
    auth.uid(), p_source_book_id, trim(p_title), NULLIF(trim(COALESCE(p_description, '')), ''),
    v_type, NULLIF(trim(COALESCE(p_cover_url, '')), ''), v_ngn, v_usd, true
  ) RETURNING * INTO v_product;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_published', 'product', v_product.id,
    jsonb_build_object('title', v_product.title, 'type', v_product.product_type,
                       'price_ngn', v_product.base_price_ngn, 'price_usd', v_product.base_price_usd)
  );
  RETURN v_product;
END;
$$;

-- Active premium resellers duplicate a marketplace product into their own
-- store at a marked-up price. The original price stays on the Marketplace.
CREATE OR REPLACE FUNCTION public.kudiplace_save_markup(
  p_product_id UUID,
  p_price_ngn NUMERIC,
  p_price_usd NUMERIC
) RETURNS public.reseller_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
  v_reseller public.reseller_products;
  v_ngn NUMERIC := ROUND(COALESCE(p_price_ngn, 0), 2);
  v_usd NUMERIC := ROUND(COALESCE(p_price_usd, 0), 2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.kudiplace_has_active_premium(auth.uid()) THEN
    RAISE EXCEPTION 'An active premium plan is required to mark up products.';
  END IF;

  SELECT * INTO v_product FROM marketplace_products WHERE id = p_product_id AND is_published = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found.'; END IF;
  IF v_product.owner_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot mark up your own product.';
  END IF;
  IF v_ngn <= v_product.base_price_ngn OR v_usd <= v_product.base_price_usd THEN
    RAISE EXCEPTION 'Markup price must be higher than the marketplace price in both currencies.';
  END IF;

  PERFORM public.kudiplace_ensure_store(auth.uid());

  INSERT INTO reseller_products (reseller_id, product_id, price_ngn, price_usd, is_active)
  VALUES (auth.uid(), p_product_id, v_ngn, v_usd, true)
  ON CONFLICT (reseller_id, product_id) DO UPDATE
    SET price_ngn = EXCLUDED.price_ngn,
        price_usd = EXCLUDED.price_usd,
        is_active = true,
        updated_at = now()
  RETURNING * INTO v_reseller;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_marked_up', 'reseller_product', v_reseller.id,
    jsonb_build_object('product_id', p_product_id, 'title', v_product.title,
                       'price_ngn', v_ngn, 'price_usd', v_usd,
                       'base_ngn', v_product.base_price_ngn, 'base_usd', v_product.base_price_usd)
  );
  RETURN v_reseller;
END;
$$;

CREATE OR REPLACE FUNCTION public.kudiplace_remove_markup(p_reseller_product_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reseller public.reseller_products;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO v_reseller FROM reseller_products
  WHERE id = p_reseller_product_id AND reseller_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Markup not found.'; END IF;

  UPDATE reseller_products SET is_active = false, updated_at = now() WHERE id = p_reseller_product_id;
  PERFORM public.kudiplace_log(
    auth.uid(), 'product_markup_removed', 'reseller_product', p_reseller_product_id,
    jsonb_build_object('product_id', v_reseller.product_id)
  );
  RETURN TRUE;
END;
$$;

-- ============================================================
-- 6. Promo validation for franchise plans
-- ============================================================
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
  promo_record RECORD;
BEGIN
  SELECT * INTO promo_record
  FROM promo_codes
  WHERE code = UPPER(trim(COALESCE(p_code, '')))
    AND is_active = TRUE
    AND (expires_at IS NULL OR expires_at > now())
    AND applies_to = 'franchise'
    AND (franchise_plan = 'all' OR franchise_plan = p_plan_code)
    AND plan_type = 'all';

  IF NOT FOUND THEN
    RETURN json_build_object('valid', false, 'message', 'Invalid or expired promo code for this franchise plan');
  END IF;

  IF EXISTS (
    SELECT 1 FROM promo_code_uses
    WHERE promo_code_id = promo_record.id AND user_id = p_user_id
  ) THEN
    RETURN json_build_object('valid', false, 'message', 'Promo code already used by this account');
  END IF;

  IF COALESCE(promo_record.used_count, 0) >= COALESCE(promo_record.max_uses, 1) THEN
    RETURN json_build_object('valid', false, 'message', 'Promo code usage limit exceeded');
  END IF;

  RETURN json_build_object(
    'valid', true,
    'discount_percentage', promo_record.discount_percentage,
    'promo_code_id', promo_record.id,
    'franchise_plan', promo_record.franchise_plan,
    'message', 'Promo code applied successfully'
  );
END;
$$;

-- ============================================================
-- 7. Franchise purchase + activation
-- ============================================================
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
  v_commission NUMERIC;
  v_base NUMERIC;
  v_currency TEXT;
BEGIN
  v_currency := p_row.currency;
  v_base := p_row.amount - p_row.discount_amount;
  IF v_base < 0 THEN v_base := 0; END IF;

  -- Upgrade / renewal: close any previous active plan for this user.
  UPDATE franchise_subscriptions
  SET status = 'expired', updated_at = now()
  WHERE user_id = p_row.user_id AND status = 'active' AND id <> p_row.id;

  UPDATE franchise_subscriptions
  SET status = 'active',
      starts_at = now(),
      expires_at = now() + INTERVAL '12 months',
      updated_at = now()
  WHERE id = p_row.id
  RETURNING * INTO v_row;

  IF v_row.promo_code_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM promo_code_uses
    WHERE promo_code_id = v_row.promo_code_id AND user_id = v_row.user_id
  ) THEN
    INSERT INTO promo_code_uses (promo_code_id, user_id, discount_applied, plan_type)
    VALUES (v_row.promo_code_id, v_row.user_id, v_row.discount_amount, 'franchise_' || v_row.plan_code);
    UPDATE promo_codes SET used_count = COALESCE(used_count, 0) + 1 WHERE id = v_row.promo_code_id;
  END IF;

  -- 15% referral commission on the franchise plan price (after promo discount).
  v_referrer := v_row.referrer_id;
  IF v_referrer IS NOT NULL AND v_referrer <> v_row.user_id THEN
    v_commission := ROUND(v_base * 0.15, 2);
    IF v_commission > 0 THEN
      INSERT INTO franchise_referral_commissions (
        referrer_id, buyer_id, franchise_subscription_id, amount, currency
      ) VALUES (v_referrer, v_row.user_id, v_row.id, v_commission, v_currency);

      PERFORM public.kudiplace_credit_wallet(
        v_referrer, v_commission, v_currency,
        'Franchise referral commission (15%) - ' || v_row.plan_name,
        'franchise_referral', v_row.user_id
      );
      UPDATE franchise_subscriptions
      SET referral_commission = v_commission
      WHERE id = v_row.id;
    END IF;
  END IF;

  PERFORM public.kudiplace_log(
    v_row.user_id, 'franchise_activated', 'franchise_subscription', v_row.id,
    jsonb_build_object('plan_code', v_row.plan_code, 'plan_name', v_row.plan_name,
                       'currency', v_currency, 'amount', v_row.amount,
                       'discount_amount', v_row.discount_amount,
                       'payable_amount', v_row.payable_amount,
                       'monthly_ad_allowance', v_row.monthly_ad_allowance,
                       'referrer_id', v_row.referrer_id)
  );

  RETURN v_row;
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
  v_promo RECORD;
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
    SELECT * INTO v_promo FROM promo_codes
    WHERE code = upper(trim(p_promo_code))
      AND is_active = TRUE
      AND (expires_at IS NULL OR expires_at > now())
      AND applies_to = 'franchise'
      AND (franchise_plan = 'all' OR franchise_plan = v_plan)
      AND plan_type = 'all';
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired promo code for this franchise plan'; END IF;

    IF EXISTS (SELECT 1 FROM promo_code_uses WHERE promo_code_id = v_promo.id AND user_id = v_user) THEN
      RAISE EXCEPTION 'Promo code already used by this account';
    END IF;
    IF COALESCE(v_promo.used_count, 0) >= COALESCE(v_promo.max_uses, 1) THEN
      RAISE EXCEPTION 'Promo code usage limit exceeded';
    END IF;
    v_discount_pct := COALESCE(v_promo.discount_percentage, 0);
    v_promo_id := v_promo.id;
  END IF;

  v_discount := ROUND(v_price * v_discount_pct / 100.0, 2);
  v_base := GREATEST(v_price - v_discount, 0);
  v_vat := CASE WHEN v_currency = 'NGN' THEN ROUND(v_base * 0.075, 2) ELSE 0 END;
  v_payable := ROUND(v_base + v_vat, 2);
  v_allowance := ROUND(v_price * 0.40 / 12.0, 2);

  -- Referrer: explicit share code first, then the buyer's signup referrer.
  IF p_referral_code IS NOT NULL AND trim(p_referral_code) <> '' THEN
    SELECT id INTO v_referrer FROM profiles WHERE upper(referral_code) = upper(trim(p_referral_code)) LIMIT 1;
  ELSE
    SELECT referred_by INTO v_referrer FROM profiles WHERE id = v_user;
  END IF;
  IF v_referrer = v_user THEN v_referrer := NULL; END IF;

  v_ref := 'KP-FR-' || upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 12));

  INSERT INTO franchise_subscriptions (
    user_id, plan_code, plan_name, currency, amount, discount_amount, vat_amount,
    payable_amount, promo_code_id, referrer_id, monthly_ad_allowance, reference, status
  ) VALUES (
    v_user, v_plan, public.kudiplace_franchise_name(v_plan), v_currency, v_price,
    v_discount, v_vat, v_payable, v_promo_id, v_referrer, v_allowance, v_ref,
    'pending'
  ) RETURNING * INTO v_row;

  PERFORM public.kudiplace_log(
    v_user, 'franchise_order_created', 'franchise_subscription', v_row.id,
    jsonb_build_object('plan_code', v_plan, 'currency', v_currency,
                       'amount', v_price, 'discount_amount', v_discount,
                       'vat_amount', v_vat, 'payable_amount', v_payable,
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

CREATE OR REPLACE FUNCTION public.activate_franchise_plan(
  p_user_id UUID,
  p_reference TEXT,
  p_amount_kobo INTEGER DEFAULT 0,
  p_currency TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.franchise_subscriptions;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL THEN
    RAISE EXCEPTION 'user_id and reference are required';
  END IF;

  SELECT * INTO v_row FROM franchise_subscriptions WHERE reference = p_reference FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Franchise order not found'; END IF;
  IF v_row.user_id <> p_user_id THEN RAISE EXCEPTION 'Order belongs to another account'; END IF;
  IF v_row.status = 'active' THEN RETURN TRUE; END IF;
  IF v_row.status <> 'pending' THEN RAISE EXCEPTION 'Order is not pending'; END IF;

  v_row := public.kudiplace_activate_franchise_row(v_row);
  RETURN TRUE;
END;
$$;

-- Admin: pay monthly ad allowance (40% of plan / 12) to active franchisees.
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
  v_month_start DATE := date_trunc('month', current_date)::DATE;
  v_month_end DATE := (date_trunc('month', current_date) + INTERVAL '1 month - 1 day')::DATE;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  FOR v_row IN
    SELECT * FROM franchise_subscriptions
    WHERE status = 'active'
      AND now() BETWEEN COALESCE(starts_at, now()) AND COALESCE(expires_at, now())
      AND (ad_allowance_paid_through IS NULL OR ad_allowance_paid_through < v_month_start)
  LOOP
    IF COALESCE(v_row.monthly_ad_allowance, 0) > 0 THEN
      PERFORM public.kudiplace_credit_wallet(
        v_row.user_id, v_row.monthly_ad_allowance, v_row.currency,
        'Monthly ad allowance - ' || v_row.plan_name,
        'franchise_ad_allowance', NULL
      );
      UPDATE franchise_subscriptions
      SET ad_allowance_paid_through = v_month_end, updated_at = now()
      WHERE id = v_row.id;

      PERFORM public.kudiplace_log(
        v_row.user_id, 'franchise_ad_allowance_paid', 'franchise_subscription', v_row.id,
        jsonb_build_object('amount', v_row.monthly_ad_allowance, 'currency', v_row.currency,
                           'paid_through', v_month_end)
      );
      v_count := v_count + 1;
      v_total := v_total + v_row.monthly_ad_allowance;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', TRUE, 'paid_count', v_count, 'total', v_total);
END;
$$;

-- ============================================================
-- 8. Marketplace order + activation
-- ============================================================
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

  SELECT * INTO v_product FROM marketplace_products WHERE id = p_product_id AND is_published = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
  IF v_product.owner_id = v_buyer THEN RAISE EXCEPTION 'You cannot buy your own product'; END IF;

  v_base := CASE WHEN v_currency = 'USD' THEN v_product.base_price_usd ELSE v_product.base_price_ngn END;
  v_sale := v_base;

  IF p_reseller_product_id IS NOT NULL THEN
    SELECT * INTO v_reseller FROM reseller_products
    WHERE id = p_reseller_product_id AND product_id = p_product_id AND is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reseller product not found'; END IF;
    v_sale_type := 'reseller';
    v_sale := CASE WHEN v_currency = 'USD' THEN v_reseller.price_usd ELSE v_reseller.price_ngn END;
    v_reseller_id := v_reseller.id;
    v_reseller_owner := v_reseller.reseller_id;
  ELSE
    -- Resolve promoter from share code.
    IF p_promoter_code IS NOT NULL AND trim(p_promoter_code) <> '' THEN
      SELECT id, referral_code INTO v_promo_profile
      FROM profiles
      WHERE upper(referral_code) = upper(trim(p_promoter_code))
      LIMIT 1;
      IF FOUND THEN v_promoter := v_promo_profile.id; END IF;
    END IF;
    IF v_promoter = v_buyer OR v_promoter = v_product.owner_id THEN v_promoter := NULL; END IF;

    IF v_promoter IS NOT NULL THEN
      SELECT * INTO v_franchise FROM franchise_subscriptions
      WHERE user_id = v_promoter
        AND status = 'active'
        AND (expires_at IS NULL OR expires_at > now())
        AND public.kudiplace_plan_allows_product(plan_code, v_product.product_type)
      ORDER BY expires_at DESC NULLS LAST
      LIMIT 1;

      IF FOUND THEN
        v_sale_type := 'franchisee';
      ELSE
        v_sale_type := 'affiliate';
      END IF;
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
    v_promoter_fee := ROUND(v_base * 0.30, 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSIF v_sale_type = 'affiliate' THEN
    v_platform := ROUND(v_base * 0.20, 2);
    v_promoter_fee := ROUND(v_base * 0.20, 2);
    v_subtotal := ROUND(v_base + v_platform + v_promoter_fee, 2);
  ELSE
    -- No referral: Investours keeps 40%.
    v_platform := ROUND(v_base * 0.40, 2);
    v_subtotal := ROUND(v_base + v_platform, 2);
  END IF;

  v_vat := CASE WHEN v_currency = 'NGN' THEN ROUND(v_subtotal * 0.075, 2) ELSE 0 END;
  v_final := ROUND(v_subtotal + v_vat, 2);
  v_ref := 'KP-ORD-' || upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 12));

  INSERT INTO marketplace_orders (
    reference, buyer_id, product_id, reseller_product_id, sale_type,
    promoter_id, promoter_code, owner_id, reseller_id,
    currency, base_price, sale_price, platform_fee, promoter_commission,
    seller_commission, vat_amount, final_price, status
  ) VALUES (
    v_ref, v_buyer, p_product_id, v_reseller_id, v_sale_type,
    v_promoter, NULLIF(trim(COALESCE(p_promoter_code, '')), ''), v_product.owner_id,
    v_reseller_owner,
    v_currency, v_base, v_sale, v_platform, v_promoter_fee,
    v_seller_fee, v_vat, v_final, 'pending'
  ) RETURNING * INTO v_order;

  PERFORM public.kudiplace_log(
    v_buyer, 'order_created', 'marketplace_order', v_order.id,
    jsonb_build_object('product_id', p_product_id, 'title', v_product.title,
                       'sale_type', v_sale_type, 'currency', v_currency,
                       'final_price', v_final, 'reference', v_ref,
                       'promoter_id', v_promoter,
                       'promoter_code', p_promoter_code)
  );

  RETURN jsonb_build_object(
    'success', TRUE, 'order_id', v_order.id, 'reference', v_ref,
    'product_id', p_product_id, 'product_title', v_product.title,
    'sale_type', v_sale_type, 'currency', v_currency,
    'base_price', v_base, 'sale_price', v_sale,
    'platform_fee', v_platform, 'promoter_commission', v_promoter_fee,
    'seller_commission', v_seller_fee, 'vat_amount', v_vat,
    'final_price', v_final, 'amount_kobo', ROUND(v_final * 100)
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

  SELECT * INTO v_order FROM marketplace_orders WHERE reference = p_reference FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF v_order.buyer_id <> p_user_id THEN RAISE EXCEPTION 'Order belongs to another account'; END IF;
  IF v_order.status = 'paid' THEN RETURN TRUE; END IF;
  IF v_order.status <> 'pending' THEN RAISE EXCEPTION 'Order is not pending'; END IF;

  UPDATE marketplace_orders
  SET status = 'paid', paid_at = now()
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  SELECT * INTO v_product FROM marketplace_products WHERE id = v_order.product_id;

  -- Publisher always receives their set base price.
  PERFORM public.kudiplace_credit_wallet(
    v_order.owner_id, v_order.base_price, v_order.currency,
    'KudiPlace sale: ' || COALESCE(v_product.title, 'Digital product'),
    'marketplace_sale', v_order.buyer_id
  );

  -- Reseller receives the markup profit.
  IF v_order.sale_type = 'reseller' AND v_order.reseller_id IS NOT NULL THEN
    PERFORM public.kudiplace_credit_wallet(
      v_order.reseller_id, v_order.seller_commission, v_order.currency,
      'KudiPlace reseller markup profit: ' || COALESCE(v_product.title, 'Digital product'),
      'marketplace_reseller', v_order.buyer_id
    );
  END IF;

  -- Affiliate / franchisee promoter commission.
  IF v_order.promoter_id IS NOT NULL AND v_order.promoter_commission > 0 THEN
    PERFORM public.kudiplace_credit_wallet(
      v_order.promoter_id, v_order.promoter_commission, v_order.currency,
      CASE WHEN v_order.sale_type = 'franchisee'
        THEN 'KudiPlace franchisee commission (30%): '
        ELSE 'KudiPlace affiliate commission (20%): ' END || COALESCE(v_product.title, 'Digital product'),
      CASE WHEN v_order.sale_type = 'franchisee' THEN 'franchisee_commission' ELSE 'affiliate_commission' END,
      v_order.buyer_id
    );
  END IF;

  PERFORM public.kudiplace_log(
    v_order.buyer_id, 'order_paid', 'marketplace_order', v_order.id,
    jsonb_build_object('reference', v_order.reference, 'product_id', v_order.product_id,
                       'title', v_product.title, 'sale_type', v_order.sale_type,
                       'currency', v_order.currency, 'final_price', v_order.final_price,
                       'vat_amount', v_order.vat_amount, 'platform_fee', v_order.platform_fee,
                       'promoter_commission', v_order.promoter_commission,
                       'seller_commission', v_order.seller_commission,
                       'owner_id', v_order.owner_id, 'promoter_id', v_order.promoter_id,
                       'reseller_id', v_order.reseller_id)
  );

  INSERT INTO notifications (user_id, title, message, type)
  VALUES (v_order.owner_id, 'KudiPlace Sale!',
    'Your product "' || COALESCE(v_product.title, 'Digital product') || '" was sold.',
    'marketplace_sale');

  RETURN TRUE;
END;
$$;

-- ============================================================
-- 9. Analytics helper (self or admin)
-- ============================================================
CREATE OR REPLACE FUNCTION public.kudiplace_store_analytics(p_user_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := COALESCE(p_user_id, auth.uid());
  v_products INTEGER;
  v_sold INTEGER;
  v_affiliate INTEGER;
  v_revenue NUMERIC;
  v_ngn NUMERIC;
  v_usd NUMERIC;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF v_user <> auth.uid() AND NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  SELECT COUNT(*) INTO v_products FROM marketplace_products WHERE owner_id = v_user AND is_published = true;
  SELECT COUNT(*), COALESCE(SUM(base_price), 0)
  INTO v_sold, v_revenue
  FROM marketplace_orders WHERE owner_id = v_user AND status = 'paid';

  SELECT COALESCE(SUM(promoter_commission), 0) INTO v_ngn
  FROM marketplace_orders WHERE promoter_id = v_user AND status = 'paid' AND currency = 'NGN';
  SELECT COALESCE(SUM(promoter_commission), 0) INTO v_usd
  FROM marketplace_orders WHERE promoter_id = v_user AND status = 'paid' AND currency = 'USD';

  SELECT COUNT(*) INTO v_affiliate
  FROM marketplace_orders WHERE promoter_id = v_user AND status = 'paid';

  RETURN jsonb_build_object(
    'products_listed', v_products,
    'products_sold', v_sold,
    'revenue', v_revenue,
    'promotions_sold', v_affiliate,
    'promotion_earnings_ngn', v_ngn,
    'promotion_earnings_usd', v_usd
  );
END;
$$;

-- ============================================================
-- 10. Grants
-- ============================================================
REVOKE ALL ON FUNCTION public.kudiplace_get_store() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_get_store() TO authenticated;

REVOKE ALL ON FUNCTION public.kudiplace_rename_store(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_rename_store(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.kudiplace_save_markup(UUID, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_save_markup(UUID, NUMERIC, NUMERIC) TO authenticated;

REVOKE ALL ON FUNCTION public.kudiplace_remove_markup(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_remove_markup(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_franchise_promo_code(TEXT, TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_franchise_order(TEXT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.activate_franchise_plan(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_franchise_plan(UUID, TEXT, INTEGER, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.pay_franchise_ad_allowances() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pay_franchise_ad_allowances() TO authenticated;

REVOKE ALL ON FUNCTION public.create_marketplace_order(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_marketplace_order(UUID, UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.activate_marketplace_order(UUID, TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_marketplace_order(UUID, TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.kudiplace_store_analytics(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_store_analytics(UUID) TO authenticated;

GRANT EXECUTE ON FUNCTION public.kudiplace_has_access(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kudiplace_has_active_premium(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kudiplace_plan_allows_product(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kudiplace_franchise_price(TEXT, TEXT) TO authenticated;
