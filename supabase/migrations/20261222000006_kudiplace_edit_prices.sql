-- ------------------------------------------------------------
-- 1. Owners can change their own product prices (no franchise needed)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kudiplace_update_own_product_price(
  p_product_id UUID,
  p_price_ngn NUMERIC,
  p_price_usd NUMERIC
) RETURNS public.marketplace_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.marketplace_products;
  v_ngn NUMERIC := ROUND(COALESCE(p_price_ngn, 0), 2);
  v_usd NUMERIC := ROUND(COALESCE(p_price_usd, 0), 2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;
  IF v_ngn <= 0 OR v_usd <= 0 THEN
    RAISE EXCEPTION 'Both product prices must be greater than zero.';
  END IF;

  UPDATE public.marketplace_products
  SET base_price_ngn = v_ngn,
      base_price_usd = v_usd,
      updated_at = now()
  WHERE id = p_product_id
    AND owner_id = auth.uid()
  RETURNING * INTO v_product;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This product is not in your store.';
  END IF;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_price_updated', 'product', v_product.id,
    jsonb_build_object('price_ngn', v_ngn, 'price_usd', v_usd)
  );
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_update_own_product_price(UUID, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_update_own_product_price(UUID, NUMERIC, NUMERIC) TO authenticated;

-- ------------------------------------------------------------
-- 2. Resellers can change only the price of a marked-up product
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kudiplace_update_markup_price(
  p_reseller_product_id UUID,
  p_price_ngn NUMERIC,
  p_price_usd NUMERIC
) RETURNS public.reseller_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reseller public.reseller_products;
  v_product public.marketplace_products;
  v_ngn NUMERIC := ROUND(COALESCE(p_price_ngn, 0), 2);
  v_usd NUMERIC := ROUND(COALESCE(p_price_usd, 0), 2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;
  IF NOT public.kudiplace_has_active_premium(auth.uid()) THEN
    RAISE EXCEPTION 'An active premium plan is required to change markup prices.';
  END IF;

  SELECT * INTO v_reseller FROM public.reseller_products
  WHERE id = p_reseller_product_id
    AND reseller_id = auth.uid()
    AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Markup not found.';
  END IF;

  SELECT * INTO v_product FROM public.marketplace_products WHERE id = v_reseller.product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.';
  END IF;

  IF v_ngn <= v_product.base_price_ngn OR v_usd <= v_product.base_price_usd THEN
    RAISE EXCEPTION 'Markup price must be higher than the publisher price in both currencies.';
  END IF;

  UPDATE public.reseller_products
  SET price_ngn = v_ngn,
      price_usd = v_usd,
      updated_at = now()
  WHERE id = p_reseller_product_id
  RETURNING * INTO v_reseller;

  PERFORM public.kudiplace_log(
    auth.uid(), 'product_markup_price_updated', 'reseller_product', v_reseller.id,
    jsonb_build_object('product_id', v_reseller.product_id,
                       'price_ngn', v_ngn, 'price_usd', v_usd,
                       'base_ngn', v_product.base_price_ngn, 'base_usd', v_product.base_price_usd)
  );
  RETURN v_reseller;
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_update_markup_price(UUID, NUMERIC, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_update_markup_price(UUID, NUMERIC, NUMERIC) TO authenticated;
