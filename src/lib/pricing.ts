/**
 * Shared pricing for the international storefront.
 *
 * NGN keeps the existing naira prices and the 7.5% VAT that is added at
 * checkout. USD uses the international price list and is charged exactly as
 * listed; any payment-gateway fee is added by Paystack. Both storefronts show
 * the same processing-fee note so members are never surprised at checkout.
 */

export type Currency = "NGN" | "USD";

export const PROCESSING_FEE_NOTE =
  "Payment processing fee will be added at the checkout";

/** The existing Nigerian VAT rate, applied to NGN checkout totals only. */
export const VAT_RATE = 0.075;

export type SubscriptionPlanKey =
  | "monthly"
  | "quarterly"
  | "biennial"
  | "annual"
  | "b2b_quarterly";

export interface PlanPricing {
  name: string;
  period: string;
  ngn: number;
  usd: number;
  /** Absolute amount saved versus paying monthly, per currency. */
  savings: { ngn: number | null; usd: number | null };
}

export const PLAN_PRICING: Record<SubscriptionPlanKey, PlanPricing> = {
  monthly: {
    name: "1-Month Plan",
    period: "month",
    ngn: 38250,
    usd: 29.99,
    savings: { ngn: null, usd: null },
  },
  quarterly: {
    name: "3-Month Plan",
    period: "3 months",
    ngn: 102000,
    usd: 79.99,
    savings: { ngn: 12750, usd: 9.98 },
  },
  biennial: {
    name: "6-Month Plan",
    period: "6 months",
    ngn: 191250,
    usd: 149.99,
    savings: { ngn: 38250, usd: 29.95 },
  },
  annual: {
    name: "12-Month Plan",
    period: "12 months",
    ngn: 382500,
    usd: 299.99,
    savings: { ngn: 76500, usd: 59.89 },
  },
  b2b_quarterly: {
    name: "B2B Plan",
    period: "12 months",
    ngn: 1440000,
    usd: 1099,
    savings: { ngn: null, usd: null },
  },
};

export const SUBSCRIPTION_PLAN_KEYS = Object.keys(
  PLAN_PRICING,
) as SubscriptionPlanKey[];

/** USD prices for the three platform credit packs, keyed by pack tier. */
export const CREDIT_PACK_USD_PRICES = {
  starter: 2.99,
  standard: 9.99,
  annual: 39.99,
} as const;

export type CreditPackTier = keyof typeof CREDIT_PACK_USD_PRICES;

/** Resolve which tier a database pack name represents. */
export function creditPackTier(name: string | null | undefined): CreditPackTier | null {
  const lower = String(name ?? "").toLowerCase();
  if (lower.includes("starter")) return "starter";
  if (lower.includes("standard")) return "standard";
  if (lower.includes("annual")) return "annual";
  return null;
}

/**
 * USD price for a credit pack. Prefers the database value and falls back to the
 * published price list when the row has not been backfilled yet.
 */
export function creditPackUsdPrice(
  name: string | null | undefined,
  priceUsd?: number | null,
): number {
  const stored = Number(priceUsd);
  if (Number.isFinite(stored) && stored > 0) return stored;
  const tier = creditPackTier(name);
  return tier ? CREDIT_PACK_USD_PRICES[tier] : 0;
}

/** Price of a credit pack in the selected currency. */
export function creditPackPrice(
  pack: { name: string; price: number; price_usd?: number | null },
  currency: Currency,
): number {
  return currency === "USD"
    ? creditPackUsdPrice(pack.name, pack.price_usd)
    : Number(pack.price ?? 0);
}

/** Round a money amount to the precision Paystack expects for the currency. */
export function roundMoney(amount: number, currency: Currency): number {
  if (currency === "USD") return Math.round(amount * 100) / 100;
  return Math.round(amount);
}

/** VAT is only charged on NGN. USD is charged exactly as listed. */
export function vatFor(amount: number, currency: Currency): number {
  if (currency !== "NGN") return 0;
  return roundMoney(amount * VAT_RATE, currency);
}

/** Final checkout total before Paystack's own processing fee. */
export function checkoutTotal(amount: number, currency: Currency): number {
  return roundMoney(amount + vatFor(amount, currency), currency);
}

/** Paystack expects the smallest unit (kobo for NGN, cents for USD). */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

/** Format a money amount using the correct symbol and precision. */
export function formatMoney(amount: number, currency: Currency): string {
  const value = Number.isFinite(amount) ? amount : 0;
  if (currency === "USD") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }
  return `₦${Math.round(value).toLocaleString("en-NG")}`;
}

/** Format a saved savings figure for the selected currency. */
export function formatSavings(
  plan: PlanPricing,
  currency: Currency,
): string | null {
  const value = plan.savings[currency === "USD" ? "usd" : "ngn"];
  if (value == null) return null;
  return `Save ${formatMoney(value, currency)}`;
}

/** Normalise an arbitrary currency label to the two we support. */
export function normaliseCurrency(value: unknown): Currency {
  return String(value ?? "").toUpperCase() === "USD" ? "USD" : "NGN";
}
