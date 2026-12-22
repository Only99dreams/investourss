import { supabase } from "@/integrations/supabase/client";
import type {
  FranchisePlanCode,
  FranchiseSubscription,
  KudiCurrency,
  KudiProduct,
  MarketplaceOrder,
  ProductType,
  PublicCommissionRates,
  ResellerProduct,
} from "@/lib/kudiplace";
import { FRANCHISE_PLANS, franchisePlan } from "@/lib/kudiplace";

// New KudiPlace tables/RPCs are added by migration 20261221000000 and are not
// yet in the generated Supabase types, so access them through one loose handle.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db: any = supabase;

export interface MarketplaceHistoryRow {
  id: string;
  user_id: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface StoreAnalytics {
  products_listed: number;
  products_sold: number;
  revenue: number;
  promotions_sold: number;
  promotion_earnings_ngn: number;
  promotion_earnings_usd: number;
}

export async function listMarketplaceProducts(filters?: {
  type?: ProductType | "all";
  search?: string;
}): Promise<KudiProduct[]> {
  let query = db
    .from("marketplace_products")
    .select("*")
    .eq("is_published", true)
    .order("created_at", { ascending: false });
  if (filters?.type && filters.type !== "all") query = query.eq("product_type", filters.type);
  const { data, error } = await query;
  if (error) throw error;
  let products = (data ?? []) as KudiProduct[];
  if (filters?.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    products = products.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q),
    );
  }
  return attachOwners(products);
}

async function attachOwners(products: KudiProduct[]): Promise<KudiProduct[]> {
  if (products.length === 0) return products;
  const ownerIds = Array.from(new Set(products.map((p) => p.owner_id)));
  const [{ data: profiles }, { data: stores }] = await Promise.all([
    db.from("profiles").select("id, full_name").in("id", ownerIds),
    db.from("user_stores").select("user_id, store_name").in("user_id", ownerIds),
  ]);
  const nameById = new Map<string, string>();
  for (const p of (profiles ?? []) as { id: string; full_name: string | null }[]) {
    if (p.id) nameById.set(p.id, p.full_name ?? "");
  }
  const storeById = new Map<string, string>();
  for (const s of (stores ?? []) as { user_id: string; store_name: string }[]) {
    storeById.set(s.user_id, s.store_name);
  }
  return products.map((p) => ({
    ...p,
    owner_name: nameById.get(p.owner_id) || "Investours Creator",
    store_name: storeById.get(p.owner_id) || null,
  }));
}

export async function getMarketplaceProduct(id: string): Promise<KudiProduct | null> {
  const { data, error } = await db
    .from("marketplace_products")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [withOwner] = await attachOwners([data as KudiProduct]);
  return withOwner ?? null;
}

export async function listStoreProducts(userId: string): Promise<KudiProduct[]> {
  const { data, error } = await db
    .from("marketplace_products")
    .select("*")
    .eq("owner_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as KudiProduct[];
}

export async function getResellerProduct(resellerId: string): Promise<ResellerProduct | null> {
  const { data, error } = await db
    .from("reseller_products")
    .select("*")
    .eq("id", resellerId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return (data as ResellerProduct) ?? null;
}

export async function listResellerProducts(resellerId: string): Promise<ResellerProduct[]> {
  const { data, error } = await db
    .from("reseller_products")
    .select("*")
    .eq("reseller_id", resellerId)
    .eq("is_active", true)
    .order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as ResellerProduct[];
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => r.product_id);
  const { data: products } = await db
    .from("marketplace_products")
    .select("*")
    .in("id", ids)
    .eq("is_published", true);
  const byId = new Map<string, KudiProduct>();
  for (const p of (products ?? []) as KudiProduct[]) byId.set(p.id, p);
  return rows
    .map((r) => ({ ...r, product: byId.get(r.product_id) ?? null }))
    .filter((r) => r.product);
}

export async function hasMarketplaceAccess(userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("kudiplace_has_access", { p_user_id: userId });
  if (error) throw error;
  return Boolean(data);
}

export async function hasActivePremium(userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("kudiplace_has_active_premium", { p_user_id: userId });
  if (error) throw error;
  return Boolean(data);
}

export async function getMyStore(): Promise<{ id: string; user_id: string; store_name: string }> {
  const { data, error } = await db.rpc("kudiplace_get_store");
  if (error) throw error;
  return data as { id: string; user_id: string; store_name: string };
}

export async function renameMyStore(storeName: string): Promise<{ store_name: string }> {
  const { data, error } = await db.rpc("kudiplace_rename_store", { p_store_name: storeName });
  if (error) throw error;
  return data as { store_name: string };
}

export const KUDI_COVER_BUCKET = "kudiplace-covers";
export const KUDI_PRODUCT_BUCKET = "kudiplace-products";
const KUDI_FILE_URL_TTL = 60 * 60 * 6;

const safeFileName = (name: string) =>
  name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "file";

export async function uploadKudiCover(userId: string, file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
    throw new Error("Choose a JPG, PNG or WebP cover image.");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("Cover images must be smaller than 8 MB.");
  }
  const path = `${userId}/${Date.now()}-${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(KUDI_COVER_BUCKET).upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(KUDI_COVER_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadKudiProductFile(
  userId: string,
  file: File,
): Promise<{ path: string; name: string; size: number }> {
  if (file.size > 200 * 1024 * 1024) {
    throw new Error("Product files must be smaller than 200 MB.");
  }
  const path = `${userId}/${Date.now()}-${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(KUDI_PRODUCT_BUCKET).upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || "application/octet-stream",
  });
  if (error) {
    const message = (error.message || "").toLowerCase();
    if (message.includes("maximum allowed size") || message.includes("too large")) {
      throw new Error(
        "The file is too large for storage. Raise the file size limit in Supabase Storage settings, or publish a smaller file.",
      );
    }
    throw error;
  }
  return { path, name: file.name, size: file.size };
}

