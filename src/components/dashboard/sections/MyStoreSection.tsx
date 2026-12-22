import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BadgeCheck,
  Crown,
  FileUp,
  ImagePlus,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  Store,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/contexts/CurrencyContext";
import { useToast } from "@/hooks/use-toast";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { ProductCard } from "@/components/kudiplace/ProductCard";
import { ShareButtons } from "@/components/kudiplace/ShareButtons";
import {
  formatKudiMoney,
  franchiseAdAllowance,
  franchisePlan,
  productTypeLabel,
  storeShareUrl,
  type FranchiseSubscription,
  type KudiProduct,
  type ProductType,
  type ResellerProduct,
} from "@/lib/kudiplace";
import {
  getActiveFranchise,
  getMyStore,
  getStoreAnalytics,
  deleteStoreProduct,
  hasActivePremium,
  hasMarketplaceAccess,
  listMarketplaceProducts,
  listResellerProducts,
  listStoreProducts,
  publishProduct,
  renameMyStore,
  uploadKudiCover,
  uploadKudiProductFile,
  updateFranchiseProduct,
  updateMarkupPrice,
  updateOwnProductDetails,
  updateOwnProductPrice,
  type StoreAnalytics,
} from "@/lib/kudiplaceApi";

export function MyStoreSection() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, profile, isAdmin } = useAuth();
  const { currency } = useCurrency();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const { toast } = useToast();
  const type = currency === "USD" ? "USD" : "NGN";

  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [hasPremium, setHasPremium] = useState(false);
  const [storeName, setStoreName] = useState("My Store");
  const [nameDraft, setNameDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [markups, setMarkups] = useState<ResellerProduct[]>([]);
  const [franchise, setFranchise] = useState<FranchiseSubscription | null>(null);
  const [franchiseProducts, setFranchiseProducts] = useState<KudiProduct[]>([]);
  const [analytics, setAnalytics] = useState<StoreAnalytics | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [editingProduct, setEditingProduct] = useState<KudiProduct | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [deletingProduct, setDeletingProduct] = useState<KudiProduct | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editTitleDraft, setEditTitleDraft] = useState("");
  const [editDescriptionDraft, setEditDescriptionDraft] = useState("");
  const [editTypeDraft, setEditTypeDraft] = useState<ProductType>("ebook");
  const [editCoverFile, setEditCoverFile] = useState<File | null>(null);
  const [editCoverPreview, setEditCoverPreview] = useState("");
  const [editProductFile, setEditProductFile] = useState<File | null>(null);
  const [priceNgnDraft, setPriceNgnDraft] = useState("");
  const [priceUsdDraft, setPriceUsdDraft] = useState("");
  const [commissionDraft, setCommissionDraft] = useState("30");
  const [editingMarkup, setEditingMarkup] = useState<ResellerProduct | null>(null);
  const [markupNgnDraft, setMarkupNgnDraft] = useState("");
  const [markupUsdDraft, setMarkupUsdDraft] = useState("");
  const [savingMarkup, setSavingMarkup] = useState(false);
  const [form, setForm] = useState({
    title: "",
    description: "",
    productType: "ebook" as ProductType,
    priceNgn: "",
    priceUsd: "",
  });
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string>("");
  const [productFile, setProductFile] = useState<File | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editCoverInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchParams.get("publish") !== "1") return;
    const title = searchParams.get("title");
    if (title) setForm((current) => ({ ...current, title }));
    setPublishOpen(true);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("publish");
    nextParams.delete("title");
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const access = await hasMarketplaceAccess(user.id);
      setHasAccess(access);
      if (!access) return;

      const [premium, store, mine, marks, franchiseRow, stats] = await Promise.all([
        hasActivePremium(user.id),
        getMyStore(),
        listStoreProducts(user.id),
        listResellerProducts(user.id),
        getActiveFranchise(user.id),
        getStoreAnalytics(user.id),
      ]);
      setHasPremium(premium);
      setStoreName(store.store_name);
      setNameDraft(store.store_name);
      setProducts(mine);
      setMarkups(marks);
      setFranchise(franchiseRow);
      setAnalytics(stats);

      if (franchiseRow || isAdmin) {
        const plan = franchiseRow ? franchisePlan(franchiseRow.plan_code) : null;
        const market = await listMarketplaceProducts();
        setFranchiseProducts(
          market.filter(
            (p) =>
              p.owner_id !== user.id &&
              (isAdmin || !plan || plan.productTypes.includes(p.product_type)),
          ),
        );
      } else {
        setFranchiseProducts([]);
      }
    } catch (error) {
      toast({
        title: "Could not load your store",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [user, toast, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRename = async () => {
    setRenaming(true);
    try {
      const store = await renameMyStore(nameDraft.trim());
      setStoreName(store.store_name);
      toast({ title: "Store renamed", description: `Your store is now ${store.store_name}.` });
    } catch (error) {
      toast({
        title: "Could not rename store",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setRenaming(false);
    }
  };

  const resetPublishForm = () => {
    setForm({ title: "", description: "", productType: "ebook", priceNgn: "", priceUsd: "" });
    setCoverFile(null);
    setCoverPreview("");
    setProductFile(null);
    if (coverInputRef.current) coverInputRef.current.value = "";
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleCoverChange = (file: File | null) => {
    setCoverFile(file);
    setCoverPreview(file ? URL.createObjectURL(file) : "");
  };

  const handlePublish = async () => {
    if (!user) return;
    const priceNgn = Number(form.priceNgn);
    const priceUsd = Number(form.priceUsd);
    if (
      !form.priceNgn.trim() ||
      !Number.isFinite(priceNgn) ||
      priceNgn <= 0 ||
      !form.priceUsd.trim() ||
      !Number.isFinite(priceUsd) ||
      priceUsd <= 0
    ) {
      toast({
        title: "Both prices are required",
        description: "Enter a price greater than zero in both Naira and Dollars.",
        variant: "destructive",
      });
      return;
    }
    if (!productFile) {
      toast({
        title: "Product file required",
        description: "Upload the ebook or audiobook file buyers will receive.",
        variant: "destructive",
      });
      return;
    }
    if (!coverFile) {
      toast({
        title: "Cover image required",
        description: "Upload a cover image so the product shows a thumbnail on the marketplace.",
        variant: "destructive",
      });
      return;
    }
    setPublishing(true);
    try {
      const coverUrl = coverFile ? await uploadKudiCover(user.id, coverFile) : null;
      const uploaded = await uploadKudiProductFile(user.id, productFile);
      await publishProduct({
        title: form.title.trim(),
        description: form.description.trim(),
        productType: form.productType,
        coverUrl,
        priceNgn,
        priceUsd,
        productFilePath: uploaded.path,
        productFileName: uploaded.name,
      });
      toast({
        title: "Product published",
        description: "It now appears in your personal store and the general marketplace.",
      });
      setPublishOpen(false);
      resetPublishForm();
      await load();
    } catch (error) {
      toast({
        title: "Could not publish product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPublishing(false);
    }
  };

  const canEditPriceAndCommission = () =>
    isAdmin ||
    Boolean(
      franchise?.expires_at &&
        new Date(franchise.expires_at).getTime() > nowTick &&
        (!franchise.starts_at || new Date(franchise.starts_at).getTime() <= nowTick),
    );

  const resetEditDrafts = () => {
    setEditTitleDraft("");
    setEditDescriptionDraft("");
    setEditTypeDraft("ebook");
    setEditCoverFile(null);
    setEditCoverPreview("");
    setEditProductFile(null);
    if (editCoverInputRef.current) editCoverInputRef.current.value = "";
    if (editFileInputRef.current) editFileInputRef.current.value = "";
  };

  const openProductEditor = (product: KudiProduct) => {
    setEditingProduct(product);
    setEditTitleDraft(product.title);
    setEditDescriptionDraft(product.description ?? "");
    setEditTypeDraft(product.product_type);
    setEditCoverFile(null);
    setEditCoverPreview("");
    setEditProductFile(null);
    if (editCoverInputRef.current) editCoverInputRef.current.value = "";
    if (editFileInputRef.current) editFileInputRef.current.value = "";
    setPriceNgnDraft(String(product.base_price_ngn));
    setPriceUsdDraft(String(product.base_price_usd));
    setCommissionDraft(String(Math.round((product.franchise_commission_rate ?? 0.3) * 100)));
  };

  const handleUpdateProduct = async () => {
    if (!editingProduct || !user) return;
    if (!editTitleDraft.trim()) {
      toast({ title: "Title required", description: "Enter a title for your product.", variant: "destructive" });
      return;
    }

    const commissionEditable = canEditPriceAndCommission();
    const priceNgn = Number(priceNgnDraft);
    const priceUsd = Number(priceUsdDraft);
    const commissionRate = Number(commissionDraft) / 100;
    if (
      !priceNgnDraft.trim() ||
      !Number.isFinite(priceNgn) ||
      priceNgn <= 0 ||
      !priceUsdDraft.trim() ||
      !Number.isFinite(priceUsd) ||
      priceUsd <= 0
    ) {
      toast({
        title: "Both prices are required",
        description: "Enter a price greater than zero in both Naira and Dollars.",
        variant: "destructive",
      });
      return;
    }
    if (commissionEditable && (
      !Number.isFinite(commissionRate) ||
      commissionRate < 0 ||
      commissionRate > 1
    )) {
      toast({
        title: "Check the commission",
        description: "Commission must be 0–100%.",
        variant: "destructive",
      });
      return;
    }

    setSavingProduct(true);
    try {
      let coverUrl: string | undefined = editingProduct.cover_url;
      if (editCoverFile) coverUrl = await uploadKudiCover(user.id, editCoverFile);
      let productFilePath: string | undefined = editingProduct.product_file_path;
      let productFileName: string | undefined = editingProduct.product_file_name;
      if (editProductFile) {
        const uploaded = await uploadKudiProductFile(user.id, editProductFile);
        productFilePath = uploaded.path;
        productFileName = uploaded.name;
      }

      let updated = await updateOwnProductDetails(editingProduct.id, {
        title: editTitleDraft.trim(),
        description: editDescriptionDraft.trim(),
        productType: editTypeDraft,
        coverUrl,
        productFilePath,
        productFileName,
      });

      if (commissionEditable) {
        updated = await updateFranchiseProduct(
          editingProduct.id,
          priceNgn,
          priceUsd,
          commissionRate,
        );
      } else {
        updated = await updateOwnProductPrice(editingProduct.id, priceNgn, priceUsd);
      }

      setProducts((current) => current.map((product) => product.id === updated.id ? updated : product));
      setEditingProduct(null);
      resetEditDrafts();
      toast({
        title: "Product updated",
        description: commissionEditable
          ? "Your product details, price and franchise commission are saved."
          : "Your product details and price are saved.",
      });
    } catch (error) {
      toast({
        title: "Could not update product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingProduct(false);
    }
  };

  const openMarkupEditor = (markup: ResellerProduct) => {
    setEditingMarkup(markup);
    setMarkupNgnDraft(String(markup.price_ngn));
    setMarkupUsdDraft(String(markup.price_usd));
  };

  const handleUpdateMarkup = async () => {
    if (!editingMarkup || !editingMarkup.product) return;
    const baseNgn = Number(editingMarkup.product.base_price_ngn);
    const baseUsd = Number(editingMarkup.product.base_price_usd);
    const ownNgn = Number(markupNgnDraft);
    const ownUsd = Number(markupUsdDraft);
    if (
      !markupNgnDraft.trim() ||
      !Number.isFinite(ownNgn) ||
      ownNgn <= baseNgn ||
      !markupUsdDraft.trim() ||
      !Number.isFinite(ownUsd) ||
      ownUsd <= baseUsd
    ) {
      toast({
        title: "Check your markup prices",
        description: "Your price must be higher than the publisher price in both Naira and Dollars.",
        variant: "destructive",
      });
      return;
    }
    setSavingMarkup(true);
    try {
      const updated = await updateMarkupPrice(editingMarkup.id, ownNgn, ownUsd);
      setMarkups((current) =>
        current.map((m) =>
          m.id === updated.id ? { ...m, ...updated, product: m.product } : m,
        ),
      );
      setEditingMarkup(null);
      toast({ title: "Markup price updated", description: "Your selling price is saved." });
    } catch (error) {
      toast({
        title: "Could not update markup price",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingMarkup(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!deletingProduct) return;
    setDeleting(true);
    try {
      const cleanupErrors = await deleteStoreProduct(deletingProduct);
      setProducts((current) => current.filter((product) => product.id !== deletingProduct.id));
      setDeletingProduct(null);
      await load();
      toast({
        title: cleanupErrors.length ? "Product deleted with cleanup issue" : "Product deleted",
        description: cleanupErrors.length
          ? `The listing was deleted, but an uploaded file could not be removed: ${cleanupErrors.join("; ")}`
          : `${deletingProduct.title} was removed from your store.`,
        variant: cleanupErrors.length ? "destructive" : "default",
      });
    } catch (error) {
      toast({
        title: "Could not delete product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <div className="p-6">
        <Card className="mx-auto max-w-xl text-center">
          <CardHeader>
            <Store className="mx-auto mb-2 h-10 w-10 text-primary" />
            <CardTitle>My Store is for paid users</CardTitle>
            <CardDescription>
              Free users who have never paid do not have backend access to My Store or
              the Marketplace. Choose any paid plan to open both storefronts.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap justify-center gap-3">
            <Button asChild>
              <Link to="/subscribe">View Plans</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/pricing">Pricing</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const plan = franchise ? franchisePlan(franchise.plan_code) : null;
  const franchiseActive = Boolean(
    franchise?.expires_at &&
      new Date(franchise.expires_at).getTime() > nowTick &&
      (!franchise.starts_at || new Date(franchise.starts_at).getTime() <= nowTick),
  );

  return (
    <div className="space-y-6 p-4 md:p-6">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Store className="h-5 w-5 text-primary" /> {storeName}
            </CardTitle>
            <CardDescription>
              Your personal store. Every product you publish here also appears in the general Marketplace.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/kudiplace/store/${user?.id}`}>View Public Store</Link>
            </Button>
            <Button size="sm" onClick={() => setPublishOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> Publish Product
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              className="max-w-xs"
              disabled={!hasPremium}
              placeholder="Store name"
            />
            <Button onClick={handleRename} disabled={!hasPremium || renaming || nameDraft.trim() === storeName}>
              {renaming ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Pencil className="mr-1.5 h-4 w-4" />}
              Rename Store
            </Button>
          </div>
          {!hasPremium ? (
            <p className="text-xs text-muted-foreground">
              An active premium plan is required to rename your store or mark up products.
              You still keep access to both storefronts and can share products to earn commission.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Share your store (referral ID added)
            </span>
            <ShareButtons
              url={storeShareUrl(user?.id ?? "", profile?.referral_code)}
              text={`Visit ${storeName} on KudiPlace by Investours`}
              compact
            />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Products listed</p>
            <p className="mt-1 text-2xl font-bold">{analytics?.products_listed ?? products.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Products sold</p>
            <p className="mt-1 text-2xl font-bold">{analytics?.products_sold ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Sales revenue</p>
            <p className="mt-1 text-2xl font-bold">
              {formatKudiMoney(analytics?.revenue ?? 0, type === "USD" ? "USD" : "NGN")}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Promotion earnings</p>
            <p className="mt-1 text-lg font-bold">
              {formatKudiMoney(analytics?.promotion_earnings_ngn ?? 0, "NGN")}
            </p>
            {(analytics?.promotion_earnings_usd ?? 0) > 0 ? (
              <p className="text-sm text-muted-foreground">
                {formatKudiMoney(analytics?.promotion_earnings_usd ?? 0, "USD")}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {franchise || isAdmin ? (
        <Card className="border-primary/30 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Crown className="h-5 w-5 text-primary" /> Franchise Store —{" "}
              {franchise?.plan_name ?? "Admin access"}
              <Badge variant="secondary">
                {franchise
                  ? `${Math.round(rates.franchiseDefaultMargin * 100)}% default margin`
                  : "Full catalogue access"}
              </Badge>
            </CardTitle>
            <CardDescription>
              {franchise
                ? `Active until ${
                    franchise.expires_at
                      ? new Date(franchise.expires_at).toLocaleDateString()
                      : "—"
                  }. Your store automatically carries matching marketplace products.`
                : "Admin access includes all franchise catalogue types and education benefits. It does not create a franchise subscription or ad allowance."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {franchise ? (
              <>
                {(() => {
              const startedAt = new Date(franchise.starts_at ?? franchise.created_at);
              const now = nowTick;
              const totalCycles = 12;
              const ms30 = 30 * 24 * 60 * 60 * 1000;
              const elapsedDays = Math.max(0, (now - startedAt.getTime()) / (24 * 60 * 60 * 1000));
              const completedCycles = Math.min(
                totalCycles,
                franchise.ad_allowance_cycles_paid ?? Math.floor(elapsedDays / 30),
              );
              const cycleNumber = Math.min(totalCycles, Math.floor(elapsedDays / 30) + 1);
              const nextCycleEnd = startedAt.getTime() + cycleNumber * ms30;
              const daysLeft = completedCycles >= totalCycles
                ? 0
                : Math.max(0, Math.ceil((nextCycleEnd - now) / (24 * 60 * 60 * 1000)));
              const cycleProgress = completedCycles >= totalCycles
                ? 30
                : Math.min(30, Math.max(0, 30 - daysLeft));
              return (
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-primary/20 bg-background/70 p-3">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ad Allowance Cycles</p>
                    <p className="mt-1 text-2xl font-bold text-primary">{completedCycles}<span className="text-sm font-semibold text-muted-foreground"> / {totalCycles}</span></p>
                    <p className="mt-1 text-xs text-muted-foreground">Allowance cycles paid</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-primary/10">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(completedCycles / totalCycles) * 100}%` }} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-primary/20 bg-background/70 p-3">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">30-Day Cycle Timer</p>
                    <p className="mt-1 text-2xl font-bold text-primary">{daysLeft}<span className="text-sm font-semibold text-muted-foreground"> days</span></p>
                    <p className="mt-1 text-xs text-muted-foreground">Remaining in current cycle</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-primary/10">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(cycleProgress / 30) * 100}%` }} />
                    </div>
                  </div>
                </div>
              );
                })()}
                <div className="flex flex-wrap gap-4 text-sm">
                  <span className="flex items-center gap-1.5">
                    <Megaphone className="h-4 w-4 text-primary" />
                    Monthly ad allowance:{" "}
                    <strong>
                      {formatKudiMoney(
                        franchise.monthly_ad_allowance ||
                          (plan ? franchiseAdAllowance(plan, franchise.currency) : 0),
                        franchise.currency,
                      )}
                    </strong>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <BadgeCheck className="h-4 w-4 text-primary" />
                    Paid through:{" "}
                    {franchise.ad_allowance_paid_through
                      ? new Date(franchise.ad_allowance_paid_through).toLocaleDateString()
                      : "Not paid yet"}
                  </span>
                </div>
              </>
            ) : null}
            {franchiseProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {isAdmin
                  ? "No marketplace products are published yet."
                  : "No marketplace products match your franchise plan yet."}
              </p>
            ) : (
              <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {franchiseProducts.map((product) => (
                  <ProductCard key={product.id} product={product} showShare franchiseSale />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">My Products ({products.length})</h2>
          <Button asChild variant="outline" size="sm">
            <Link to="/dashboard/marketplace">
              <TrendingUp className="mr-1.5 h-4 w-4" /> Open Marketplace
            </Link>
          </Button>
        </div>
        {products.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              You have not published a product yet. Use “Publish Product” or publish a
              completed Bookmaker ebook.
            </CardContent>
          </Card>
        ) : (
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {products.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                showOwner={false}
                onEditListing={() => openProductEditor(product)}
                onDeleteListing={() => setDeletingProduct(product)}
              />
            ))}
          </div>
        )}
      </section>

      {markups.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Marked-up Products ({markups.length})</h2>
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {markups.map((r) =>
              r.product ? (
                <ProductCard
                  key={r.id}
                  product={r.product}
                  reseller={r}
                  showOwner={false}
                  showBuy={false}
                  onEditListing={() => openMarkupEditor(r)}
                />
              ) : null,
            )}
          </div>
        </section>
      ) : null}

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Publish a Product</DialogTitle>
            <DialogDescription>
              It appears in My Store and the general Marketplace. Buyers see your price
              plus {Math.round(rates.marketplaceCommission * 100)}% platform,{" "}
              {Math.round(rates.affiliateCommission * 100)}% promoter and VAT.
              {ratesError ? " Current rates could not be verified; the estimate may be outdated." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="product-title">Title *</Label>
              <Input
                id="product-title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Small Business Growth Playbook"
              />
            </div>
            <div>
              <Label htmlFor="product-desc">Description</Label>
              <Textarea
                id="product-desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="What will the buyer learn or receive?"
              />
            </div>
            <div>
              <Label>Type</Label>
              <Select
                value={form.productType}
                onValueChange={(v) => setForm({ ...form, productType: v as ProductType })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ebook">{productTypeLabel("ebook")}</SelectItem>
                  <SelectItem value="audiobook">{productTypeLabel("audiobook")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="product-cover-file">Cover page image</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="product-cover-file"
                  ref={coverInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleCoverChange(e.target.files?.[0] ?? null)}
                />
              </div>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <ImagePlus className="h-3.5 w-3.5" /> JPG, PNG or WebP, up to 8 MB.
              </p>
              {coverPreview ? (
                <img
                  src={coverPreview}
                  alt="Cover preview"
                  className="mt-2 h-28 w-auto rounded-md border object-cover"
                />
              ) : null}
            </div>
            <div>
              <Label htmlFor="product-file">Product file *</Label>
              <Input
                id="product-file"
                ref={fileInputRef}
                type="file"
                accept={
                  form.productType === "audiobook"
                    ? "audio/*,.zip"
                    : ".pdf,.epub,.docx,.zip"
                }
                onChange={(e) => setProductFile(e.target.files?.[0] ?? null)}
              />
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <FileUp className="h-3.5 w-3.5" />{" "}
                {form.productType === "audiobook"
                  ? "MP3, WAV, M4A or ZIP, up to 200 MB."
                  : "PDF, EPUB, DOCX or ZIP, up to 200 MB."}
              </p>
              {productFile ? (
                <p className="mt-1 text-xs font-medium">
                  {productFile.name} ({(productFile.size / (1024 * 1024)).toFixed(2)} MB)
                </p>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="price-ngn">Price in Naira (₦) *</Label>
                <Input
                  id="price-ngn"
                  type="number"
                  min="0.01"
                  value={form.priceNgn}
                  onChange={(e) => setForm({ ...form, priceNgn: e.target.value })}
                  placeholder="5000"
                />
              </div>
              <div>
                <Label htmlFor="price-usd">Price in Dollars ($) *</Label>
                <Input
                  id="price-usd"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.priceUsd}
                  onChange={(e) => setForm({ ...form, priceUsd: e.target.value })}
                  placeholder="9.99"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPublishOpen(false)} disabled={publishing}>
              Cancel
            </Button>
            <Button
              onClick={handlePublish}
              disabled={
                publishing ||
                !form.title.trim() ||
                !productFile ||
                !(Number(form.priceNgn) > 0) ||
                !(Number(form.priceUsd) > 0)
              }
            >
              {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {publishing ? "Uploading..." : "Publish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingProduct)} onOpenChange={(open) => !open && setEditingProduct(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit product</DialogTitle>
            <DialogDescription>
              Update your uploaded product details and price. Franchise commission can only be
              changed while your franchise is active (or by an administrator).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="edit-title">Product title *</Label>
              <Input
                id="edit-title"
                value={editTitleDraft}
                onChange={(e) => setEditTitleDraft(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-description">Description</Label>
              <Textarea
                id="edit-description"
                value={editDescriptionDraft}
                onChange={(e) => setEditDescriptionDraft(e.target.value)}
              />
            </div>
            <div>
              <Label>Type</Label>
              <Select value={editTypeDraft} onValueChange={(v) => setEditTypeDraft(v as ProductType)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ebook">{productTypeLabel("ebook")}</SelectItem>
                  <SelectItem value="audiobook">{productTypeLabel("audiobook")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-cover-file">Replace cover image (optional)</Label>
              <Input
                id="edit-cover-file"
                ref={editCoverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setEditCoverFile(file);
                  setEditCoverPreview(file ? URL.createObjectURL(file) : "");
                }}
              />
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <ImagePlus className="h-3.5 w-3.5" /> JPG, PNG or WebP, up to 8 MB.
              </p>
              {editCoverPreview ? (
                <img
                  src={editCoverPreview}
                  alt="New cover preview"
                  className="mt-2 h-28 w-auto rounded-md border object-cover"
                />
              ) : null}
            </div>
            <div>
              <Label htmlFor="edit-product-file">Replace product file (optional)</Label>
              <Input
                id="edit-product-file"
                ref={editFileInputRef}
                type="file"
                accept={
                  editTypeDraft === "audiobook"
                    ? "audio/*,.zip"
                    : ".pdf,.epub,.docx,.zip"
                }
                onChange={(e) => setEditProductFile(e.target.files?.[0] ?? null)}
              />
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <FileUp className="h-3.5 w-3.5" /> Leave empty to keep the current file ({editingProduct?.product_file_name ?? "none"}).
              </p>
              {editProductFile ? (
                <p className="mt-1 text-xs font-medium">
                  {editProductFile.name} ({(editProductFile.size / (1024 * 1024)).toFixed(2)} MB)
                </p>
              ) : null}
            </div>
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {canEditPriceAndCommission() ? "Pricing & franchise commission" : "Pricing"}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="edit-price-ngn">Price in Naira (₦) *</Label>
                  <Input id="edit-price-ngn" type="number" min="0.01" value={priceNgnDraft} onChange={(e) => setPriceNgnDraft(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="edit-price-usd">Price in Dollars ($) *</Label>
                  <Input id="edit-price-usd" type="number" min="0.01" step="0.01" value={priceUsdDraft} onChange={(e) => setPriceUsdDraft(e.target.value)} />
                </div>
              </div>
              {canEditPriceAndCommission() ? (
                <div>
                  <Label htmlFor="edit-franchise-commission">Franchisee commission (%)</Label>
                  <Input id="edit-franchise-commission" type="number" min="0" max="100" step="1" value={commissionDraft} onChange={(e) => setCommissionDraft(e.target.value)} />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  You can change your product price anytime. Franchise commission stays locked until
                  you have an active franchise; expired franchises use the standard{" "}
                  {Math.round(rates.affiliateCommission * 100)}% affiliate commission.
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setEditingProduct(null);
              resetEditDrafts();
            }} disabled={savingProduct}>
              Cancel
            </Button>
            <Button onClick={handleUpdateProduct} disabled={savingProduct || !editTitleDraft.trim()}>
              {savingProduct ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingMarkup)} onOpenChange={(open) => !open && setEditingMarkup(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit markup price</DialogTitle>
            <DialogDescription>
              Change only your selling price for this marked-up product. The publisher's product
              details stay the same.
            </DialogDescription>
          </DialogHeader>
          {editingMarkup?.product ? (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                <p className="font-medium">{editingMarkup.product.title}</p>
                <p className="mt-1 text-muted-foreground">
                  Publisher price (₦): {formatKudiMoney(Number(editingMarkup.product.base_price_ngn), "NGN")}
                </p>
                <p className="text-muted-foreground">
                  Publisher price ($): {formatKudiMoney(Number(editingMarkup.product.base_price_usd), "USD")}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Your price must be higher than the publisher price in both currencies.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="edit-markup-ngn">Your price (₦) *</Label>
                  <Input
                    id="edit-markup-ngn"
                    type="number"
                    min="0"
                    value={markupNgnDraft}
                    onChange={(e) => setMarkupNgnDraft(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Profit per sale: {formatKudiMoney(Math.max(0, Number(markupNgnDraft || 0) - Number(editingMarkup.product.base_price_ngn)), "NGN")}
                  </p>
                </div>
                <div>
                  <Label htmlFor="edit-markup-usd">Your price ($) *</Label>
                  <Input
                    id="edit-markup-usd"
                    type="number"
                    min="0"
                    step="0.01"
                    value={markupUsdDraft}
                    onChange={(e) => setMarkupUsdDraft(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Profit per sale: {formatKudiMoney(Math.max(0, Number(markupUsdDraft || 0) - Number(editingMarkup.product.base_price_usd)), "USD")}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingMarkup(null)} disabled={savingMarkup}>
              Cancel
            </Button>
            <Button
              onClick={handleUpdateMarkup}
              disabled={
                savingMarkup ||
                !markupNgnDraft.trim() ||
                !markupUsdDraft.trim() ||
                !(Number(markupNgnDraft) > Number(editingMarkup?.product?.base_price_ngn ?? 0)) ||
                !(Number(markupUsdDraft) > Number(editingMarkup?.product?.base_price_usd ?? 0))
              }
            >
              {savingMarkup ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save price
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deletingProduct)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeletingProduct(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this product?</DialogTitle>
            <DialogDescription>
              {deletingProduct?.title} will be removed from your store and marketplace. Products
              with pending or completed purchases cannot be permanently deleted, to protect
              checkout and buyer access.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingProduct(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDeleteProduct()}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default MyStoreSection;
