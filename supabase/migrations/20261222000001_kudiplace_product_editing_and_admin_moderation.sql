-- Product detail editing, one markup per product, and admin product moderation.

-- ------------------------------------------------------------
-- 1. One markup per product per user (no re-markup overwrite)
-- ------------------------------------------------------------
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
  IF EXISTS (
    SELECT 1 FROM reseller_products
    WHERE reseller_id = auth.uid() AND product_id = p_product_id
  ) THEN
    RAISE EXCEPTION 'You have already marked up this product. Edit it in My Store instead.';
  END IF;
  IF v_ngn <= v_product.base_price_ngn OR v_usd <= v_product.base_price_usd THEN
    RAISE EXCEPTION 'Markup price must be higher than the marketplace price in both currencies.';
  END IF;

  PERFORM public.kudiplace_ensure_store(auth.uid());

  INSERT INTO reseller_products (reseller_id, product_id, price_ngn, price_usd, is_active)
  VALUES (auth.uid(), p_product_id, v_ngn, v_usd, true)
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

REVOKE ALL ON FUNCTION public.kudiplace_save_markup(UUID, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_save_markup(UUID, NUMERIC, NUMERIC) TO authenticated;

-- ------------------------------------------------------------
-- 2. Owner/admin can edit uploaded product details (not prices)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kudiplace_update_own_product_details(
  p_product_id UUID,
  p_title TEXT,
  p_description TEXT DEFAULT NULL,
  p_product_type TEXT DEFAULT NULL,
  p_cover_url TEXT DEFAULT NULL,
  p_product_file_path TEXT DEFAULT NULL,
  p_product_file_name TEXT DEFAULT NULL
) RETURNS public.marketplace_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
  v_type TEXT;
  v_file_path TEXT := NULLIF(trim(COALESCE(p_product_file_path, '')), '');
  v_file_name TEXT := NULLIF(trim(COALESCE(p_product_file_name, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF trim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'Product title is required.'; END IF;

  SELECT * INTO v_product FROM public.marketplace_products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND OR (
    v_product.owner_id <> auth.uid()
    AND NOT public.has_role(auth.uid(), 'admin'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'This product is not in your store.';
  END IF;

  v_type := CASE
    WHEN lower(COALESCE(p_product_type, v_product.product_type)) = 'audiobook' THEN 'audiobook'
    ELSE 'ebook'
  END;

  IF v_file_path IS NOT NULL
     AND v_file_path IS DISTINCT FROM v_product.product_file_path
     AND split_part(v_file_path, '/', 1) <> auth.uid()::TEXT
     AND split_part(v_file_path, '/', 1) <> v_product.owner_id::TEXT THEN
    RAISE EXCEPTION 'Product file path is not valid for this product.';
  END IF;

  UPDATE public.marketplace_products
  SET title = trim(p_title),
      description = NULLIF(trim(COALESCE(p_description, '')), ''),
      product_type = v_type,
      cover_url = NULLIF(trim(COALESCE(p_cover_url, '')), ''),
      product_file_path = COALESCE(v_file_path, product_file_path),
      product_file_name = COALESCE(v_file_name, product_file_name),
      product_file_size = CASE
        WHEN v_file_path IS NOT NULL AND v_file_path IS DISTINCT FROM v_product.product_file_path
          THEN (SELECT (metadata->>'size')::BIGINT
                FROM storage.objects
                WHERE bucket_id = 'kudiplace-products' AND name = v_file_path)
        ELSE product_file_size
      END,
      updated_at = now()
  WHERE id = p_product_id
  RETURNING * INTO v_product;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_details_updated', 'product', v_product.id,
    jsonb_build_object('title', v_product.title, 'type', v_product.product_type,
                       'cover_url', v_product.cover_url,
                       'file_name', v_product.product_file_name)
  );
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_update_own_product_details(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_update_own_product_details(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 3. Admin moderation: hide/unhide and delete products
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kudiplace_admin_set_product_visibility(
  p_product_id UUID,
  p_is_published BOOLEAN
) RETURNS public.marketplace_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  UPDATE public.marketplace_products
  SET is_published = COALESCE(p_is_published, true),
      updated_at = now()
  WHERE id = p_product_id
  RETURNING * INTO v_product;

  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  PERFORM public.kudiplace_log(
    auth.uid(),
    CASE WHEN v_product.is_published THEN 'product_unhidden' ELSE 'product_hidden' END,
    'product', v_product.id,
    jsonb_build_object('title', v_product.title, 'is_published', v_product.is_published)
  );
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_admin_set_product_visibility(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_admin_set_product_visibility(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.kudiplace_admin_delete_product(p_product_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT * INTO v_product FROM public.marketplace_products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE product_id = p_product_id AND status IN ('pending', 'paid')
  ) THEN
    RAISE EXCEPTION 'Products with pending or completed purchases cannot be deleted; hide this product instead to preserve purchase history.';
  END IF;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_admin_deleted', 'product', p_product_id,
    jsonb_build_object('title', v_product.title, 'owner_id', v_product.owner_id)
  );

  DELETE FROM public.marketplace_products WHERE id = p_product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_admin_delete_product(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_admin_delete_product(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
