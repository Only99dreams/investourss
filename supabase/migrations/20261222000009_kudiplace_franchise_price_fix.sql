-- ============================================================
-- KudiPlace: align franchise plan price with the pricing page
-- ============================================================
-- The franchise plans page (src/lib/kudiplace.ts FRANCHISE_PLANS) charges
-- NGN 195,000 / 585,000 / 1,755,000 and USD 99 / 299 / 899. Make sure the
-- backend price function returns those same values, overriding any older
-- definition (e.g. the 60,000 / 180,000 / 540,000 values).
-- ============================================================

CREATE OR REPLACE FUNCTION public.kudiplace_franchise_price(p_plan_code TEXT, p_currency TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE upper(COALESCE(p_currency, 'NGN'))
    WHEN 'USD' THEN CASE p_plan_code
      WHEN 'ebooks' THEN 99.00
      WHEN 'audiobooks' THEN 299.00
      WHEN 'complete' THEN 899.00
      ELSE 0 END
    ELSE CASE p_plan_code
      WHEN 'ebooks' THEN 195000.00
      WHEN 'audiobooks' THEN 585000.00
      WHEN 'complete' THEN 1755000.00
      ELSE 0 END
  END::NUMERIC;
$$;

GRANT EXECUTE ON FUNCTION public.kudiplace_franchise_price(TEXT, TEXT) TO authenticated;