/**
 * Shared types, pricing and share helpers for KudiPlace
 * (by Investours) — Digital Products Marketplace & Franchising.
 */

export type KudiCurrency = "NGN" | "USD";
export type ProductType = "ebook" | "audiobook";
export type SaleType = "direct" | "affiliate" | "franchisee" | "reseller";
export type FranchisePlanCode = "ebooks" | "audiobooks" | "complete";

export const PLATFORM_RATE = 0.2;
export const AFFILIATE_RATE = 0.2;
export const FRANCHISE_COMMISSION_RATE = 0.3;
export const VAT_RATE = 0.075;
export const FRANCHISE_DIRECT_REFERRAL_RATE = 0.1;
export const FRANCHISE_SUB_AFFILIATE_RATE = 0.05;
export const AD_ALLOWANCE_RATE = 0.4;

export interface PublicCommissionRates {
  generalWithdrawalFee: number;
  premiumWithdrawalFee: number;
  marketplaceCommission: number;
  affiliateCommission: number;
  franchiseDefaultMargin: number;
  franchiseAffiliateCommission: number;
  franchiseSubAffiliateCommission: number;
  directCommission: number;
  recurringCommission: number;
  b2bRecurringCommission: number;
  indirectBonus: number;
}

export const DEFAULT_PUBLIC_COMMISSION_RATES: PublicCommissionRates = {
  generalWithdrawalFee: 0.15,
  premiumWithdrawalFee: 0.1,
  marketplaceCommission: PLATFORM_RATE,
  affiliateCommission: AFFILIATE_RATE,
  franchiseDefaultMargin: FRANCHISE_COMMISSION_RATE,
  franchiseAffiliateCommission: FRANCHISE_DIRECT_REFERRAL_RATE,
  franchiseSubAffiliateCommission: FRANCHISE_SUB_AFFILIATE_RATE,
  directCommission: 0.3,
  recurringCommission: 0.1,
  b2bRecurringCommission: 0.3,
  indirectBonus: 0.1,
};

export interface FranchisePlan {
  code: FranchisePlanCode;
  name: string;
  ngn: number;
  usd: number;
  adAllowanceNgn: number;
  adAllowanceUsd: number;
  includes: string;
  productTypes: ProductType[];
}

export const FRANCHISE_PLANS: FranchisePlan[] = [
  {
    code: "ebooks",
    name: "Ebooks Franchise",
    ngn: 195000,
    usd: 99,
    adAllowanceNgn: 6500,
    adAllowanceUsd: 3.3,
    includes: "Ebooks catalogue only.",
    productTypes: ["ebook"],
  },
  {
    code: "audiobooks",
    name: "Audiobooks Franchise",
    ngn: 585000,
    usd: 299,
    adAllowanceNgn: 19500,
    adAllowanceUsd: 9.97,
    includes: "Audiobooks catalogue only.",
    productTypes: ["audiobook"],
  },
  {
    code: "complete",
    name: "Complete Franchise",
    ngn: 1755000,
    usd: 899,
    adAllowanceNgn: 58500,
    adAllowanceUsd: 29.97,
    includes: "Full catalogue: ebooks and audiobooks.",
    productTypes: ["ebook", "audiobook"],
  },
];

export function franchisePlan(code: string | null | undefined): FranchisePlan | null {
  return FRANCHISE_PLANS.find((plan) => plan.code === code) ?? null;
}

export function franchisePrice(plan: FranchisePlan, currency: KudiCurrency): number {
  return currency === "USD" ? plan.usd : plan.ngn;
}

export function franchiseAdAllowance(plan: FranchisePlan, currency: KudiCurrency): number {
  return currency === "USD" ? plan.adAllowanceUsd : plan.adAllowanceNgn;
}

export interface KudiProduct {
  id: string;
  owner_id: string;
  source_book_id?: string | null;
  title: string;
  description: string | null;
  product_type: ProductType;
  cover_url: string | null;
  product_file_path?: string | null;
  product_file_name?: string | null;
  product_file_size?: number | null;
  base_price_ngn: number;
  base_price_usd: number;
  franchise_commission_rate?: number;
  is_published: boolean;
  created_at: string;
  updated_at?: string;
  owner_name?: string | null;
  store_name?: string | null;
}

export interface ResellerProduct {
  id: string;
  reseller_id: string;
  product_id: string;
  price_ngn: number;
  price_usd: number;
  is_active: boolean;
  created_at: string;
  product?: KudiProduct | null;
}

export interface FranchiseSubscription {
  id: string;
  user_id: string;
  plan_code: FranchisePlanCode;
  plan_name: string;
  currency: KudiCurrency;
  amount: number;
  discount_amount: number;
  vat_amount: number;
  payable_amount: number;
  status: "pending" | "active" | "expired" | "cancelled";
  starts_at: string | null;
  expires_at: string | null;
  monthly_ad_allowance: number;
  ad_allowance_paid_through: string | null;
  ad_allowance_cycles_paid?: number;
  referral_commission: number;
  reference: string | null;
  created_at: string;
}

