-- ============================================================
-- KudiPlace: admin access + publish RPC hardening
-- ============================================================
-- Fixes 400 errors when an admin (who may not hold a paid plan) publishes a
-- product, renames a store or marks up a product. Also refreshes the PostgREST
-- schema cache so the kudiplace_* RPCs are visible immediately.
--
-- Apply after 20261221000000_kudiplace_marketplace.sql.
-- Idempotent and safe to re-run.
-- ============================================================

CREATE OR REPLACE FUNCTION public.kudiplace_has_access(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND (
    public.has_role(p_user_id, 'admin'::public.app_role)
    OR EXISTS (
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

CREATE OR REPLACE FUNCTION public.kudiplace_has_active_premium(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL AND (
    public.has_role(p_user_id, 'admin'::public.app_role)
    OR EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = p_user_id
        AND COALESCE(p.has_active_subscription, FALSE) = TRUE
        AND (p.subscription_expires_at IS NULL OR p.subscription_expires_at > now())
        AND lower(COALESCE(p.subscription_type, '')) NOT IN ('', 'free')
    )
  );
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
    RAISE EXCEPTION 'Only paid users (or admins) can publish products on KudiPlace.';
  END IF;
  IF trim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'Product title is required.'; END IF;
  IF v_ngn <= 0 AND v_usd <= 0 THEN RAISE EXCEPTION 'Set a price greater than zero.'; END IF;
  IF v_ngn <= 0 THEN v_ngn := ROUND(v_usd * 1500, 2); END IF;
  IF v_usd <= 0 THEN v_usd := ROUND(v_ngn / 1500, 2); END IF;

  -- Validate the optional source book belongs to the publisher.
  IF p_source_book_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bookmaker_books b WHERE b.id = p_source_book_id AND b.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Source book not found for this account.';
  END IF;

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

REVOKE ALL ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID) TO authenticated;

GRANT EXECUTE ON FUNCTION public.kudiplace_has_access(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kudiplace_has_active_premium(UUID) TO authenticated;

-- Make PostgREST pick up the kudiplace_* functions immediately.
NOTIFY pgrst, 'reload schema';
