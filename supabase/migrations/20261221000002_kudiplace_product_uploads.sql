-- ============================================================
-- KudiPlace: product file + cover page uploads
-- ============================================================
-- Lets store owners upload the digital product file (PDF/EPUB/audio/ZIP)
-- and a cover image when publishing a product.
--
-- Apply after 20261221000001_kudiplace_publish_fix.sql.
-- Idempotent and safe to re-run.
-- ============================================================

ALTER TABLE public.marketplace_products
  ADD COLUMN IF NOT EXISTS product_file_path TEXT,
  ADD COLUMN IF NOT EXISTS product_file_name TEXT,
  ADD COLUMN IF NOT EXISTS product_file_size BIGINT;

-- ------------------------------------------------------------
-- Storage buckets
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kudiplace-covers',
  'kudiplace-covers',
  TRUE,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kudiplace-products',
  'kudiplace-products',
  FALSE,
  209715200,
  NULL
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ------------------------------------------------------------
-- Cover bucket policies (public read, owner writes)
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "KudiPlace covers are publicly readable" ON storage.objects;
CREATE POLICY "KudiPlace covers are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'kudiplace-covers');

DROP POLICY IF EXISTS "Users upload own KudiPlace covers" ON storage.objects;
CREATE POLICY "Users upload own KudiPlace covers"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kudiplace-covers'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

DROP POLICY IF EXISTS "Users update own KudiPlace covers" ON storage.objects;
CREATE POLICY "Users update own KudiPlace covers"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'kudiplace-covers'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  )
  WITH CHECK (
    bucket_id = 'kudiplace-covers'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

DROP POLICY IF EXISTS "Users delete own KudiPlace covers" ON storage.objects;
CREATE POLICY "Users delete own KudiPlace covers"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'kudiplace-covers'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

-- ------------------------------------------------------------
-- Product file bucket policies (private; owner + paid buyers can read)
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "KudiPlace product files readable by owner or paid buyer" ON storage.objects;
CREATE POLICY "KudiPlace product files readable by owner or paid buyer"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'kudiplace-products'
    AND (
      (storage.foldername(name))[1] = auth.uid()::TEXT
      OR EXISTS (
        SELECT 1
        FROM public.marketplace_products mp
        JOIN public.marketplace_orders mo ON mo.product_id = mp.id
        WHERE mp.product_file_path = storage.objects.name
          AND mp.is_published = TRUE
          AND mo.buyer_id = auth.uid()
          AND mo.status = 'paid'
      )
    )
  );

DROP POLICY IF EXISTS "Users upload own KudiPlace product files" ON storage.objects;
CREATE POLICY "Users upload own KudiPlace product files"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kudiplace-products'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

DROP POLICY IF EXISTS "Users update own KudiPlace product files" ON storage.objects;
CREATE POLICY "Users update own KudiPlace product files"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'kudiplace-products'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  )
  WITH CHECK (
    bucket_id = 'kudiplace-products'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

DROP POLICY IF EXISTS "Users delete own KudiPlace product files" ON storage.objects;
CREATE POLICY "Users delete own KudiPlace product files"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'kudiplace-products'
    AND (storage.foldername(name))[1] = auth.uid()::TEXT
  );

-- ------------------------------------------------------------
-- Publish RPC: add product file path/name arguments
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.kudiplace_publish_product(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, UUID);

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
  IF v_ngn <= 0 AND v_usd <= 0 THEN RAISE EXCEPTION 'Set a price greater than zero.'; END IF;
  IF v_ngn <= 0 THEN v_ngn := ROUND(v_usd * 1500, 2); END IF;
  IF v_usd <= 0 THEN v_usd := ROUND(v_ngn / 1500, 2); END IF;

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
