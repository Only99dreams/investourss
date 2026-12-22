import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface FranchiseAffiliateEarning {
  plan_code: string;
  currency: "NGN" | "USD";
  unit_sales: number;
  amount: number;
}

export function useFranchiseAffiliateEarnings(userId: string | undefined) {
  const [rows, setRows] = useState<FranchiseAffiliateEarning[]>([]);
  const [loading, setLoading] = useState(Boolean(userId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (!userId) {
      setRows([]);
      setError(null);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    const fetchEarnings = async () => {
      setLoading(true);
      setError(null);
      try {
        const { data, error: queryError } = await supabase.rpc(
          "get_kudiplace_franchise_referral_earnings",
        );
        if (queryError) throw queryError;
        const earningRows = (data ?? []).map((row) => {
          if (row.currency !== "NGN" && row.currency !== "USD") {
            throw new Error(`Unsupported franchise commission currency: ${row.currency}`);
          }
          return {
            ...row,
            currency: row.currency,
            unit_sales: Number(row.unit_sales),
            amount: Number(row.amount),
          };
        });
        if (active) setRows(earningRows);
      } catch (fetchError) {
        console.error("Failed to load franchise affiliate earnings:", fetchError);
        if (active) setError("Franchise affiliate earnings could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchEarnings();
    return () => {
      active = false;
    };
  }, [userId]);

  return { rows, loading, error };
}
