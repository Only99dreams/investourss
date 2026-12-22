import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Wallet, DollarSign, ArrowUpRight, ArrowDownRight, Clock, Building2 } from "lucide-react";
import { stripAmbassadorFromCommission } from "@/lib/commissionLabels";
import { formatMoney, normaliseCurrency, type Currency } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";

interface WalletData {
  id: string;
  user_wallet_balance: number | null;
  gem_points: number | null;
  gfe_wallet_balance: number | null;
  franchise_ad_allowance_ngn_balance: number | null;
  franchise_ad_allowance_usd_balance: number | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  bank_details_locked: boolean;
}

export function WalletsSection() {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const [wallet, setWallet] = useState<WalletData | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [transactions, setTransactions] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const withdrawalFeeLabel = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;

  // Bank Details State
  const [isBankDialogOpen, setIsBankDialogOpen] = useState(false);
  const [bankForm, setBankForm] = useState({
    bank_name: "",
    bank_account_number: "",
    bank_account_name: "",
  });

  // Withdrawal State
  const [isWithdrawalDialogOpen, setIsWithdrawalDialogOpen] = useState(false);
  const [withdrawalForm, setWithdrawalForm] = useState({
    amount: "",
    wallet_type: "user_wallet",
  });

  useEffect(() => {
    if (user) fetchWallet();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchWallet = async () => {
    if (!user) return;
    
    const { data, error } = await supabase
      .from("wallets")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    if (data) {
      setWallet(data);
      setBankForm({
        bank_name: data.bank_name || "",
        bank_account_number: data.bank_account_number || "",
        bank_account_name: data.bank_account_name || "",
      });
    }

    // Fetch transactions
    const { data: txns } = await supabase
      .from("wallet_transactions")
      .select("*")
      .eq("wallet_id", data?.id)
      .order("created_at", { ascending: false })
      .limit(10);

    setTransactions(txns || []);
    setIsLoading(false);
  };

  const handleUpdateBankDetails = async () => {
    try {
      if (!wallet) return;

      const { error } = await supabase
        .from("wallets")
        .update({
          bank_name: bankForm.bank_name,
          bank_account_number: bankForm.bank_account_number,
          bank_account_name: bankForm.bank_account_name,
        })
        .eq("id", wallet.id);

      if (error) throw error;

      toast({
        title: "Success",
        description: "Bank details updated successfully",
      });
      setIsBankDialogOpen(false);
      fetchWallet();
    } catch (error) {
      console.error("Error updating bank details:", error);
      toast({
        title: "Error",
        description: "Failed to update bank details",
        variant: "destructive",
      });
    }
  };

  const handleRequestWithdrawal = async () => {
    try {
      if (!wallet || !user || !profile) return;

      const amount = parseFloat(withdrawalForm.amount);
      const withdrawalCurrency: Currency =
        withdrawalForm.wallet_type === "gfe_wallet" ||
        withdrawalForm.wallet_type === "franchise_ad_allowance_usd" ? "USD" : "NGN";
      const minimum = withdrawalCurrency === "USD" ? 20 : 5000;
      const balance = withdrawalForm.wallet_type === "gfe_wallet"
        ? wallet.gfe_wallet_balance ?? 0
        : withdrawalForm.wallet_type === "franchise_ad_allowance_ngn"
          ? wallet.franchise_ad_allowance_ngn_balance ?? 0
          : withdrawalForm.wallet_type === "franchise_ad_allowance_usd"
            ? wallet.franchise_ad_allowance_usd_balance ?? 0
            : wallet.user_wallet_balance ?? 0;

      if (isNaN(amount) || amount < minimum) {
        toast({
          title: "Invalid Amount",
          description: `Minimum withdrawal is ${formatMoney(minimum, withdrawalCurrency)}`,
          variant: "destructive",
        });
        return;
      }

      if (amount > balance) {
        toast({
          title: "Insufficient Funds",
          description: "Withdrawal amount exceeds balance",
          variant: "destructive",
        });
        return;
      }

      const { data, error } = await supabase.rpc("request_withdrawal", {
        p_amount: amount,
        p_wallet_type: withdrawalForm.wallet_type,
        p_currency: withdrawalCurrency,
      });

      if (error) throw error;

      const result = (data ?? {}) as {
        success?: boolean;
        message?: string;
        fee_rate?: number;
        fee_amount?: number;
        net_amount?: number;
        currency?: string;
      };

      if (!result.success) {
        toast({
          title: "Withdrawal Failed",
          description: result.message || "Unable to request withdrawal",
          variant: "destructive",
        });
        return;
      }

      const resultCurrency = normaliseCurrency(result.currency ?? withdrawalCurrency);
      toast({
        title: "Success",
        description: `Withdrawal request submitted. Fee: ${formatMoney(result.fee_amount ?? 0, resultCurrency)}, Net amount: ${formatMoney(result.net_amount ?? 0, resultCurrency)}`,
      });
      setIsWithdrawalDialogOpen(false);
      setWithdrawalForm({ amount: "", wallet_type: "user_wallet" });
      fetchWallet();
    } catch (error) {
      console.error("Error requesting withdrawal:", error);
      const message = (error as { message?: string })?.message;
      toast({
        title: "Error",
        description: message || "Failed to submit withdrawal request",
        variant: "destructive",
      });
    }
  };

  const walletCards: {
    title: string;
    balance: number;
    icon: typeof Wallet;
    color: string;
    description: string;
    currency?: Currency;
    isPoints?: boolean;
    adAllowance?: boolean;
  }[] = [
    {
      title: "User Wallet",
      balance: wallet?.user_wallet_balance ?? 0,
      icon: Wallet,
      color: "from-emerald to-emerald/70",
      description: "Naira income and payments",
      currency: "NGN",
    },
    {
      title: "USD Wallet",
      balance: wallet?.gfe_wallet_balance ?? 0,
      icon: DollarSign,
      color: "from-primary to-primary/70",
      description: "International earnings & referral commissions",
      currency: "USD",
    },
    {
      title: "Franchise Ad Allowance Wallet",
      balance: wallet?.franchise_ad_allowance_ngn_balance ?? 0,
      icon: Wallet,
      color: "from-accent to-accent/70",
      description: "NGN and USD franchise plan ad allowance balances",
      currency: "NGN",
      adAllowance: true,
    },
  ];

  const withdrawalCurrency: Currency =
    withdrawalForm.wallet_type === "gfe_wallet" ||
    withdrawalForm.wallet_type === "franchise_ad_allowance_usd" ? "USD" : "NGN";
  const withdrawalMinimum = withdrawalCurrency === "USD" ? 20 : 5000;

  return (
    <div className="p-4 md:p-6 space-y-6">
      {/* Wallet Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {walletCards.map((card, index) => (
          <motion.div
            key={card.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <Card className="overflow-hidden">
              <div className={cn("h-2 bg-gradient-to-r", card.color)} />
              <CardContent className="p-6">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">{card.title}</p>
                    <p className="text-2xl font-bold mt-1">
                      {card.isPoints
                        ? card.balance.toLocaleString()
                        : card.adAllowance
                          ? formatMoney(card.balance, "NGN")
                          : formatMoney(card.balance, card.currency ?? "NGN")}
                    </p>
                    {card.adAllowance ? (
                      <p className="text-sm font-semibold mt-1">
                        USD: {formatMoney(wallet?.franchise_ad_allowance_usd_balance ?? 0, "USD")}
                      </p>
                    ) : null}
                    <p className="text-xs text-muted-foreground mt-1">{card.description}</p>
                  </div>
                  <div className={cn(
                    "w-10 h-10 rounded-lg flex items-center justify-center",
                    `bg-gradient-to-br ${card.color} text-white`
                  )}>
                    <card.icon className="w-5 h-5" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </div>

      {/* Bank Details & Transactions */}
      <div className="grid md:grid-cols-2 gap-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
        >
          <Card className="h-full">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Bank Account Details</CardTitle>
                <CardDescription>Your withdrawal account</CardDescription>
              </div>
              {!wallet?.bank_details_locked && (
                <Dialog open={isBankDialogOpen} onOpenChange={setIsBankDialogOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm">
                      {wallet?.bank_account_number ? "Edit" : "Add"}
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Bank Account Details</DialogTitle>
                      <DialogDescription>
                        Enter your bank details for withdrawals.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                      <div className="space-y-2">
                        <Label htmlFor="bank_name">Bank Name</Label>
                        <Input
                          id="bank_name"
                          placeholder="e.g. First Bank"
                          value={bankForm.bank_name}
                          onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="account_number">Account Number</Label>
                        <Input
                          id="account_number"
                          placeholder="0123456789"
                          value={bankForm.bank_account_number}
                          onChange={(e) => setBankForm({ ...bankForm, bank_account_number: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="account_name">Account Name</Label>
                        <Input
                          id="account_name"
                          placeholder="John Doe"
                          value={bankForm.bank_account_name}
                          onChange={(e) => setBankForm({ ...bankForm, bank_account_name: e.target.value })}
                        />
                      </div>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setIsBankDialogOpen(false)}>Cancel</Button>
                      <Button onClick={handleUpdateBankDetails}>Save Details</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
            </CardHeader>
            <CardContent>
              {wallet?.bank_account_number ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-4 p-4 rounded-lg bg-muted/50 border">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-semibold">{wallet.bank_name}</p>
                      <p className="text-sm text-muted-foreground">{wallet.bank_account_number}</p>
                      <p className="text-xs text-muted-foreground uppercase">{wallet.bank_account_name}</p>
                    </div>
                  </div>
                  {wallet.bank_details_locked && (
                    <div className="flex items-center gap-2 text-sm text-amber-600 bg-amber-50 p-3 rounded-md">
                      <Clock className="w-4 h-4" />
                      <span>Details are locked pending verification</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-muted-foreground mb-4">No bank details added yet</p>
                  <Button variant="secondary" onClick={() => setIsBankDialogOpen(true)}>
                    Add Bank Details
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
        >
          <Card className="h-full">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Transactions</CardTitle>
                <CardDescription>Your latest wallet activity</CardDescription>
              </div>
              <Dialog open={isWithdrawalDialogOpen} onOpenChange={setIsWithdrawalDialogOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={!wallet?.bank_account_number}>
                    Request Withdrawal
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Request Withdrawal</DialogTitle>
                    <DialogDescription>
                      Withdraw funds to your linked bank account.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="space-y-2">
                      <Label>Select Wallet</Label>
                      <Select 
                        value={withdrawalForm.wallet_type} 
                        onValueChange={(val) => setWithdrawalForm({ ...withdrawalForm, wallet_type: val })}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user_wallet">
                            User Wallet ({formatMoney(wallet?.user_wallet_balance ?? 0, "NGN")})
                          </SelectItem>
                          <SelectItem value="gfe_wallet">
                            USD Wallet ({formatMoney(wallet?.gfe_wallet_balance ?? 0, "USD")})
                          </SelectItem>
                          <SelectItem value="franchise_ad_allowance_ngn">
                            Franchise Ad Allowance ({formatMoney(wallet?.franchise_ad_allowance_ngn_balance ?? 0, "NGN")})
                          </SelectItem>
                          <SelectItem value="franchise_ad_allowance_usd">
                            Franchise Ad Allowance ({formatMoney(wallet?.franchise_ad_allowance_usd_balance ?? 0, "USD")})
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="amount">
                        Amount ({withdrawalCurrency === "USD" ? "$" : "₦"})
                      </Label>
                      <Input
                        id="amount"
                        type="number"
                        placeholder={String(withdrawalMinimum)}
                        min={String(withdrawalMinimum)}
                        value={withdrawalForm.amount}
                        onChange={(e) => setWithdrawalForm({ ...withdrawalForm, amount: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        Minimum withdrawal: {formatMoney(withdrawalMinimum, withdrawalCurrency)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Processing fee: {withdrawalFeeLabel(rates.premiumWithdrawalFee)} (Paying Users) -{" "}
                        {withdrawalFeeLabel(rates.generalWithdrawalFee)} (Free Users)
                      </p>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsWithdrawalDialogOpen(false)}>Cancel</Button>
                    <Button onClick={handleRequestWithdrawal}>Submit Request</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardHeader>
            <CardContent>
              {transactions.length > 0 ? (
                <div className="space-y-3">
                  {transactions.map((tx) => {
                    const txAmount = Number(tx.amount ?? 0);
                    const txCurrency = normaliseCurrency(tx.currency);
                    return (
                    <div key={tx.id} className="flex items-center justify-between py-2 border-b last:border-0">
                      <div className="flex items-center gap-3">
                        <div className={cn(
                          "w-8 h-8 rounded-full flex items-center justify-center",
                          txAmount > 0 ? "bg-emerald/10 text-emerald" : "bg-coral/10 text-coral"
                        )}>
                          {txAmount > 0 ? <ArrowDownRight className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                        </div>
                        <div>
                          <p className="text-sm font-medium">
                            {stripAmbassadorFromCommission(tx.narration) || tx.transaction_type}
                          </p>
                          <p className="text-xs text-muted-foreground">{new Date(tx.created_at).toLocaleDateString()}</p>
                        </div>
                      </div>
                      <p className={cn("font-medium", txAmount > 0 ? "text-emerald" : "text-coral")}>
                        {txAmount > 0 ? "+" : "-"}{formatMoney(Math.abs(txAmount), txCurrency)}
                      </p>
                    </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <Clock className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>No transactions yet</p>
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>
      </div>

      {/* Withdrawal Info */}
      <Card className="bg-muted/30">
        <CardContent className="p-6">
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground">Processing Fee</p>
              <p className="font-medium">
                {withdrawalFeeLabel(rates.premiumWithdrawalFee)} (Paying Users) -{" "}
                {withdrawalFeeLabel(rates.generalWithdrawalFee)} (Free Users)
              </p>
              {ratesError ? (
                <p role="status" className="mt-1 text-xs text-destructive">
                  Current rates could not be verified; displayed fees may be outdated.
                </p>
              ) : null}
            </div>
            <div>
              <p className="text-muted-foreground">Minimum Withdrawal</p>
              <p className="font-medium">₦5,000 (NGN) · $20 (USD)</p>
            </div>
            <div>
              <p className="text-muted-foreground">Processing Time</p>
              <p className="font-medium">Within 72 hours</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

