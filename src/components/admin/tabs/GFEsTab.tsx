import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { FoldableTable } from "@/components/admin/FoldableTable";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Loader2, UserCheck, Search } from "lucide-react";
import { cn } from "@/lib/utils";

const GFEsTab = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [gfes, setGfes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    fetchGFEs();
  }, []);

  const fetchGFEs = async () => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("is_gfe", true)
        .order("created_at", { ascending: false });

      if (error) throw error;
      setGfes(data || []);
    } catch (error) {
      console.error("Error fetching GFEs:", error);
    } finally {
      setLoading(false);
    }
  };

  const filteredGfes = gfes.filter(
    (gfe) =>
      (gfe.full_name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (gfe.email || "").toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserCheck className="w-5 h-5" /> GFE Management
        </CardTitle>
        <div className="relative mt-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by name or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center p-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : (
          <div className="rounded-md border overflow-x-auto">
            <FoldableTable title="GFE Management">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Region</TableHead>
                    <TableHead>Referral Code</TableHead>
                    <TableHead>Agreed To Terms</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredGfes.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center h-24">
                        {searchQuery ? "No GFEs match your search." : "No GFEs found."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredGfes.map((gfe) => (
                      <TableRow key={gfe.id}>
                        <TableCell className="font-medium">{gfe.full_name}</TableCell>
                        <TableCell>{gfe.email}</TableCell>
                        <TableCell>{gfe.phone}</TableCell>
                        <TableCell>{gfe.region || "N/A"}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{gfe.referral_code}</Badge>
                        </TableCell>
                        <TableCell>
                          {gfe.gfe_terms_agreed_at
                            ? new Date(gfe.gfe_terms_agreed_at).toLocaleDateString()
                            : "Pending"}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </FoldableTable>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default GFEsTab;