export async function getKudiProductFileUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(KUDI_PRODUCT_BUCKET)
    .createSignedUrl(path, KUDI_FILE_URL_TTL);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error("Could not prepare the download link.");
  return data.signedUrl;
}

export async function hasPaidProductOrder(userId: string, productId: string): Promise<boolean> {
  const { data, error } = await db
    .from("marketplace_orders")
    .select("id")
    .eq("buyer_id", userId)
    .eq("product_id", productId)
    .eq("status", "paid")
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

export async function publishProduct(input: {
  title: string;
  description?: string;
  productType: ProductType;
  coverUrl?: string | null;
  priceNgn: number;
  priceUsd: number;
  sourceBookId?: string | null;
  productFilePath?: string | null;
  productFileName?: string | null;
}): Promise<KudiProduct> {
  const { data, error } = await db.rpc("kudiplace_publish_product", {
    p_title: input.title,
    p_description: input.description ?? null,
    p_product_type: input.productType,
    p_cover_url: input.coverUrl ?? null,
    p_price_ngn: input.priceNgn,
    p_price_usd: input.priceUsd,
    p_source_book_id: input.sourceBookId ?? null,
    p_product_file_path: input.productFilePath ?? null,
    p_product_file_name: input.productFileName ?? null,
  });
  if (error) throw error;
  return data as KudiProduct;
}

export async function updateFranchiseProduct(
  productId: string,
  priceNgn: number,
  priceUsd: number,
  commissionRate: number,
): Promise<KudiProduct> {
  const { data, error } = await db.rpc("kudiplace_update_franchise_product", {
    p_product_id: productId,
    p_price_ngn: priceNgn,
    p_price_usd: priceUsd,
    p_commission_rate: commissionRate,
  });
  if (error) throw error;
  return data as KudiProduct;
}

export async function updateOwnProductPrice(
  productId: string,
  priceNgn: number,
  priceUsd: number,
): Promise<KudiProduct> {
  const { data, error } = await db.rpc("kudiplace_update_own_product_price", {
    p_product_id: productId,
    p_price_ngn: priceNgn,
    p_price_usd: priceUsd,
  });
  if (error) throw error;
  return data as KudiProduct;
}

export async function updateMarkupPrice(
  resellerProductId: string,
  priceNgn: number,
  priceUsd: number,
): Promise<ResellerProduct> {
  const { data, error } = await db.rpc("kudiplace_update_markup_price", {
    p_reseller_product_id: resellerProductId,
    p_price_ngn: priceNgn,
    p_price_usd: priceUsd,
  });
  if (error) throw error;
  return data as ResellerProduct;
}

export async function updateOwnProductDetails(
  productId: string,
  input: {
    title: string;
    description?: string | null;
    productType?: ProductType;
    coverUrl?: string | null;
    productFilePath?: string | null;
    productFileName?: string | null;
  },
): Promise<KudiProduct> {
  const { data, error } = await db.rpc("kudiplace_update_own_product_details", {
    p_product_id: productId,
    p_title: input.title,
    p_description: input.description ?? null,
    p_product_type: input.productType ?? null,
    p_cover_url: input.coverUrl ?? null,
    p_product_file_path: input.productFilePath ?? null,
    p_product_file_name: input.productFileName ?? null,
  });
  if (error) throw error;
  return data as KudiProduct;
}

export async function adminSetProductVisibility(
  productId: string,
  isPublished: boolean,
): Promise<KudiProduct> {
  const { data, error } = await db.rpc("kudiplace_admin_set_product_visibility", {
    p_product_id: productId,
    p_is_published: isPublished,
  });
  if (error) throw error;
  return data as KudiProduct;
}

export async function adminDeleteProduct(product: KudiProduct): Promise<string[]> {
  const { error } = await db.rpc("kudiplace_admin_delete_product", {
    p_product_id: product.id,
  });
  if (error) throw error;

  const cleanupErrors: string[] = [];
  if (product.product_file_path) {
    const { error: fileError } = await supabase.storage
      .from(KUDI_PRODUCT_BUCKET)
      .remove([product.product_file_path]);
    if (fileError) cleanupErrors.push(fileError.message);
  }

  const coverPrefix = `/storage/v1/object/public/${KUDI_COVER_BUCKET}/`;
  if (product.cover_url) {
    try {
      const coverUrl = new URL(product.cover_url);
      if (coverUrl.pathname.includes(coverPrefix)) {
        const path = decodeURIComponent(coverUrl.pathname.split(coverPrefix)[1]);
        const { error: coverError } = await supabase.storage
          .from(KUDI_COVER_BUCKET)
          .remove([path]);
        if (coverError) cleanupErrors.push(coverError.message);
      }
    } catch (error) {
      cleanupErrors.push(
        error instanceof Error ? error.message : "Could not clean up the product cover.",
      );
    }
  }

  return cleanupErrors;
}

export async function deleteStoreProduct(product: KudiProduct): Promise<string[]> {
  const { error } = await db.rpc("kudiplace_delete_product", {
    p_product_id: product.id,
  });
  if (error) throw error;

  const cleanupErrors: string[] = [];
  if (product.product_file_path) {
    const { error: fileError } = await supabase.storage
      .from(KUDI_PRODUCT_BUCKET)
      .remove([product.product_file_path]);
    if (fileError) cleanupErrors.push(fileError.message);
  }

  const coverPrefix = `/storage/v1/object/public/${KUDI_COVER_BUCKET}/`;
  if (product.cover_url) {
    try {
      const coverUrl = new URL(product.cover_url);
      if (coverUrl.pathname.includes(coverPrefix)) {
        const path = decodeURIComponent(coverUrl.pathname.split(coverPrefix)[1]);
        const { error: coverError } = await supabase.storage
          .from(KUDI_COVER_BUCKET)
          .remove([path]);
        if (coverError) cleanupErrors.push(coverError.message);
      }
    } catch (error) {
      cleanupErrors.push(
        error instanceof Error ? error.message : "Could not clean up the product cover.",
      );
    }
  }

  return cleanupErrors;
}

export async function saveMarkup(
  productId: string,
  priceNgn: number,
  priceUsd: number,
): Promise<ResellerProduct> {
  const { data, error } = await db.rpc("kudiplace_save_markup", {
    p_product_id: productId,
    p_price_ngn: priceNgn,
    p_price_usd: priceUsd,
  });
  if (error) throw error;
  return data as ResellerProduct;
}

export async function removeMarkup(resellerProductId: string): Promise<void> {
  const { error } = await db.rpc("kudiplace_remove_markup", {
    p_reseller_product_id: resellerProductId,
  });
  if (error) throw error;
}

export async function getActiveFranchise(userId: string): Promise<FranchiseSubscription | null> {
  const { data, error } = await db
    .from("franchise_subscriptions")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .lte("starts_at", new Date().toISOString())
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as FranchiseSubscription) ?? null;
}

