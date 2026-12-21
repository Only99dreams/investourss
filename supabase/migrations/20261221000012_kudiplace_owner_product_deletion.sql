CREATE OR REPLACE FUNCTION public.kudiplace_delete_product(p_product_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;

  SELECT owner_id
  INTO v_owner_id
  FROM public.marketplace_products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND OR v_owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'Product not found in your store';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.marketplace_orders
    WHERE product_id = p_product_id
      AND status IN ('pending', 'paid')
  ) THEN
    RAISE EXCEPTION 'Products with pending or completed purchases cannot be deleted';
  END IF;

  DELETE FROM public.marketplace_products
  WHERE id = p_product_id
    AND owner_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.kudiplace_delete_product(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kudiplace_delete_product(UUID) TO authenticated;
