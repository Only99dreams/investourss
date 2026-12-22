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
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TableRangePagination, TABLE_PAGE_SIZE } from "@/components/admin/TableRangePagination";
import { Users, Search, Loader2, MoreVertical, Pencil, CheckCircle, XCircle, PieChart, Eye, Wallet, ReceiptText, ArrowDownCircle, ArrowUpCircle } from "lucide-react";
import { formatMoney } from "@/lib/pricing";
import { stripAmbassadorFromCommission } from "@/lib/commissionLabels";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  isActiveSubscriber,
  normalizeUserType,
  planLabel,
  PLAN_ACCESS_OPTIONS,
  PLAN_DAYS,
  USER_TYPE_OPTIONS,
  userTypeLabel,
} from "@/lib/subscription";

function subscriptionExpiry(value?: string | null): { text: string; tone: "normal" | "soon" | "expired" | "none" } {
  if (!value) return { text: "—", tone: "none" };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { text: "—", tone: "none" };
  const days = Math.ceil((date.getTime() - Date.now()) / 86_400_000);
  const formatted = date.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
  if (days < 0) return { text: `Expired ${formatted}`, tone: "expired" };
  if (days === 0) return { text: `Expires today · ${formatted}`, tone: "soon" };
  if (days <= 7) return { text: `${formatted} · ${days}d left`, tone: "soon" };
  return { text: formatted, tone: "normal" };
}

function ExpiryCell({ value }: { value?: string | null }) {
  const { text, tone } = subscriptionExpiry(value);
  return (
    <span
      className={
        tone === "expired"
          ? "font-medium text-destructive"
          : tone === "soon"
            ? "font-medium text-amber-700"
            : tone === "none"
              ? "text-muted-foreground"
              : ""
      }
    >
      {text}
    </span>
  );
}

