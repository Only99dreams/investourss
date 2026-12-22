-- Owners can change their own product prices without a franchise.
-- Franchise commission changes still require an active franchise or admin.
CREATE OR REPLACE FUNCTION public.kudiplace_guard_franchise_product_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.franchise_commission_rate IS NOT DISTINCT FROM OLD.franchise_commission_rate THEN
    RETURN NEW;
  END IF;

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
    RAISE EXCEPTION 'An active franchise is required to change product commissions.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_franchise_product_settings ON public.marketplace_products;
CREATE TRIGGER guard_franchise_product_settings
  BEFORE UPDATE ON public.marketplace_products
  FOR EACH ROW
  EXECUTE FUNCTION public.kudiplace_guard_franchise_product_settings();
