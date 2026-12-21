import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
  hasActivePremium,
  hasMarketplaceAccess,
  listMarketplaceProducts,
  listResellerProducts,
  listStoreProducts,
  publishProduct,
  renameMyStore,
  uploadKudiCover,
  uploadKudiProductFile,
  type StoreAnalytics,
} from "@/lib/kudiplaceApi";

export function MyStoreSection() {
  const { user, profile } = useAuth();
  const { currency } = useCurrency();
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
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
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

      if (franchiseRow) {
        const plan = franchisePlan(franchiseRow.plan_code);
        const market = await listMarketplaceProducts();
        setFranchiseProducts(
          market.filter(
            (p) =>
              p.owner_id !== user.id &&
              (!plan || plan.productTypes.includes(p.product_type)),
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
  }, [user, toast]);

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
    if (!productFile) {
      toast({
        title: "Product file required",
        description: "Upload the ebook or audiobook file buyers will receive.",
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
        priceNgn: Number(form.priceNgn || 0),
        priceUsd: Number(form.priceUsd || 0),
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

      {franchise ? (
        <Card className="border-primary/30 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Crown className="h-5 w-5 text-primary" /> Franchise Store — {franchise.plan_name}
              <Badge variant="secondary">30% commission</Badge>
            </CardTitle>
            <CardDescription>
              Active until{" "}
              {franchise.expires_at ? new Date(franchise.expires_at).toLocaleDateString() : "—"}.
              Your store automatically carries matching marketplace products.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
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
            {franchiseProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No marketplace products match your franchise plan yet.
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {franchiseProducts.map((product) => (
                  <ProductCard key={product.id} product={product} showShare />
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} showOwner={false} />
            ))}
          </div>
        )}
      </section>

      {markups.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Marked-up Products ({markups.length})</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {markups.map((r) =>
              r.product ? (
                <ProductCard key={r.id} product={r.product} reseller={r} showOwner={false} />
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
              plus 20% platform, 20% promoter and VAT.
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
                  min="0"
                  value={form.priceNgn}
                  onChange={(e) => setForm({ ...form, priceNgn: e.target.value })}
                  placeholder="5000"
                />
              </div>
              <div>
                <Label htmlFor="price-usd">Price in Dollars ($)</Label>
                <Input
                  id="price-usd"
                  type="number"
                  min="0"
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
              disabled={publishing || !form.title.trim() || !productFile}
            >
              {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {publishing ? "Uploading..." : "Publish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default MyStoreSection;
