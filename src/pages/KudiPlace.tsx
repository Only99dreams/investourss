import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Crown, Loader2, Search, ShieldCheck, Store, TrendingUp } from "lucide-react";
import Header from "@/components/Header";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProductCard } from "@/components/kudiplace/ProductCard";
import { useAuth } from "@/hooks/useAuth";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { useToast } from "@/hooks/use-toast";
import { useNavigate } from "react-router-dom";
import {
  adminDeleteProduct,
  adminSetProductVisibility,
  hasActivePremium,
  listMarketplaceProducts,
  listResellerProducts,
  saveMarkup,
} from "@/lib/kudiplaceApi";
import {
  formatKudiMoney,
  productBreakdown,
  type KudiProduct,
  type ProductType,
} from "@/lib/kudiplace";

const KudiPlace = () => {
  const { user, isAdmin } = useAuth();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [type, setType] = useState<ProductType | "all">("all");
  const [hasPremium, setHasPremium] = useState(false);
  const [markedUpIds, setMarkedUpIds] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<KudiProduct | null>(null);
  const [priceNgn, setPriceNgn] = useState("");
  const [priceUsd, setPriceUsd] = useState("");
  const [saving, setSaving] = useState(false);
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<KudiProduct | null>(null);

  useEffect(() => {
    if (!user) {
      setHasPremium(false);
      setMarkedUpIds(new Set());
      return;
    }
    let cancelled = false;
    Promise.all([hasActivePremium(user.id), listResellerProducts(user.id)])
      .then(([premium, markups]) => {
        if (cancelled) return;
        setHasPremium(premium);
        setMarkedUpIds(new Set(markups.map((m) => m.product_id)));
      })
      .catch(() => {
        if (!cancelled) {
          setHasPremium(false);
          setMarkedUpIds(new Set());
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const openMarkup = (product: KudiProduct) => {
    if (!user) {
      navigate(`/auth?mode=login&redirect=${encodeURIComponent("/kudiplace")}`);
      return;
    }
    if (!hasPremium) {
      toast({
        title: "Premium plan needed",
        description: "An active premium plan is required to mark up products and add them to your store.",
        variant: "destructive",
      });
      navigate("/subscribe");
      return;
    }
    const baseNgn = Number(product.base_price_ngn);
    const baseUsd = Number(product.base_price_usd);
    setSelected(product);
    setPriceNgn(String(Math.ceil(baseNgn * 1.2)));
    setPriceUsd(String(Math.round(baseUsd * 1.2 * 100) / 100));
  };

  const handleSave = async () => {
    if (!selected) return;
    const baseNgn = Number(selected.base_price_ngn);
    const baseUsd = Number(selected.base_price_usd);
    const ownNgn = Number(priceNgn);
    const ownUsd = Number(priceUsd);
    if (
      !priceNgn.trim() ||
      !Number.isFinite(ownNgn) ||
      ownNgn <= baseNgn ||
      !priceUsd.trim() ||
      !Number.isFinite(ownUsd) ||
      ownUsd <= baseUsd
    ) {
      toast({
        title: "Check your markup prices",
        description:
          "Your price must be higher than the publisher price in both Naira and Dollars.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      await saveMarkup(selected.id, Number(priceNgn), Number(priceUsd));
      setMarkedUpIds((prev) => new Set(prev).add(selected.id));
      toast({
        title: "Product added to My Store",
        description: "The marked-up copy now sits in your personal store. The publisher price stays on the Marketplace.",
      });
      setSelected(null);
    } catch (error) {
      toast({
        title: "Could not save markup",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleHideProduct = async (product: KudiProduct) => {
    setModeratingId(product.id);
    try {
      await adminSetProductVisibility(product.id, false);
      setProducts((current) => current.filter((p) => p.id !== product.id));
      toast({
        title: "Product hidden",
        description: `${product.title} is now hidden from the marketplace.`,
      });
    } catch (error) {
      toast({
        title: "Could not hide product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setModeratingId(null);
    }
  };

  const handleDeleteProduct = async () => {
    if (!confirmDelete) return;
    setModeratingId(confirmDelete.id);
    try {
      const cleanupErrors = await adminDeleteProduct(confirmDelete);
      setProducts((current) => current.filter((p) => p.id !== confirmDelete.id));
      const deleted = confirmDelete;
      setConfirmDelete(null);
      toast({
        title: cleanupErrors.length ? "Product deleted with cleanup issue" : "Product deleted",
        description: cleanupErrors.length
          ? `${deleted.title} was deleted, but a file could not be removed: ${cleanupErrors.join("; ")}`
          : `${deleted.title} was removed from the marketplace.`,
        variant: cleanupErrors.length ? "destructive" : "default",
      });
    } catch (error) {
      toast({
        title: "Could not delete product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setModeratingId(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listMarketplaceProducts({ type, search })
      .then((rows) => {
        if (!cancelled) setProducts(rows);
      })
      .catch(() => {
        if (!cancelled) setProducts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [type, search]);

  return (
    <div className="min-h-screen bg-background">
      <Header brandLabel="KudiPlace" />
      <main className="pt-20">
        <section className="border-b bg-gradient-to-br from-primary/10 via-background to-accent/10 py-14">
          <div className="container mx-auto px-4 text-center">
            <Badge variant="outline" className="mb-4 gap-1">
              <BookOpen className="h-3 w-3 text-primary" /> KudiPlace by Investours
            </Badge>
            <h1 className="mx-auto max-w-4xl text-3xl font-bold leading-tight md:text-5xl">
              Digital Products Marketplace &amp; Franchising
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              Buy ebooks and audiobooks from creators. Share any product and earn{" "}
              {Math.round(rates.affiliateCommission * 100)}% affiliate commission. Franchise
              listings use a default {Math.round(rates.franchiseDefaultMargin * 100)}% margin.
            </p>
            {ratesError ? (
              <p role="status" className="mx-auto mt-2 max-w-2xl text-sm text-destructive">
                Current commission rates could not be verified; displayed estimates may be outdated.
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild size="lg">
                <a href="#products">Browse Marketplace</a>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/kudiplace/franchise">
                  <Crown className="mr-2 h-4 w-4" /> Franchise Plans
                </Link>
              </Button>
              {user ? (
                <Button asChild size="lg" variant="outline">
                  <Link to="/dashboard/my-store">
                    <Store className="mr-2 h-4 w-4" /> My Store
                  </Link>
                </Button>
              ) : null}
            </div>
            <div className="mx-auto mt-8 grid max-w-3xl gap-3 text-left sm:grid-cols-3">
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <TrendingUp className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">{Math.round(rates.affiliateCommission * 100)}% Affiliate</p>
                    <p className="text-xs text-muted-foreground">Share any product link with your referral ID.</p>
                  </div>
                </CardContent>
              </Card>
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <ShieldCheck className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Checkout Total</p>
                    <p className="text-xs text-muted-foreground">
                      Final price and any applicable taxes are shown before payment.
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <Crown className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Franchise {Math.round(rates.franchiseDefaultMargin * 100)}%</p>
                    <p className="text-xs text-muted-foreground">Get all matching products in your store plus monthly ad allowance.</p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        <section id="products" className="container mx-auto px-4 py-10">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-2xl font-bold">General Market</h2>
              <p className="text-sm text-muted-foreground">
                Every product here can be shared. Your referral ID is added to each share link.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search products"
                  className="w-full pl-8 sm:w-48"
                />
              </div>
              <Select value={type} onValueChange={(v) => setType(v as ProductType | "all")}>
                <SelectTrigger className="w-full sm:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="ebook">Ebooks</SelectItem>
                  <SelectItem value="audiobook">Audiobooks</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : products.length === 0 ? (
            <Card>
              <CardContent className="py-14 text-center">
                <BookOpen className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
                <h3 className="font-semibold">No products yet</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Published products from creators will appear here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {products.map((product) => {
                const own = product.owner_id === user?.id;
                const alreadyMarkedUp = markedUpIds.has(product.id);
                return (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onMarkup={own ? undefined : () => openMarkup(product)}
                    markupLabel={alreadyMarkedUp ? "In My Store" : undefined}
                    markupDisabled={alreadyMarkedUp}
                    onToggleVisibility={isAdmin ? () => void handleHideProduct(product) : undefined}
                    onDeleteListing={isAdmin ? () => setConfirmDelete(product) : undefined}
                  />
                );
              })}
            </div>
          )}
        </section>
      </main>
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Set your markup price</DialogTitle>
            <DialogDescription>
              A copy of this product moves to My Store at your price. The publisher's
              product and publisher price stay on the Marketplace. Your markup profit replaces
              the {Math.round(rates.affiliateCommission * 100)}% affiliate commission.
            </DialogDescription>
          </DialogHeader>
          {selected ? (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                <p className="font-medium">{selected.title}</p>
                <p className="mt-1 text-muted-foreground">
                  Publisher price (₦): {formatKudiMoney(Number(selected.base_price_ngn), "NGN")}
                </p>
                <p className="text-muted-foreground">
                  Publisher price ($): {formatKudiMoney(Number(selected.base_price_usd), "USD")}
                </p>
                <p className="text-muted-foreground">
                  Buyer pays without markup:{" "}
                  {formatKudiMoney(
                    productBreakdown(Number(selected.base_price_ngn), "NGN", "affiliate", rates).final,
                    "NGN",
                  )}{" "}
                  ·{" "}
                  {formatKudiMoney(
                    productBreakdown(Number(selected.base_price_usd), "USD", "affiliate", rates).final,
                    "USD",
                  )}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Your price must be higher than the publisher price in both currencies.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="markup-ngn">Your price (₦) *</Label>
                  <Input
                    id="markup-ngn"
                    type="number"
                    min="0"
                    value={priceNgn}
                    onChange={(e) => setPriceNgn(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Profit per sale:{" "}
                    {formatKudiMoney(
                      Math.max(0, Number(priceNgn || 0) - Number(selected.base_price_ngn)),
                      "NGN",
                    )}
                  </p>
                </div>
                <div>
                  <Label htmlFor="markup-usd">Your price ($) *</Label>
                  <Input
                    id="markup-usd"
                    type="number"
                    min="0"
                    step="0.01"
                    value={priceUsd}
                    onChange={(e) => setPriceUsd(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Profit per sale:{" "}
                    {formatKudiMoney(
                      Math.max(0, Number(priceUsd || 0) - Number(selected.base_price_usd)),
                      "USD",
                    )}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving || !priceNgn || !priceUsd}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save to My Store
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(confirmDelete)} onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete product?</DialogTitle>
            <DialogDescription>
              {confirmDelete
                ? `This permanently deletes "${confirmDelete.title}" from the marketplace. Products with purchases cannot be deleted; hide them instead.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDelete(null)}
              disabled={Boolean(moderatingId)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleDeleteProduct()}
              disabled={Boolean(moderatingId)}
            >
              {moderatingId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Delete product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="container mx-auto px-4 pb-8">
        <h3 className="text-sm font-semibold text-foreground mb-1">Non-Exclusive Distribution Right &amp; Product Delisting</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          By publishing or listing your digital products on KudiPlace or using BookMaker AI tools, you retain full ownership of your work while granting Investours non-exclusive, global rights to market, distribute, and authorize franchise resale of those products across our marketplace and partner network. You may request to remove or delist a published product at any time by providing thirty (30) days' written notice to Investours; upon delisting, the product will be withdrawn from new sales and franchise catalogues, while all purchases and downloads completed prior to the effective removal date shall remain valid and unaffected for existing buyers.
        </p>
      </div>
      <Footer />
    </div>
  );
};

export default KudiPlace;
