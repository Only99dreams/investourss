import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Crown, Loader2, Package, User, Building2, Repeat, Wallet, TrendingUp, PieChart } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatNaira } from "@/lib/ambassadorTiers";
import { formatMoney } from "@/lib/pricing";
import { FranchiseAffiliateEarningsTable } from "@/components/dashboard/FranchiseAffiliateEarningsTable";
import { useFranchiseAffiliateEarnings } from "@/hooks/useFranchiseAffiliateEarnings";

interface BucketStat {
  users: number;
  commission: number;
}

interface CategoryCard {
  buckets: Record<string, BucketStat>;
  total_users: number;
  total_commission: number;
}

interface FHAPortfolioData {
  has_ambassador: boolean;
  packs: {
    individuals: CategoryCard;
    businesses: CategoryCard;
  };
  subscribers: {
    individuals: CategoryCard;
    businesses: CategoryCard;
  };
  total_earned_individuals: number;
  total_earned_businesses: number;
  current_portfolio_value: number;
}

interface PortfolioCardConfig {
  title: string;
  subtitle: string;
  icon: React.ElementType;
  accent: string;
  bucketLabels: Record<string, string>;
  data: CategoryCard;
  note?: string;
}

const PortfolioCard = ({ title, subtitle, icon: Icon, accent, bucketLabels, data, note }: PortfolioCardConfig) => (
  <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2">
        <span className={cn("w-9 h-9 rounded-full flex items-center justify-center", accent)}>
          <Icon className="w-5 h-5" />
        </span>
        <div>
          <span className="block leading-tight">{title}</span>
          <span className="block text-sm font-normal text-muted-foreground">{subtitle}</span>
        </div>
      </CardTitle>
      <CardDescription>{note}</CardDescription>
    </CardHeader>
    <CardContent>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {Object.entries(bucketLabels).map(([key, label]) => {
          const stat = data?.buckets?.[key] ?? { users: 0, commission: 0 };
          return (
            <div key={key} className="rounded-xl border border-border bg-background/60 p-4">
              <p className="text-xs font-medium text-muted-foreground mb-3">{label}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-2xl font-bold">{stat.users}</p>
                  <p className="text-[11px] text-muted-foreground">Active Users</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-primary">{formatNaira(stat.commission)}</p>
                  <p className="text-[11px] text-muted-foreground">Amount Earned</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between rounded-lg bg-primary/5 border border-primary/20 px-4 py-3">
        <span className="text-sm font-medium">Total Amount Earned</span>
        <span className="text-lg font-bold text-primary">{formatNaira(data?.total_commission ?? 0)}</span>
      </div>
    </CardContent>
  </Card>
);

export function FHAPortfolioSection() {
  const { user, isLoading } = useAuth();
  const [data, setData] = useState<FHAPortfolioData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { rows: franchiseRows, loading: franchiseLoading, error: franchiseError } =
    useFranchiseAffiliateEarnings(user?.id);

  useEffect(() => {
    if (!user) return;

    const fetchPortfolio = async () => {
      try {
        const { data: result, error: rpcError } = await supabase.rpc("get_fha_portfolio");
        if (rpcError) throw rpcError;
        setData((result ?? null) as FHAPortfolioData | null);
      } catch (err) {
        console.error("Failed to load FHA portfolio:", err);
        setError("We could not load your FHA portfolio. Please try again later.");
      } finally {
        setLoading(false);
      }
    };

    fetchPortfolio();
  }, [user]);

  if (isLoading || loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[50vh]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="p-6">
            <p className="text-sm text-muted-foreground">{error}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const hasAmbassador = Boolean(data?.has_ambassador);
  const packs = data?.packs;
  const subscribers = data?.subscribers;
  const totalEarnedIndividuals = data?.total_earned_individuals ?? 0;
  const totalEarnedBusinesses = data?.total_earned_businesses ?? 0;
  const currentPortfolioValue = data?.current_portfolio_value ?? 0;
  const franchiseNgnTotal = franchiseRows
    .filter((row) => row.currency === "NGN")
    .reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const franchiseUsdTotal = franchiseRows
    .filter((row) => row.currency === "USD")
    .reduce((sum, row) => sum + Number(row.amount || 0), 0);

  const cards: PortfolioCardConfig[] = hasAmbassador && packs && subscribers ? [
    {
      title: "Active Platform Credit Pack Users",
      subtitle: "Individuals",
      icon: Package,
      accent: "bg-primary/10 text-primary",
      bucketLabels: { "30": "30 Days", "90": "90 Days", "360": "360 Days" },
      data: packs.individuals,
    },
    {
      title: "Active Platform Credit Pack Users",
      subtitle: "Businesses",
      icon: Building2,
      accent: "bg-accent/10 text-accent",
      bucketLabels: { "30": "30 Days", "90": "90 Days", "360": "360 Days" },
      data: packs.businesses,
    },
    {
      title: "Active Subscribers",
      subtitle: "Individuals",
      icon: Repeat,
      accent: "bg-primary/10 text-primary",
      bucketLabels: {
        monthly: "1-Month",
        quarterly: "3-Month",
        biennial: "6-Month",
        annual: "12-Month",
        b2b_quarterly: "B2B (12-Month)",
      },
      data: subscribers.individuals,
    },
    {
      title: "Active Subscribers",
      subtitle: "Businesses",
      icon: Building2,
      accent: "bg-accent/10 text-accent",
      bucketLabels: {
        monthly: "1-Month",
        quarterly: "3-Month",
        biennial: "6-Month",
        annual: "12-Month",
        b2b_quarterly: "B2B (12-Month)",
      },
      data: subscribers.businesses,
      note: "Legacy B2B Annual rows count under Annual; the current B2B Plan is shown separately.",
    },
  ] : [];

  return (
    <div className="p-4 md:p-6 space-y-6">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <Card className="bg-gradient-to-r from-primary/5 to-accent/5 border-primary/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PieChart className="w-5 h-5 text-primary" />
              Portfolio
            </CardTitle>
            <CardDescription>
              Track referral earnings, franchise affiliate sales, and your total portfolio value.
            </CardDescription>
          </CardHeader>
        </Card>
      </motion.div>

      {!hasAmbassador && (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="bg-gradient-to-r from-primary/5 to-accent/5 border-primary/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Crown className="w-5 h-5 text-primary" />
                Become a Financial Health Ambassador
              </CardTitle>
              <CardDescription>
                Become an ambassador to unlock the FHA portfolio and Quarterly Reward. Your KudiPlace
                franchise affiliate earnings are shown below.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="hero">
                <Link to="/ambassador">Become an Ambassador</Link>
              </Button>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {hasAmbassador && (
        <>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="grid grid-cols-1 lg:grid-cols-2 gap-6"
          >
            {cards.map((card) => (
              <PortfolioCard key={`${card.title}-${card.subtitle}`} {...card} />
            ))}
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="grid grid-cols-1 md:grid-cols-3 gap-4"
          >
        <Card>
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-full bg-primary/10 flex items-center justify-center">
              <User className="w-5 h-5 text-primary" />
            </div>
            <div>
              <p className="text-lg font-bold">{formatNaira(totalEarnedIndividuals)}</p>
              <p className="text-xs text-muted-foreground">Total Earned from Individuals</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-full bg-accent/10 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-accent" />
            </div>
            <div>
              <p className="text-lg font-bold">{formatNaira(totalEarnedBusinesses)}</p>
              <p className="text-xs text-muted-foreground">Total Earned from Businesses</p>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-gradient-to-r from-primary/10 to-accent/10 border-primary/30">
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-full bg-primary/15 flex items-center justify-center">
              <Wallet className="w-5 h-5 text-primary" />
            </div>
            <div>
              <p className="text-xl font-bold text-primary">{formatNaira(currentPortfolioValue)}</p>
              <p className="text-xs text-muted-foreground">Current Portfolio Value</p>
            </div>
          </CardContent>
        </Card>
          </motion.div>
        </>
      )}

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
        <FranchiseAffiliateEarningsTable
          title="KudiPlace Franchise Affiliate Earning Table"
          description="Unit sales and commissions earned by franchise plan."
          rows={franchiseRows}
          loading={franchiseLoading}
          error={franchiseError}
        />
      </motion.div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.14 }}>
        <Card className="bg-gradient-to-r from-primary/10 to-accent/10 border-primary/30">
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-11 h-11 rounded-full bg-primary/15 flex items-center justify-center">
              <Wallet className="w-5 h-5 text-primary" />
            </div>
            <div>
              <p className="text-xl font-bold text-primary">
                {formatMoney(currentPortfolioValue + franchiseNgnTotal, "NGN")}
              </p>
              <p className="text-xs text-muted-foreground">Cumulative Total Earning (NGN)</p>
              {franchiseUsdTotal > 0 && (
                <p className="text-sm font-semibold mt-1">
                  Franchise affiliate earnings: {formatMoney(franchiseUsdTotal, "USD")}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {hasAmbassador && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
        >
          <Card className="border-primary/20">
            <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center gap-3">
              <TrendingUp className="w-5 h-5 text-primary shrink-0" />
              <p className="text-sm text-muted-foreground">
                Your current portfolio value is the combined commission earned from active Individuals and
                Businesses you referred. Top portfolios qualify for our Quarterly Reward.
              </p>
            </CardContent>
          </Card>
        </motion.div>
      )}
    </div>
  );
}
