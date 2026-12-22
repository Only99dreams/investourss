CREATE OR REPLACE FUNCTION public.get_kudiplace_franchise_referral_earnings()
RETURNS TABLE (
  plan_code TEXT,
  currency TEXT,
  unit_sales BIGINT,
  amount NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE(fs.plan_code, 'other') AS plan_code,
    frc.currency,
    COUNT(DISTINCT frc.franchise_subscription_id) AS unit_sales,
    COALESCE(SUM(frc.amount), 0) AS amount
  FROM public.franchise_referral_commissions AS frc
  LEFT JOIN public.franchise_subscriptions AS fs
    ON fs.id = frc.franchise_subscription_id
  WHERE auth.uid() IS NOT NULL
    AND frc.referrer_id = auth.uid()
  GROUP BY COALESCE(fs.plan_code, 'other'), frc.currency
  ORDER BY COALESCE(fs.plan_code, 'other'), frc.currency;
$$;

REVOKE ALL ON FUNCTION public.get_kudiplace_franchise_referral_earnings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_kudiplace_franchise_referral_earnings() TO authenticated;
