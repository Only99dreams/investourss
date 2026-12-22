import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Loader2, Megaphone, RefreshCw, Store, Trash2, TrendingUp, Wallet } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FoldableTable } from "@/components/admin/FoldableTable";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import {
  formatKudiMoney,
  productTypeLabel,
  type FranchiseSubscription,
  type KudiProduct,
  type MarketplaceOrder,
} from "@/lib/kudiplace";
import {
  adminDeleteProduct,
  adminSetProductVisibility,
  listAllFranchises,
  listAllOrders,
  listAllProducts,
  listUsersByIds,
  payFranchiseAdAllowances,
} from "@/lib/kudiplaceApi";

type UserMap = Map<string, { full_name: string | null; email: string | null }>;

export default function MarketplaceAdminTab() {
  const { toast } = useToast();
  const { rates } = usePublicCommissionRates();
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [orders, setOrders] = useState<MarketplaceOrder[]>([]);
  const [franchises, setFranchises] = useState<FranchiseSubscription[]>([]);
  const [users, setUsers] = useState<UserMap>(new Map());
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<KudiProduct | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, o, f] = await Promise.all([
        listAllProducts(),
        listAllOrders(),
        listAllFranchises(),
      ]);
      setProducts(p);
      setOrders(o);
      setFranchises(f);
      const ids = [
        ...p.map((x) => x.owner_id),
        ...o.flatMap((x) => [x.buyer_id, x.owner_id, x.promoter_id, x.reseller_id].filter(Boolean) as string[]),
        ...f.map((x) => x.user_id),
      ];
      setUsers(await listUsersByIds(ids));
    } catch (error) {
      toast({
        title: "Could not load marketplace data",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.status === "paid");
    const sum = (list: MarketplaceOrder[], key: keyof MarketplaceOrder) =>
      list.reduce((total, row) => total + Number(row[key] ?? 0), 0);
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const paidAt = (o: MarketplaceOrder) => new Date(o.paid_at ?? o.created_at);
    const vatRows = paid.filter((o) => o.currency === "NGN");
    const vatSum = (from: Date) =>
      sum(vatRows.filter((o) => paidAt(o) >= from), "vat_amount");
    const activeFranchises = franchises.filter((f) => f.status === "active");

    return {
      totalProducts: products.length,
      paidOrders: paid.length,
      grossVolume: sum(paid, "final_price"),
      platformFees: sum(paid, "platform_fee"),
      promoterCommissions: sum(paid, "promoter_commission"),
      resellerProfit: sum(paid, "seller_commission"),
      vatToday: vatSum(startOfDay),
      vatWeek: vatSum(weekAgo),
      vatMonth: vatSum(monthStart),
      activeFranchises,
      franchiseRevenue: franchises
        .filter((f) => f.status === "active")
        .reduce((total, f) => total + Number(f.payable_amount ?? 0), 0),
      monthlyAdLiability: activeFranchises.reduce(
        (total, f) => total + Number(f.monthly_ad_allowance ?? 0),
        0,
      ),
    };
  }, [products, orders, franchises]);

  const nameOf = (id: string | null | undefined) => {
    if (!id) return "—";
    const u = users.get(id);
    return u?.full_name || u?.email || id.slice(0, 8);
  };

  const handlePayAllowances = async () => {
    setPaying(true);
    try {
      const result = await payFranchiseAdAllowances();
      toast({
        title: "Ad allowances processed",
        description: `${result.paid_count} franchisee(s) paid. Total ${result.total}.`,
      });
      await load();
    } catch (error) {
      toast({
        title: "Could not pay ad allowances",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPaying(false);
    }
  };

  const handleToggleVisibility = async (product: KudiProduct) => {
    setModeratingId(product.id);
    try {
      const updated = await adminSetProductVisibility(product.id, !product.is_published);
      setProducts((current) => current.map((p) => p.id === updated.id ? updated : p));
      toast({
        title: updated.is_published ? "Product visible" : "Product hidden",
        description: `${product.title} is now ${updated.is_published ? "live on" : "hidden from"} the marketplace.`,
      });
    } catch (error) {
      toast({
        title: "Could not update visibility",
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
      setConfirmDelete(null);
      toast({
        title: cleanupErrors.length ? "Product deleted with cleanup issue" : "Product deleted",
        description: cleanupErrors.length
          ? `The listing was deleted, but an uploaded file could not be removed: ${cleanupErrors.join("; ")}`
          : `${confirmDelete.title} was removed from the marketplace.`,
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

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">KudiPlace Marketplace Dashboard</h2>
          <p className="text-muted-foreground">
            Products, sales, commissions, VAT, franchises and store analytics.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="mr-1.5 h-4 w-4" /> Refresh
          </Button>
          <Button onClick={handlePayAllowances} disabled={paying}>
            {paying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Megaphone className="mr-1.5 h-4 w-4" />}
            Pay Monthly Ad Allowances
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Products listed</p>
            <p className="mt-1 text-2xl font-bold">{stats.totalProducts}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Paid sales</p>
            <p className="mt-1 text-2xl font-bold">{stats.paidOrders}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Platform fees</p>
            <p className="mt-1 text-2xl font-bold text-primary">
              {stats.platformFees.toLocaleString()}
            </p>
            <p className="text-xs text-muted-foreground">Mixed currencies, raw sum</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Promoter commissions</p>
            <p className="mt-1 text-2xl font-bold">{stats.promoterCommissions.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">
              Affiliate {Math.round(rates.affiliateCommission * 100)}% + Franchisee margin varies by product
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
              <Wallet className="h-4 w-4" /> VAT tracked (NGN)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div className="flex justify-between"><span>Today</span><span>{formatKudiMoney(stats.vatToday, "NGN")}</span></div>
            <div className="flex justify-between"><span>Last 7 days</span><span>{formatKudiMoney(stats.vatWeek, "NGN")}</span></div>
            <div className="flex justify-between"><span>This month</span><span>{formatKudiMoney(stats.vatMonth, "NGN")}</span></div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Franchisees active</p>
            <p className="mt-1 text-2xl font-bold">{stats.activeFranchises.length}</p>
            <p className="text-xs text-muted-foreground">of {franchises.length} total plans</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Franchise plan revenue</p>
            <p className="mt-1 text-2xl font-bold">{stats.franchiseRevenue.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">Active plans, mixed currencies</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Monthly ad allowance due</p>
            <p className="mt-1 text-2xl font-bold">{stats.monthlyAdLiability.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">40% of plan price / 12</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-primary" /> Marketplace Orders
          </CardTitle>
          <CardDescription>All product sales with commission and VAT breakdown.</CardDescription>
        </CardHeader>
        <CardContent>
          {orders.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No orders yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <FoldableTable title="Marketplace Orders">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Reference</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Buyer</TableHead>
                      <TableHead>Owner</TableHead>
                      <TableHead>Promoter</TableHead>
                      <TableHead className="text-right">Publisher price</TableHead>
                      <TableHead className="text-right">Platform</TableHead>
                      <TableHead className="text-right">Promoter</TableHead>
                      <TableHead className="text-right">VAT</TableHead>
                      <TableHead className="text-right">Final</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell>{new Date(o.created_at).toLocaleDateString()}</TableCell>
                        <TableCell className="font-mono text-xs">{o.reference}</TableCell>
                        <TableCell className="capitalize">{o.sale_type}</TableCell>
                        <TableCell>{nameOf(o.buyer_id)}</TableCell>
                        <TableCell>{nameOf(o.owner_id)}</TableCell>
                        <TableCell>{nameOf(o.promoter_id)}</TableCell>
                        <TableCell className="text-right">{formatKudiMoney(o.base_price, o.currency)}</TableCell>
                        <TableCell className="text-right">{formatKudiMoney(o.platform_fee, o.currency)}</TableCell>
                        <TableCell className="text-right">{formatKudiMoney(o.promoter_commission, o.currency)}</TableCell>
                        <TableCell className="text-right">{formatKudiMoney(o.vat_amount, o.currency)}</TableCell>
                        <TableCell className="text-right font-medium">{formatKudiMoney(o.final_price, o.currency)}</TableCell>
                        <TableCell>
                          <Badge variant={o.status === "paid" ? "secondary" : "outline"}>{o.status}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </FoldableTable>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Store className="h-5 w-5 text-primary" /> Products &amp; Store Analytics
            </CardTitle>
          </CardHeader>
          <CardContent>
            {products.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No products published.</p>
            ) : (
              <div className="overflow-x-auto">
                <FoldableTable title="Products & Store Analytics">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Product</TableHead>
                        <TableHead>Owner</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Publisher price (₦)</TableHead>
                        <TableHead className="text-right">Publisher price ($)</TableHead>
                        <TableHead className="text-right">Sold</TableHead>
                        <TableHead className="text-right">Revenue</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {products.map((p) => {
                        const sold = orders.filter((o) => o.product_id === p.id && o.status === "paid");
                        const revenue = sold.reduce((sum, o) => sum + Number(o.base_price ?? 0), 0);
                        const busy = moderatingId === p.id;
                        return (
                          <TableRow key={p.id}>
                            <TableCell className="max-w-[180px] truncate font-medium">{p.title}</TableCell>
                            <TableCell>{p.owner_name ?? nameOf(p.owner_id)}</TableCell>
                            <TableCell>{productTypeLabel(p.product_type)}</TableCell>
                            <TableCell className="text-right">{formatKudiMoney(p.base_price_ngn, "NGN")}</TableCell>
                            <TableCell className="text-right">{formatKudiMoney(p.base_price_usd, "USD")}</TableCell>
                            <TableCell className="text-right">{sold.length}</TableCell>
                            <TableCell className="text-right">{revenue.toLocaleString()}</TableCell>
                            <TableCell>
                              <Badge variant={p.is_published ? "secondary" : "outline"}>
                                {p.is_published ? "Live" : "Hidden"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleToggleVisibility(p)}
                                  title={p.is_published ? "Hide product" : "Unhide product"}
                                >
                                  {p.is_published ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                  <span className="ml-1">{p.is_published ? "Hide" : "Unhide"}</span>
                                </Button>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setConfirmDelete(p)}
                                  title="Delete product"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </FoldableTable>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Megaphone className="h-5 w-5 text-primary" /> Franchisees
            </CardTitle>
          </CardHeader>
          <CardContent>
            {franchises.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No franchise plans yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <FoldableTable title="Franchisees">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>User</TableHead>
                        <TableHead>Plan</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Paid</TableHead>
                        <TableHead className="text-right">Monthly Ad</TableHead>
                        <TableHead>Ad paid through</TableHead>
                        <TableHead>Expires</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {franchises.map((f) => (
                        <TableRow key={f.id}>
                          <TableCell>{nameOf(f.user_id)}</TableCell>
                          <TableCell>{f.plan_name}</TableCell>
                          <TableCell>
                            <Badge variant={f.status === "active" ? "secondary" : "outline"}>{f.status}</Badge>
                          </TableCell>
                          <TableCell className="text-right">{formatKudiMoney(f.payable_amount, f.currency)}</TableCell>
                          <TableCell className="text-right">{formatKudiMoney(f.monthly_ad_allowance, f.currency)}</TableCell>
                          <TableCell>
                            {f.ad_allowance_paid_through
                              ? new Date(f.ad_allowance_paid_through).toLocaleDateString()
                              : "—"}
                          </TableCell>
                          <TableCell>
                            {f.expires_at ? new Date(f.expires_at).toLocaleDateString() : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </FoldableTable>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={Boolean(confirmDelete)} onOpenChange={(open) => { if (!open && !moderatingId) setConfirmDelete(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this product?</DialogTitle>
            <DialogDescription>
              {confirmDelete?.title} will be permanently removed from the marketplace. Products with
              pending or completed purchases cannot be deleted; hide them instead to keep purchase
              history intact.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)} disabled={Boolean(moderatingId)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleDeleteProduct()}
              disabled={Boolean(moderatingId)}
            >
              {moderatingId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