const UsersTab = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [usersPage, setUsersPage] = useState(1);
  const { toast } = useToast();

  // Edit User State
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    assigned_role: "",
    user_type: "",
    access: "free",
  });

  // FHA Portfolio & Followers state
  const [isDetailsDialogOpen, setIsDetailsDialogOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [portfolio, setPortfolio] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [followers, setFollowers] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [referralStats, setReferralStats] = useState<any>(null);
  const [referrerMap, setReferrerMap] = useState<Record<string, string>>({});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [wallet, setWallet] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [walletTransactions, setWalletTransactions] = useState<any[]>([]);
  const [walletLoading, setWalletLoading] = useState(false);
  const [followersPage, setFollowersPage] = useState(1);
  const [transactionsPage, setTransactionsPage] = useState(1);
  const [platformCreditMap, setPlatformCreditMap] = useState<Record<string, number>>({});
  const [planCreditMap, setPlanCreditMap] = useState<Record<string, number>>({});

  const formatNaira = (value: number) =>
    `₦${Number(value ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleViewDetails = async (user: any) => {
    setSelectedUser(user);
    setIsDetailsDialogOpen(true);
    setDetailsLoading(true);
    setWalletLoading(true);
    setPortfolio(null);
    setFollowers([]);
    setFollowersPage(1);
    setTransactionsPage(1);
    setReferralStats(null);
    setWallet(null);
    setWalletTransactions([]);

    try {
      const { data: portfolioData, error: portfolioError } = await supabase
        .rpc("get_fha_portfolio", { p_target_user: user.id });
      if (portfolioError) throw portfolioError;
      setPortfolio(portfolioData);

      const { data: followersData, error: followersError } = await supabase
        .from("profiles")
        .select("id, full_name, email, user_type, subscription_type, created_at, has_active_subscription, subscription_expires_at")
        .eq("referred_by", user.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (followersError) throw followersError;
      setFollowers(followersData || []);

      const { data: statsData, error: statsError } = await supabase
        .from("referral_stats")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (statsError) throw statsError;
      setReferralStats(statsData || null);
    } catch (error) {
      console.error("Error loading user details:", error);
      toast({
        title: "Error",
        description: "Failed to load FHA portfolio & followers",
        variant: "destructive",
      });
    } finally {
      setDetailsLoading(false);
    }

    try {
      const { data: walletData, error: walletError } = await supabase
        .from("wallets")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (walletError) throw walletError;
      setWallet(walletData || null);

      if (walletData?.id) {
        const { data: txData, error: txError } = await supabase
          .from("wallet_transactions")
          .select("*")
          .eq("wallet_id", walletData.id)
          .order("created_at", { ascending: false })
          .limit(100);
        if (txError) throw txError;
        setWalletTransactions(txData || []);
      } else {
        setWalletTransactions([]);
      }
    } catch (error) {
      console.error("Error loading wallet details:", error);
      toast({
        title: "Error",
        description: "Failed to load wallet details",
        variant: "destructive",
      });
    } finally {
      setWalletLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*, subscription_type")
        .order("created_at", { ascending: false });

      if (error) throw error;
      setUsers(data || []);
      setUsersPage(1);

      const { data: allProfiles, error: profilesError } = await supabase
        .from("profiles")
        .select("id, full_name, email");
      if (profilesError) throw profilesError;

      const map: Record<string, string> = {};
      (allProfiles || []).forEach((p) => {
        map[p.id] = p.full_name || p.email || p.id;
      });
      setReferrerMap(map);

      // Platform credits (purchased packs) and subscription ebook allowances
      // are different balances. Show both, but never mix them into one number.
      const [{ data: packs }, { data: grants }] = await Promise.all([
        supabase
          .from("user_credit_packs")
          .select("user_id, credits_remaining, status, expires_at"),
        supabase
          .from("bookmaker_subscription_credits")
          .select("user_id, credits_granted, credits_used, period_end"),
      ]);

      const now = Date.now();
      const packCredits: Record<string, number> = {};
      (packs || []).forEach((pack) => {
        if (pack.status !== "active") return;
        if (pack.expires_at && new Date(pack.expires_at).getTime() <= now) return;
        packCredits[pack.user_id] =
          (packCredits[pack.user_id] || 0) + (pack.credits_remaining || 0);
      });
      setPlatformCreditMap(packCredits);

      const planCredits: Record<string, number> = {};
      (grants || []).forEach((grant) => {
        if (!grant.period_end || new Date(grant.period_end).getTime() <= now) return;
        planCredits[grant.user_id] =
          (planCredits[grant.user_id] || 0) +
          Math.max((grant.credits_granted || 0) - (grant.credits_used || 0), 0);
      });
      setPlanCreditMap(planCredits);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error("Error fetching users:", error);
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleEditUser = (user: any) => {
    setSelectedUser(user);
    setEditForm({
      assigned_role: user.assigned_role || "user",
      user_type: normalizeUserType(user.user_type),
      access: isActiveSubscriber(user) ? user.subscription_type || "monthly" : "free",
    });
    setIsEditDialogOpen(true);
  };

  const handleSaveUser = async () => {
    try {
      if (!selectedUser) return;

      // Access is stored as a subscription: an expiry date plus the recorded
      // plan. Free access clears all three fields.
      const isFree = editForm.access === "free";
      const planDays = PLAN_DAYS[editForm.access] ?? 30;
      const expiresAt = isFree
        ? null
        : new Date(Date.now() + planDays * 86_400_000).toISOString();

      const { error } = await supabase.rpc("admin_update_user_account", {
        p_user_id: selectedUser.id,
        p_assigned_role: editForm.assigned_role,
        p_user_type: editForm.user_type,
        p_subscription_type: isFree ? null : editForm.access,
        p_has_active_subscription: !isFree,
        p_subscription_expires_at: expiresAt,
      });

      if (error) throw error;

      toast({
        title: "Success",
        description: "User updated successfully",
      });
      setIsEditDialogOpen(false);
      fetchUsers();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      console.error("Error updating user:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update user",
        variant: "destructive",
      });
    }
  };

  const filteredUsers = users.filter(
    (user) =>
      user.full_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      user.email?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const visibleUsers = filteredUsers.slice(
    (usersPage - 1) * TABLE_PAGE_SIZE,
    usersPage * TABLE_PAGE_SIZE,
  );
  const visibleFollowers = followers.slice(
    (followersPage - 1) * TABLE_PAGE_SIZE,
    followersPage * TABLE_PAGE_SIZE,
  );
  const visibleWalletTransactions = walletTransactions.slice(
    (transactionsPage - 1) * TABLE_PAGE_SIZE,
    transactionsPage * TABLE_PAGE_SIZE,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="w-5 h-5" /> Users Management
        </CardTitle>
        <div className="relative max-w-sm mt-2">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search users..."
            className="pl-8"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setUsersPage(1);
            }}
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
            <FoldableTable title="Users Management">
            <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Referred By</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Platform credits</TableHead>
                    <TableHead>Subscription ends</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="text-center h-24">
                        No users found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    visibleUsers.map((user) => (
                      <TableRow key={user.id}>
                        <TableCell className="font-medium">
                          {user.full_name || "N/A"}
                        </TableCell>
                        <TableCell>{user.email}</TableCell>
                        <TableCell>
                          {user.referred_by ? referrerMap[user.referred_by] || "N/A" : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="capitalize">
                            {user.assigned_role || "user"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {userTypeLabel(user.user_type)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={isActiveSubscriber(user) ? "default" : "outline"}>
                            {isActiveSubscriber(user) ? planLabel(user.subscription_type) : "Free"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <span className="font-medium">
                            {platformCreditMap[user.id] ?? user.audit_credits ?? 0}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {planCreditMap[user.id] ?? 0} plan
                          </span>
                        </TableCell>
                        <TableCell>
                          <ExpiryCell value={user.subscription_expires_at} />
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={user.profile_completed ? "default" : "secondary"}
                          >
                            {user.profile_completed ? "Active" : "Incomplete"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {new Date(user.created_at).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" className="h-8 w-8 p-0">
                                <span className="sr-only">Open menu</span>
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>Actions</DropdownMenuLabel>
                              <DropdownMenuItem onClick={() => handleEditUser(user)}>
                                <Pencil className="mr-2 h-4 w-4" />
                                Edit User
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => handleViewDetails(user)}>
                                <Eye className="mr-2 h-4 w-4" />
                                Referral, Followers & FHA Details
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
            </Table>
            </FoldableTable>
          </div>
        )}
        {!loading && (
          <TableRangePagination
            page={usersPage}
            pageSize={TABLE_PAGE_SIZE}
            total={filteredUsers.length}
            label="users"
            onPageChange={setUsersPage}
          />
        )}

        <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit User</DialogTitle>
              <DialogDescription>
                Make changes to user role, type and subscription access.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="name" className="text-right">
                  Name
                </Label>
                <Input
                  id="name"
                  value={selectedUser?.full_name || ""}
                  disabled
                  className="col-span-3"
                />
              </div>
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="role" className="text-right">
                  Role
                </Label>
                <Select
                  value={editForm.assigned_role}
                  onValueChange={(val) =>
                    setEditForm({ ...editForm, assigned_role: val })
                  }
                >
                  <SelectTrigger className="col-span-3">
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="user">User</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="moderator">Moderator</SelectItem>
                    <SelectItem value="gfe">GFE</SelectItem>
                    <SelectItem value="firm_admin">Firm Admin</SelectItem>
                    <SelectItem value="firm_staff">Firm Staff</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="type" className="text-right">
                  Type
                </Label>
                <Select
                  value={editForm.user_type}
                  onValueChange={(val) =>
                    setEditForm({ ...editForm, user_type: val })
                  }
                >
                  <SelectTrigger className="col-span-3">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    {USER_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="access" className="text-right">
                  Access
                </Label>
                <Select
                  value={editForm.access}
                  onValueChange={(val) =>
                    setEditForm({ ...editForm, access: val })
                  }
                >
                  <SelectTrigger className="col-span-3">
                    <SelectValue placeholder="Select access plan" />
                  </SelectTrigger>
                  <SelectContent>
                    {PLAN_ACCESS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsEditDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveUser}>Save Changes</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={isDetailsDialogOpen} onOpenChange={setIsDetailsDialogOpen}>
          <DialogContent className="max-w-7xl w-[98vw] max-h-[92vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <PieChart className="w-5 h-5 text-primary" />
                User Details
              </DialogTitle>
              <DialogDescription>
                {selectedUser?.full_name || "User"} · {selectedUser?.email}
              </DialogDescription>
            </DialogHeader>

            {detailsLoading ? (
              <div className="flex justify-center p-8">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : (
              <div className="space-y-4 py-2">
                <div>
                  <p className="text-sm font-medium mb-2">Access &amp; Credits</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
                      <p className="text-xs text-muted-foreground">Platform credits available</p>
                      <p className="text-lg font-bold text-primary mt-1">
                        {platformCreditMap[selectedUser?.id] ?? selectedUser?.audit_credits ?? 0}
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background/60 p-3">
                      <p className="text-xs text-muted-foreground">Subscription</p>
                      <p className="text-sm font-semibold mt-1">
                        {selectedUser && isActiveSubscriber(selectedUser)
                          ? planLabel(selectedUser.subscription_type)
                          : "Free"}
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background/60 p-3">
                      <p className="text-xs text-muted-foreground">Subscription expires</p>
                      <p className="text-sm font-semibold mt-1">
                        <ExpiryCell value={selectedUser?.subscription_expires_at} />
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background/60 p-3">
                      <p className="text-xs text-muted-foreground">Subscription ebook credits</p>
                      <p className="text-lg font-bold mt-1">
                        {planCreditMap[selectedUser?.id] ?? 0}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Referred By</p>
                    <p className="text-sm font-semibold mt-1">
                      {selectedUser?.referred_by
                        ? referrerMap[selectedUser.referred_by] || "N/A"
                        : "No referrer"}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Referral Code</p>
                    <p className="text-sm font-semibold mt-1">
                      {selectedUser?.referral_code || "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Link Clicks</p>
                    <p className="text-lg font-bold mt-1">{referralStats?.total_clicks ?? 0}</p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Total Signups</p>
                    <p className="text-lg font-bold mt-1">{referralStats?.total_signups ?? 0}</p>
                  </div>
                </div>

                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">Total Referral Earnings</p>
                  <p className="text-lg font-bold text-primary">
                    {formatNaira(referralStats?.total_earnings)}
                  </p>
                </div>
              </div>
            )}

            <div className="pt-2">
              <p className="text-sm font-medium mb-2">FHA Portfolio</p>
              {detailsLoading ? (
                <div className="flex justify-center p-6">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : !portfolio?.has_ambassador ? (
                <p className="text-sm text-muted-foreground py-3 rounded-lg border bg-background/60 px-3">
                  This user is not an active Financial Health Ambassador, so there is no FHA portfolio to show.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border bg-background/60 p-3">
                      <p className="text-xs text-muted-foreground">Earned from Individuals</p>
                      <p className="text-lg font-bold">{formatNaira(portfolio.total_earned_individuals)}</p>
                    </div>
                    <div className="rounded-lg border bg-background/60 p-3">
                      <p className="text-xs text-muted-foreground">Earned from Businesses</p>
                      <p className="text-lg font-bold">{formatNaira(portfolio.total_earned_businesses)}</p>
                    </div>
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
                      <p className="text-xs text-muted-foreground">Current Portfolio Value</p>
                      <p className="text-lg font-bold text-primary">{formatNaira(portfolio.current_portfolio_value)}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: "Pack Users (Individuals)", value: portfolio.packs?.individuals?.total_users ?? 0, commission: portfolio.packs?.individuals?.total_commission ?? 0 },
                      { label: "Pack Users (Businesses)", value: portfolio.packs?.businesses?.total_users ?? 0, commission: portfolio.packs?.businesses?.total_commission ?? 0 },
                      { label: "Subscribers (Individuals)", value: portfolio.subscribers?.individuals?.total_users ?? 0, commission: portfolio.subscribers?.individuals?.total_commission ?? 0 },
                      { label: "Subscribers (Businesses)", value: portfolio.subscribers?.businesses?.total_users ?? 0, commission: portfolio.subscribers?.businesses?.total_commission ?? 0 },
                    ].map((card) => (
                      <div key={card.label} className="rounded-lg border bg-background/60 p-3">
                        <p className="text-xs text-muted-foreground">{card.label}</p>
                        <p className="text-xl font-bold">{card.value}</p>
                        <p className="text-xs text-primary font-semibold">{formatNaira(card.commission)} earned</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2">
              <p className="text-sm font-medium mb-2 flex items-center gap-2">
                <Wallet className="w-4 h-4" /> Wallets & Totals
              </p>
              {walletLoading ? (
                <div className="flex justify-center p-6">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : !wallet ? (
                <p className="text-sm text-muted-foreground py-3 rounded-lg border bg-background/60 px-3">
                  No wallet record found for this user.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">User Wallet (NGN)</p>
                    <p className="text-lg font-bold">{formatMoney(Number(wallet.user_wallet_balance || 0), "NGN")}</p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">USD Wallet</p>
                    <p className="text-lg font-bold">{formatMoney(Number(wallet.gfe_wallet_balance || 0), "USD")}</p>
                  </div>
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
                    <p className="text-xs text-muted-foreground">User Wallet + USD Wallet</p>
                    <p className="text-sm font-bold text-primary">
                      {formatMoney(Number(wallet.user_wallet_balance || 0), "NGN")} + {formatMoney(Number(wallet.gfe_wallet_balance || 0), "USD")}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Total Referral Earnings (Recorded)</p>
                    <p className="text-lg font-bold">{formatNaira(referralStats?.total_earnings)}</p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Gem Points</p>
                    <p className="text-lg font-bold">{wallet.gem_points ?? 0}</p>
                  </div>
                  <div className="rounded-lg border bg-background/60 p-3">
                    <p className="text-xs text-muted-foreground">Total Income (Referrals + Portfolio)</p>
                    <p className="text-lg font-bold">
                      {formatNaira(
                        Number(referralStats?.total_earnings || 0) +
                          Number(portfolio?.current_portfolio_value || 0) +
                          Number(portfolio?.total_earned_individuals || 0) +
                          Number(portfolio?.total_earned_businesses || 0)
                      )}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2">
              <p className="text-sm font-medium mb-2 flex items-center gap-2">
                <ReceiptText className="w-4 h-4" /> Recent Transactions
              </p>
              {walletLoading ? (
                <div className="flex justify-center p-6">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : !wallet ? (
                <p className="text-sm text-muted-foreground py-3 rounded-lg border bg-background/60 px-3">
                  No transactions to show.
                </p>
              ) : walletTransactions.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 rounded-lg border bg-background/60 px-3">
                  No wallet transactions yet.
                </p>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <FoldableTable title="Users Management">
                  <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Narration</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleWalletTransactions.map((tx) => (
                          <TableRow key={tx.id}>
                            <TableCell className="whitespace-nowrap">
                              {new Date(tx.created_at).toLocaleString()}
                            </TableCell>
                            <TableCell className="capitalize">
                              <div className="flex items-center gap-2">
                                {tx.transaction_type === "credit" ? (
                                  <ArrowDownCircle className="h-4 w-4 text-emerald-500" />
                                ) : (
                                  <ArrowUpCircle className="h-4 w-4 text-amber-500" />
                                )}
                                {tx.transaction_type}
                              </div>
                            </TableCell>
                            <TableCell
                              className="max-w-[320px] truncate"
                              title={stripAmbassadorFromCommission(tx.narration) || ""}
                            >
                              {stripAmbassadorFromCommission(tx.narration) || "—"}
                            </TableCell>
                            <TableCell className="capitalize">{tx.source || "—"}</TableCell>
                            <TableCell className="capitalize">{tx.status || "completed"}</TableCell>
                            <TableCell className="text-right font-medium">
                              {tx.transaction_type === "credit" ? "+" : "-"}
                              {formatNaira(tx.amount)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                  </Table>
                  </FoldableTable>
                </div>
              )}
              {!walletLoading && walletTransactions.length > 0 && (
                <TableRangePagination
                  page={transactionsPage}
                  pageSize={TABLE_PAGE_SIZE}
                  total={walletTransactions.length}
                  label="transactions"
                  onPageChange={setTransactionsPage}
                />
              )}
            </div>

            <div className="pt-2">
              <p className="text-sm font-medium mb-2">
                Followers ({followers.length})
              </p>
              <div className="rounded-md border overflow-x-auto">
                <FoldableTable title="Users Management">
                <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Access</TableHead>
                        <TableHead>Joined</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {followers.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center h-16">
                            No followers yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        visibleFollowers.map((follower) => (
                          <TableRow key={follower.id}>
                            <TableCell className="font-medium">{follower.full_name || "N/A"}</TableCell>
                            <TableCell>{follower.email}</TableCell>
                            <TableCell>{userTypeLabel(follower.user_type)}</TableCell>
                            <TableCell>
                              <Badge variant={isActiveSubscriber(follower) ? "default" : "outline"}>
                                {isActiveSubscriber(follower)
                                  ? `${planLabel(follower.subscription_type)}${
                                      follower.subscription_expires_at
                                        ? ` · ${new Date(follower.subscription_expires_at).toLocaleDateString()}`
                                        : ""
                                    }`
                                  : "Free"}
                              </Badge>
                            </TableCell>
                            <TableCell>{new Date(follower.created_at).toLocaleDateString()}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                </Table>
                </FoldableTable>
              </div>
              <TableRangePagination
                page={followersPage}
                pageSize={TABLE_PAGE_SIZE}
                total={followers.length}
                label="followers"
                onPageChange={setFollowersPage}
              />
            </div>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
};

export default UsersTab;


