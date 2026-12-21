import { useEffect, useState } from "react";
import {
  DEFAULT_PUBLIC_COMMISSION_RATES,
  type PublicCommissionRates,
} from "@/lib/kudiplace";
import { getPublicCommissionRates } from "@/lib/kudiplaceApi";

let ratesRequest: Promise<PublicCommissionRates> | null = null;

function loadRates() {
  if (!ratesRequest) {
    ratesRequest = getPublicCommissionRates().catch((error: unknown) => {
      ratesRequest = null;
      throw error;
    });
  }
  return ratesRequest;
}

export function invalidatePublicCommissionRates() {
  ratesRequest = null;
}

export function usePublicCommissionRates() {
  const [rates, setRates] = useState(DEFAULT_PUBLIC_COMMISSION_RATES);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadRates()
      .then((loadedRates) => {
        if (!active) return;
        setRates(loadedRates);
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Current commission rates could not be loaded.",
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { rates, isLoading, error };
}
