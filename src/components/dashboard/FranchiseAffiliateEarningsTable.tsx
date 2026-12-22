import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/pricing";
import type { FranchiseAffiliateEarning } from "@/hooks/useFranchiseAffiliateEarnings";

const PLAN_LABELS: Record<string, string> = {
  ebooks: "Ebooks Franchise",
  audiobooks: "Audiobooks Franchise",
  complete: "Complete Franchise",
};

export function FranchiseAffiliateEarningsTable({
  title,
  description,
  rows,
  loading,
  error,
}: {
  title: string;
  description: string;
  rows: FranchiseAffiliateEarning[];
  loading: boolean;
  error: string | null;
}) {
  const totalsByCurrency = rows.reduce(
    (totals, row) => {
      totals[row.currency].unitSales += Number(row.unit_sales) || 0;
      totals[row.currency].amount += Number(row.amount) || 0;
      return totals;
    },
    {
      NGN: { unitSales: 0, amount: 0 },
      USD: { unitSales: 0, amount: 0 },
    },
  );
  const currencies = (["NGN", "USD"] as const).filter(
    (currency) => totalsByCurrency[currency].unitSales > 0 || totalsByCurrency[currency].amount > 0,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p role="status" className="text-sm text-destructive">{error}</p>
        ) : loading ? (
          <p className="text-sm text-muted-foreground">Loading franchise earnings…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="py-2 text-left">Franchise plan</th>
                  <th className="py-2 text-left">Currency</th>
                  <th className="py-2 text-right">Unit sales</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-muted-foreground">
                      No franchise affiliate earnings yet.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={`${row.plan_code}-${row.currency}`} className="border-b">
                      <td className="py-2">{PLAN_LABELS[row.plan_code] ?? row.plan_code}</td>
                      <td className="py-2">{row.currency}</td>
                      <td className="py-2 text-right">{Number(row.unit_sales).toLocaleString()}</td>
                      <td className="py-2 text-right">{formatMoney(Number(row.amount), row.currency)}</td>
                    </tr>
                  ))
                )}
                {currencies.map((currency) => (
                  <tr key={`total-${currency}`} className="font-bold">
                    <td className="py-2" colSpan={2}>Total ({currency})</td>
                    <td className="py-2 text-right">
                      {totalsByCurrency[currency].unitSales.toLocaleString()}
                    </td>
                    <td className="py-2 text-right">
                      {formatMoney(totalsByCurrency[currency].amount, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
