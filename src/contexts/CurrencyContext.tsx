import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatMoney, type Currency } from "@/lib/pricing";

const STORAGE_KEY = "investours.currency";

interface CurrencyContextValue {
  currency: Currency;
  /** True while the first geo-IP lookup is still in flight. */
  isDetecting: boolean;
  /** True when the member has explicitly chosen a currency. */
  isManual: boolean;
  setCurrency: (currency: Currency) => void;
  toggleCurrency: () => void;
  /** Format a value in the currently selected currency. */
  format: (amount: number) => string;
}

const CurrencyContext = createContext<CurrencyContextValue | undefined>(undefined);

function readStoredCurrency(): Currency | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "NGN" || stored === "USD") return stored;
  } catch {
    // localStorage can be unavailable in private/embedded contexts.
  }
  return null;
}

/** Best-effort fallback used before (or instead of) the geo-IP lookup. */
function currencyFromTimezone(): Currency {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone === "Africa/Lagos") return "NGN";
  } catch {
    // Ignore — default to the international storefront.
  }
  return "USD";
}

/**
 * Ask a free geo-IP service which country the visitor is in. Nigerian traffic
 * gets the naira storefront; everyone else gets USD. Any failure falls back to
 * the timezone heuristic rather than blocking the page.
 */
async function detectCurrency(): Promise<Currency> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const response = await fetch("https://ipwho.is/", {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);

    if (response.ok) {
      const data = (await response.json()) as {
        success?: boolean;
        country_code?: string;
      };
      if (data?.success !== false && typeof data?.country_code === "string") {
        return data.country_code.toUpperCase() === "NG" ? "NGN" : "USD";
      }
    }
  } catch {
    // Network blocked, timed out, or the service is down.
  }
  return currencyFromTimezone();
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [storedCurrency] = useState<Currency | null>(() => readStoredCurrency());
  const [currency, setCurrencyState] = useState<Currency>(
    () => storedCurrency ?? currencyFromTimezone(),
  );
  const [isManual, setIsManual] = useState<boolean>(Boolean(storedCurrency));
  const [isDetecting, setIsDetecting] = useState<boolean>(!storedCurrency);

  useEffect(() => {
    // A manual choice always wins. Only auto-detect when the member has not
    // picked a currency themselves.
    if (storedCurrency) return;

    let cancelled = false;
    void detectCurrency().then((detected) => {
      if (cancelled) return;
      setCurrencyState(detected);
      setIsDetecting(false);
    });

    return () => {
      cancelled = true;
    };
  }, [storedCurrency]);

  const setCurrency = useCallback((next: Currency) => {
    setCurrencyState(next);
    setIsManual(true);
    setIsDetecting(false);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Persisting is a convenience, not a requirement.
    }
  }, []);

  const toggleCurrency = useCallback(() => {
    setCurrency(currency === "NGN" ? "USD" : "NGN");
  }, [currency, setCurrency]);

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      isDetecting,
      isManual,
      setCurrency,
      toggleCurrency,
      format: (amount: number) => formatMoney(amount, currency),
    }),
    [currency, isDetecting, isManual, setCurrency, toggleCurrency],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const context = useContext(CurrencyContext);
  if (!context) {
    throw new Error("useCurrency must be used inside a CurrencyProvider");
  }
  return context;
}
