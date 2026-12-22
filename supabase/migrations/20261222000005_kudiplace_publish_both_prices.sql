-- Require both Naira and Dollar prices when publishing a product to the marketplace.
-- The publisher must set both amounts; the server no longer fills a missing currency.

CREATE OR REPLACE FUNCTION public.kudiplace_publish_product(
  p_title TEXT,
  p_description TEXT DEFAULT NULL,
  p_product_type TEXT DEFAULT 'ebook',
  p_cover_url TEXT DEFAULT NULL,
  p_price_ngn NUMERIC DEFAULT 0,
  p_price_usd NUMERIC DEFAULT 0,
  p_source_book_id UUID DEFAULT NULL,
  p_product_file_path TEXT DEFAULT NULL,
  p_product_file_name TEXT DEFAULT NULL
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
  v_file_path TEXT := NULLIF(trim(COALESCE(p_product_file_path, '')), '');
  v_file_name TEXT := NULLIF(trim(COALESCE(p_product_file_name, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.kudiplace_has_access(auth.uid()) THEN
    RAISE EXCEPTION 'Only paid users (or admins) can publish products on KudiPlace.';
  END IF;
  IF trim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'Product title is required.'; END IF;
  IF v_ngn <= 0 OR v_usd <= 0 THEN
    RAISE EXCEPTION 'Set a price greater than zero in both Naira and Dollars.';
  END IF;

  -- Validate the optional source book belongs to the publisher.
  IF p_source_book_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bookmaker_books b WHERE b.id = p_source_book_id AND b.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Source book not found for this account.';
  END IF;

  -- Product files must live inside the publisher's own storage folder.
  IF v_file_path IS NOT NULL AND split_part(v_file_path, '/', 1) <> auth.uid()::TEXT THEN
    RAISE EXCEPTION 'Product file path is not valid for this account.';
  END IF;

  PERFORM public.kudiplace_ensure_store(auth.uid());

  INSERT INTO marketplace_products (
    owner_id, source_book_id, title, description, product_type, cover_url,
    base_price_ngn, base_price_usd, is_published,
    product_file_path, product_file_name, product_file_size
  ) VALUES (
    auth.uid(), p_source_book_id, trim(p_title), NULLIF(trim(COALESCE(p_description, '')), ''),
    v_type, NULLIF(trim(COALESCE(p_cover_url, '')), ''), v_ngn, v_usd, true,
    v_file_path, v_file_name,
    CASE
      WHEN v_file_path IS NULL THEN NULL
      ELSE (SELECT (metadata->>'size')::BIGINT FROM storage.objects WHERE bucket_id = 'kudiplace-products' AND name = v_file_path)
    END
  ) RETURNING * INTO v_product;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_published', 'product', v_product.id,
    jsonb_build_object('title', v_product.title, 'type', v_product.product_type,
                       'price_ngn', v_product.base_price_ngn, 'price_usd', v_product.base_price_usd,
                       'file', v_product.product_file_name)
  );
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
