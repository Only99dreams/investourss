import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Crown, Loader2, Search, Store } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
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
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { useToast } from "@/hooks/use-toast";
import { ProductCard } from "@/components/kudiplace/ProductCard";
import {
  formatKudiMoney,
  productBreakdown,
  type KudiProduct,
  type ProductType,
} from "@/lib/kudiplace";
import {
  adminDeleteProduct,
  adminSetProductVisibility,
  hasActivePremium,
  hasMarketplaceAccess,
  listMarketplaceProducts,
  listResellerProducts,
  saveMarkup,
} from "@/lib/kudiplaceApi";

export function MarketplaceSection() {
  const { user, isAdmin } = useAuth();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [hasPremium, setHasPremium] = useState(false);
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [markedUpIds, setMarkedUpIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProductType | "all">("all");
  const [selected, setSelected] = useState<KudiProduct | null>(null);
  const [priceNgn, setPriceNgn] = useState("");
  const [priceUsd, setPriceUsd] = useState("");
  const [saving, setSaving] = useState(false);
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<KudiProduct | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const access = await hasMarketplaceAccess(user.id);
      setHasAccess(access);
      if (!access) return;
      const [premium, rows, markups] = await Promise.all([
        hasActivePremium(user.id),
        listMarketplaceProducts({ type: filter, search }),
        listResellerProducts(user.id),
      ]);
      setHasPremium(premium);
      setProducts(rows);
      setMarkedUpIds(new Set(markups.map((m) => m.product_id)));
    } catch (error) {
      toast({
        title: "Could not load the marketplace",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [user, filter, search, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const openMarkup = (product: KudiProduct) => {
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

  if (loading && products.length === 0) {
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
            <CardTitle>Marketplace is for paid users</CardTitle>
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
              <Link to="/kudiplace">Public Marketplace</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 md:p-6">
      <Card className={hasPremium ? "border-primary/20" : "border-amber-300/60 bg-amber-50/50 dark:bg-amber-950/20"}>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
            <Store className="h-5 w-5 text-primary" /> General Market
            {hasPremium ? (
              <Badge variant="secondary" className="gap-1">
                <Crown className="h-3 w-3" /> Markup unlocked
              </Badge>
            ) : (
              <Badge variant="outline">Sharing only</Badge>
            )}
          </CardTitle>
          <CardDescription>
            Share any product with your referral ID and earn affiliate commission.
            {Math.round(rates.affiliateCommission * 100)}% affiliate commission.
            {hasPremium
              ? " With your active premium plan, you can set a higher price and add a marked-up copy to your own store."
              : " An active premium plan is needed to mark up a product. You can still share existing products to earn commission."}
          </CardDescription>
          {ratesError ? (
            <p role="status" className="text-sm text-destructive">
              Current commission rates could not be verified; displayed estimates may be outdated.
            </p>
          ) : null}
        </CardHeader>
      </Card>

      <div className="flex flex-wrap gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search marketplace"
            className="w-56 pl-8"
          />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as ProductType | "all")}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="ebook">Ebooks</SelectItem>
            <SelectItem value="audiobook">Audiobooks</SelectItem>
          </SelectContent>
        </Select>
        <Button asChild variant="outline">
          <Link to="/dashboard/my-store">My Store</Link>
        </Button>
      </div>

      {products.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No products on the Marketplace yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {products.map((product) => {
            const own = product.owner_id === user?.id;
            const alreadyMarkedUp = markedUpIds.has(product.id);
            return (
              <ProductCard
                key={product.id}
                product={product}
                showShare
                onMarkup={own ? undefined : () => openMarkup(product)}
                markupLabel={alreadyMarkedUp ? "Already in My Store" : undefined}
                markupDisabled={alreadyMarkedUp}
                onToggleVisibility={isAdmin ? () => void handleHideProduct(product) : undefined}
                onDeleteListing={isAdmin ? () => setConfirmDelete(product) : undefined}
              />
            );
          })}
        </div>
      )}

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
                    Profit per sale: {formatKudiMoney(Math.max(0, Number(priceNgn || 0) - Number(selected.base_price_ngn)), "NGN")}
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
                    Profit per sale: {formatKudiMoney(Math.max(0, Number(priceUsd || 0) - Number(selected.base_price_usd)), "USD")}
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
    </div>
  );
}

export default MarketplaceSection;