export async function validateFranchisePromo(
  code: string,
  planCode: FranchisePlanCode,
  userId: string,
): Promise<{
  valid: boolean;
  discount_percentage?: number;
  promo_code_id?: string;
  fixed_price_ngn?: number | null;
  message?: string;
}> {
  const { data, error } = await db.rpc("validate_franchise_promo_code", {
    p_code: code,
    p_plan_code: planCode,
    p_user_id: userId,
  });
  if (error) throw error;
  return data as {
    valid: boolean;
    discount_percentage?: number;
    promo_code_id?: string;
    fixed_price_ngn?: number | null;
    message?: string;
  };
}

export async function getPublicCommissionRates(): Promise<PublicCommissionRates> {
  const { data, error } = await db.rpc("get_public_commission_rates");
  if (error) throw error;
  if (!data || typeof data !== "object") {
    throw new Error("The current commission rates could not be loaded.");
  }
  const record = data as Record<string, unknown>;
  const readRate = (key: keyof PublicCommissionRates) => {
    const value = Number(record[key]);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`The configured ${key} rate is invalid.`);
    }
    return value;
  };
  return {
    generalWithdrawalFee: readRate("generalWithdrawalFee"),
    premiumWithdrawalFee: readRate("premiumWithdrawalFee"),
    marketplaceCommission: readRate("marketplaceCommission"),
    affiliateCommission: readRate("affiliateCommission"),
    franchiseDefaultMargin: readRate("franchiseDefaultMargin"),
    franchiseAffiliateCommission: readRate("franchiseAffiliateCommission"),
    franchiseSubAffiliateCommission: readRate("franchiseSubAffiliateCommission"),
    directCommission: readRate("directCommission"),
    recurringCommission: readRate("recurringCommission"),
    b2bRecurringCommission: readRate("b2bRecurringCommission"),
    indirectBonus: readRate("indirectBonus"),
  };
}

