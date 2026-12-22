-- When a publisher changes the base price of a product, keep the reseller
-- markup profit the same. Each active markup price moves by the same amount
-- as the base price in both currencies.
CREATE OR REPLACE FUNCTION public.kudiplace_sync_markup_prices_on_base_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_delta_ngn NUMERIC;
  v_delta_usd NUMERIC;
BEGIN
  v_delta_ngn := ROUND(NEW.base_price_ngn - OLD.base_price_ngn, 2);
  v_delta_usd := ROUND(NEW.base_price_usd - OLD.base_price_usd, 2);

  IF v_delta_ngn = 0 AND v_delta_usd = 0 THEN
    RETURN NEW;
  END IF;

  UPDATE public.reseller_products
  SET price_ngn = GREATEST(ROUND(price_ngn + v_delta_ngn, 2), ROUND(NEW.base_price_ngn + 0.01, 2)),
      price_usd = GREATEST(ROUND(price_usd + v_delta_usd, 2), ROUND(NEW.base_price_usd + 0.01, 2)),
      updated_at = now()
  WHERE product_id = NEW.id
    AND is_active = true;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_markup_prices_on_base_change ON public.marketplace_products;
CREATE TRIGGER sync_markup_prices_on_base_change
  AFTER UPDATE OF base_price_ngn, base_price_usd ON public.marketplace_products
  FOR EACH ROW
  EXECUTE FUNCTION public.kudiplace_sync_markup_prices_on_base_change();