export interface MarketplaceOrder {
  id: string;
  reference: string;
  buyer_id: string;
  product_id: string;
  reseller_product_id: string | null;
  sale_type: SaleType;
  promoter_id: string | null;
  promoter_code: string | null;
  owner_id: string | null;
  reseller_id: string | null;
  currency: KudiCurrency;
  base_price: number;
  sale_price: number;
  platform_fee: number;
  promoter_commission: number;
  seller_commission: number;
  vat_amount: number;
  final_price: number;
  status: "pending" | "paid" | "failed";
  created_at: string;
  paid_at: string | null;
}

export interface PriceBreakdown {
  base: number;
  platform: number;
  promoter: number;
  vat: number;
  final: number;
  promoterRate: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Product page breakdown uses the configured platform, promoter, and
 * franchise rates, plus 7.5% VAT on NGN totals.
 */
export function productBreakdown(
  basePrice: number,
  currency: KudiCurrency,
  saleType: "direct" | "affiliate" | "franchisee" = "affiliate",
  rates?: Pick<PublicCommissionRates, "marketplaceCommission" | "affiliateCommission" | "franchiseDefaultMargin">,
  franchiseRate?: number,
): PriceBreakdown {
  const base = Math.max(0, basePrice);
  const marketplaceRate = rates?.marketplaceCommission ?? PLATFORM_RATE;
  const platform = round2(base * marketplaceRate);
  const promoterRate =
    saleType === "franchisee"
      ? franchiseRate ?? rates?.franchiseDefaultMargin ?? FRANCHISE_COMMISSION_RATE
      : saleType === "affiliate"
        ? rates?.affiliateCommission ?? AFFILIATE_RATE
        : 0;
  const promoter = round2(base * promoterRate);
  const platformTotal = saleType === "direct" ? round2(base * Math.min(marketplaceRate * 2, 1)) : platform;
  const subtotal = base + platformTotal + promoter;
  const vat = currency === "NGN" ? round2(subtotal * VAT_RATE) : 0;
  return {
    base,
    platform: platformTotal,
    promoter,
    vat,
    final: round2(subtotal + vat),
    promoterRate,
  };
}

/** Reseller markup breakdown: markup replaces the affiliate commission. */
export function resellerBreakdown(
  basePrice: number,
  resellerPrice: number,
  currency: KudiCurrency,
  marketplaceRate = PLATFORM_RATE,
): PriceBreakdown & { markupProfit: number } {
  const base = Math.max(0, basePrice);
  const sale = Math.max(base, resellerPrice);
  const platform = round2(sale * marketplaceRate);
  const subtotal = sale + platform;
  const vat = currency === "NGN" ? round2(subtotal * VAT_RATE) : 0;
  return {
    base,
    platform,
    promoter: 0,
    vat,
    final: round2(subtotal + vat),
    promoterRate: 0,
    markupProfit: round2(sale - base),
  };
}

export function kudiPrice(product: { base_price_ngn: number; base_price_usd: number }, currency: KudiCurrency) {
  return currency === "USD" ? Number(product.base_price_usd) : Number(product.base_price_ngn);
}

export function resellerPrice(product: Pick<ResellerProduct, "price_ngn" | "price_usd">, currency: KudiCurrency) {
  return currency === "USD" ? Number(product.price_usd) : Number(product.price_ngn);
}

export function productTypeLabel(type: string) {
  return type === "audiobook" ? "Audiobook" : "Ebook";
}

export function formatKudiMoney(amount: number, currency: KudiCurrency): string {
  if (currency === "USD") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(amount) ? amount : 0);
  }
  return `₦${Math.round(Number.isFinite(amount) ? amount : 0).toLocaleString("en-NG")}`;
}

export function productShareUrl(productId: string, referralCode?: string | null): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://investours.app";
  const ref = referralCode ? `?ref=${encodeURIComponent(referralCode)}` : "";
  return `${origin}/kudiplace/product/${encodeURIComponent(productId)}${ref}`;
}

export function storeShareUrl(userId: string, referralCode?: string | null): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://investours.app";
  const ref = referralCode ? `?ref=${encodeURIComponent(referralCode)}` : "";
  return `${origin}/kudiplace/store/${encodeURIComponent(userId)}${ref}`;
}

export function productShareText(product: { title: string; description?: string | null }, url: string) {
  const desc = product.description ? ` — ${product.description.slice(0, 120)}` : "";
  return `${product.title}${desc}\nAvailable on KudiPlace by Investours:\n${url}`;
}
