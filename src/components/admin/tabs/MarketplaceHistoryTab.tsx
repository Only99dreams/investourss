import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { listMarketplaceHistory, type MarketplaceHistoryRow } from "@/lib/kudiplaceApi";
import { FoldableTable } from "@/components/admin/FoldableTable";

const actionLabel = (action: string) =>
  action
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

export default function MarketplaceHistoryTab() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<MarketplaceHistoryRow[]>([]);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listMarketplaceHistory(500));
    } catch (error) {
      toast({
        title: "Could not load marketplace history",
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const haystack = `${row.actor_name ?? ""} ${row.action} ${row.entity_type ?? ""} ${JSON.stringify(row.details ?? {})}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [rows, search]);

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Marketplace History</h2>
          <p className="text-muted-foreground">
            Every marketplace action by every user: store changes, publishing, markup,
            orders, payments and franchise plans.
          </p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search history"
              className="w-56 pl-8"
            />
          </div>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="mr-1.5 h-4 w-4" /> Refresh
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All Actions ({filtered.length})</CardTitle>
          <CardDescription>The latest 500 marketplace actions, newest first.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No history yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <FoldableTable title="All Actions ()">
                <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Entity</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-xs">
                        {new Date(row.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell>{row.actor_name || row.user_id?.slice(0, 8) || "—"}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{actionLabel(row.action)}</Badge>
                      </TableCell>
                      <TableCell className="text-xs">{row.entity_type ?? "—"}</TableCell>
                      <TableCell className="max-w-[420px]">
                        <code className="block whitespace-pre-wrap break-all text-[11px] text-muted-foreground">
                          {JSON.stringify(row.details ?? {})}
                        </code>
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
  );
}
