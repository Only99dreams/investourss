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
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;
  IF v_ngn <= 0 OR v_usd <= 0 THEN
    RAISE EXCEPTION 'Both product prices must be greater than zero.';
  END IF;
  IF v_rate < 0 OR v_rate > 1 THEN
    RAISE EXCEPTION 'Commission must be between 0%% and 100%%.';
  END IF;
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role)
     AND NOT EXISTS (
       SELECT 1
       FROM public.franchise_subscriptions fs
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This product is not in your store.';
  END IF;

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

  IF public.has_role(p_user_id, 'admin'::public.app_role) THEN
    SELECT period_start, period_end
    INTO v_start, v_end
    FROM public.bookmaker_subscription_credits
    WHERE user_id = p_user_id
      AND subscription_type = 'annual'
      AND period_end > now()
    ORDER BY period_end DESC
    LIMIT 1;

    v_type := 'annual';
    IF NOT FOUND THEN
      v_start := now();
      v_end := v_start + INTERVAL '1 year';
    END IF;
  ELSIF FOUND AND (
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
      OR (
        public.has_role(auth.uid(), 'admin'::public.app_role)
        AND EXISTS (
          SELECT 1
          FROM public.marketplace_products mp
          WHERE mp.product_file_path = storage.objects.name
        )
      )
    )
  );
