-- Admins receive one free 12-month Complete Franchise grant, including the
-- standard monthly ad allowance. Removing the admin role expires that grant.
ALTER TABLE public.franchise_subscriptions
  ADD COLUMN IF NOT EXISTS is_admin_grant BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.ensure_kudiplace_admin_franchise_grant(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
 PERFORM 1
 FROM public.profiles
 WHERE id = p_user_id
 FOR UPDATE;

 IF EXISTS (
   SELECT 1
   FROM public.user_roles
   WHERE user_id = p_user_id
     AND role = 'admin'::public.app_role
 ) THEN
   UPDATE public.franchise_subscriptions
   SET status = 'expired',
       updated_at = now()
   WHERE user_id = p_user_id
     AND is_admin_grant = TRUE
     AND status = 'active'
     AND expires_at <= now();

   IF NOT EXISTS (
     SELECT 1
     FROM public.franchise_subscriptions
     WHERE user_id = p_user_id
       AND is_admin_grant = TRUE
       AND status = 'active'
       AND starts_at <= now()
       AND expires_at > now()
   ) THEN
     INSERT INTO public.franchise_subscriptions (
       user_id,
       plan_code,
       plan_name,
       currency,
       amount,
       discount_amount,
       vat_amount,
       payable_amount,
       monthly_ad_allowance,
       reference,
       status,
       starts_at,
       expires_at,
       is_admin_grant
     ) VALUES (
       p_user_id,
       'complete',
       'Complete Franchise (Admin Grant)',
       'NGN',
       1755000,
       1755000,
       0,
       0,
       58500,
       'KPF-ADMIN-' || upper(replace(gen_random_uuid()::TEXT, '-', '')),
       'active',
       now(),
       now() + INTERVAL '12 months',
       TRUE
     );
   END IF;
 ELSE
   UPDATE public.franchise_subscriptions
   SET status = 'expired',
       expires_at = LEAST(COALESCE(expires_at, now()), now()),
       updated_at = now()
   WHERE user_id = p_user_id
     AND is_admin_grant = TRUE
     AND status = 'active';
 END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_kudiplace_admin_franchise_grant(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.sync_kudiplace_admin_franchise_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'admin'::public.app_role THEN
      PERFORM public.ensure_kudiplace_admin_franchise_grant(OLD.user_id);
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'admin'::public.app_role THEN
      PERFORM public.ensure_kudiplace_admin_franchise_grant(OLD.user_id);
    END IF;
    IF NEW.role = 'admin'::public.app_role THEN
      PERFORM public.ensure_kudiplace_admin_franchise_grant(NEW.user_id);
    END IF;
  ELSE
    IF NEW.role = 'admin'::public.app_role THEN
      PERFORM public.ensure_kudiplace_admin_franchise_grant(NEW.user_id);
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_kudiplace_admin_franchise_grant() FROM PUBLIC;

DROP TRIGGER IF EXISTS sync_kudiplace_admin_franchise_grant ON public.user_roles;
CREATE TRIGGER sync_kudiplace_admin_franchise_grant
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_kudiplace_admin_franchise_grant();

DO $$
DECLARE
  v_admin RECORD;
BEGIN
  FOR v_admin IN
    SELECT DISTINCT user_id
    FROM public.user_roles
    WHERE role = 'admin'::public.app_role
  LOOP
    PERFORM public.ensure_kudiplace_admin_franchise_grant(v_admin.user_id);
  END LOOP;
END;
$$;
