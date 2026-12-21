import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/contexts/CurrencyContext";
import { formatKudiMoney, type MarketplaceOrder } from "@/lib/kudiplace";
import {
  getStoreAnalytics,
  hasMarketplaceAccess,
  listMyOrders,
  type StoreAnalytics,
} from "@/lib/kudiplaceApi";

export function StoreAnalyticsSection() {
  const { user } = useAuth();
  const { currency } = useCurrency();
  const type = currency === "USD" ? "USD" : "NGN";
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<StoreAnalytics | null>(null);
  const [orders, setOrders] = useState<MarketplaceOrder[]>([]);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const access = await hasMarketplaceAccess(user.id);
      if (!access) {
        setAnalytics(null);
        setOrders([]);
        return;
      }
      const [stats, rows] = await Promise.all([
        getStoreAnalytics(user.id),
        listMyOrders(user.id),
      ]);
      setAnalytics(stats);
      setOrders(rows);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="p-6">
        <Card className="mx-auto max-w-lg text-center">
          <CardHeader>
            <CardTitle>Store Analytics is for paid users</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Choose any paid plan to open My Store, the Marketplace and your analytics.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Products listed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{analytics.products_listed}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Products sold</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{analytics.products_sold}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Sales revenue</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{formatKudiMoney(analytics.revenue, "NGN")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">Promotion earnings</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{formatKudiMoney(analytics.promotion_earnings_ngn, "NGN")}</p>
            {analytics.promotion_earnings_usd > 0 ? (
              <p className="text-sm text-muted-foreground">
                + {formatKudiMoney(analytics.promotion_earnings_usd, "USD")}
              </p>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {analytics.promotions_sold} sale{analytics.promotions_sold === 1 ? "" : "s"} from your links
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
        </CardHeader>
        <CardContent>
          {orders.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No sales or purchases yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="text-right">Final price</TableHead>
                    <TableHead className="text-right">Your earning</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.slice(0, 100).map((order) => {
                    const role =
                      order.owner_id === user?.id
                        ? "Publisher"
                        : order.reseller_id === user?.id
                          ? "Reseller"
                          : order.promoter_id === user?.id
                            ? order.sale_type === "franchisee"
                              ? "Franchisee"
                              : "Promoter"
                            : "Buyer";
                    const earning =
                      order.owner_id === user?.id
                        ? order.base_price
                        : order.reseller_id === user?.id
                          ? order.seller_commission
                          : order.promoter_id === user?.id
                            ? order.promoter_commission
                            : 0;
                    return (
                      <TableRow key={order.id}>
                        <TableCell>{new Date(order.created_at).toLocaleDateString()}</TableCell>
                        <TableCell className="font-mono text-xs">{order.reference}</TableCell>
                        <TableCell className="capitalize">{order.sale_type}</TableCell>
                        <TableCell>{role}</TableCell>
                        <TableCell className="text-right">
                          {formatKudiMoney(order.final_price, order.currency)}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatKudiMoney(earning, order.currency)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={order.status === "paid" ? "secondary" : "outline"}>
                            {order.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Viewing amounts in {type === "USD" ? "USD" : "NGN"} selected currency; each sale keeps its own currency.
      </p>
    </div>
  );
}

export default StoreAnalyticsSection;