export async function createFranchiseOrder(input: {
  planCode: FranchisePlanCode;
  promoCode?: string | null;
  currency: KudiCurrency;
  referralCode?: string | null;
}): Promise<Record<string, unknown>> {
  const { data, error } = await db.rpc("create_franchise_order", {
    p_plan_code: input.planCode,
    p_promo_code: input.promoCode ?? null,
    p_currency: input.currency,
    p_referral_code: input.referralCode ?? null,
  });
  if (error) throw error;
  return data as Record<string, unknown>;
}

export async function createMarketplaceOrder(input: {
  productId: string;
  resellerProductId?: string | null;
  promoterCode?: string | null;
  currency: KudiCurrency;
}): Promise<Record<string, unknown>> {
  const { data, error } = await db.rpc("create_marketplace_order", {
    p_product_id: input.productId,
    p_reseller_product_id: input.resellerProductId ?? null,
    p_promoter_code: input.promoterCode ?? null,
    p_currency: input.currency,
  });
  if (error) throw error;
  return data as Record<string, unknown>;
}

export async function getStoreAnalytics(userId?: string): Promise<StoreAnalytics> {
  const { data, error } = await db.rpc("kudiplace_store_analytics", {
    p_user_id: userId ?? null,
  });
  if (error) throw error;
  return data as StoreAnalytics;
}

export async function listMyOrders(userId: string): Promise<MarketplaceOrder[]> {
  const { data, error } = await db
    .from("marketplace_orders")
    .select("*")
    .or(
      `buyer_id.eq.${userId},owner_id.eq.${userId},promoter_id.eq.${userId},reseller_id.eq.${userId}`,
    )
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as MarketplaceOrder[];
}

export async function listFranchiseSubscriptions(userId: string): Promise<FranchiseSubscription[]> {
  const { data, error } = await db
    .from("franchise_subscriptions")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as FranchiseSubscription[];
}

// ── Admin helpers ────────────────────────────────────────────────────────
export async function listAllProducts(): Promise<KudiProduct[]> {
  const { data, error } = await db
    .from("marketplace_products")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return attachOwners((data ?? []) as KudiProduct[]);
}

export async function listAllOrders(): Promise<MarketplaceOrder[]> {
  const { data, error } = await db
    .from("marketplace_orders")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return (data ?? []) as MarketplaceOrder[];
}

export async function listAllFranchises(): Promise<FranchiseSubscription[]> {
  const { data, error } = await db
    .from("franchise_subscriptions")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return (data ?? []) as FranchiseSubscription[];
}

export async function listMarketplaceHistory(limit = 300): Promise<MarketplaceHistoryRow[]> {
  const { data, error } = await db
    .from("marketplace_history")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as MarketplaceHistoryRow[];
}

export async function payFranchiseAdAllowances(): Promise<{
  success: boolean;
  paid_count: number;
  total: number;
}> {
  const { data, error } = await db.rpc("pay_franchise_ad_allowances");
  if (error) throw error;
  return data as { success: boolean; paid_count: number; total: number };
}

export async function listUsersByIds(ids: string[]): Promise<Map<string, { full_name: string | null; email: string | null }>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const map = new Map<string, { full_name: string | null; email: string | null }>();
  if (unique.length === 0) return map;
  const { data } = await db.from("profiles").select("id, full_name, email").in("id", unique);
  for (const row of (data ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
    map.set(row.id, { full_name: row.full_name, email: row.email });
  }
  return map;
}

export const franchisePlans = FRANCHISE_PLANS;
export function planName(code: string | null | undefined) {
  return franchisePlan(code)?.name ?? code ?? "Franchise";
}
