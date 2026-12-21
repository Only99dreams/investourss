import { Link, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { isActiveSubscriber, planLabel as formatPlanLabel } from "@/lib/subscription";
import { 
  User, Wallet, GraduationCap, TrendingUp, FileText, Users, 
  Settings, Bell, MessageSquare, AlertCircle, Share2, Trophy,
  Target, LogOut, Shield, Umbrella, Award, ScanSearch, PieChart, History, ShieldCheck, BookOpen, BadgeCheck,
  Store, ShoppingBag, BarChart3
} from "lucide-react";
import investoursLogo from "@/assets/investours-logo.png";

const sidebarItems = [
  { icon: GraduationCap, label: "Education", path: "/dashboard/education" },
  { icon: BadgeCheck, label: "Request Certificate", path: "/dashboard/request-certificate" },
  { icon: User, label: "Profile", path: "/dashboard/profile" },
  { icon: Bell, label: "Notifications", path: "/dashboard/notifications" },
  { icon: BookOpen, label: "Bookmaker", path: "/dashboard/bookmaker", subtitle: "My Ebooks" },
  { icon: Store, label: "My Store", path: "/dashboard/my-store", subtitle: "Personal Storefront" },
  { icon: ShoppingBag, label: "Marketplace", path: "/dashboard/marketplace", subtitle: "Share & Markup" },
  { icon: BarChart3, label: "Store Analytics", path: "/dashboard/store-analytics", subtitle: "Listed, Sold, Revenue" },
  { icon: PieChart, label: "Portfolio", path: "/dashboard/fha-portfolio", subtitle: "Earnings & Rewards" },
  { icon: Wallet, label: "Wallets", path: "/dashboard/wallets" },
  { icon: Share2, label: "Followers", path: "/dashboard/followers" },
  { icon: Trophy, label: "AI Challenge", path: "/dashboard/leaderboard" },
  { icon: FileText, label: "AI Reports", path: "/dashboard/ai-reports", subtitle: "Searches & Scam Checks" },
  { icon: Award, label: "My Certificates", path: "/dashboard/certificates" },
  { icon: FileText, label: "My Plans", path: "/dashboard/plans", subtitle: "Business Plans" },
  { icon: ScanSearch, label: "AI Auditor", path: "/dashboard/auditor", subtitle: "Latest Audit Report" },
  { icon: History, label: "Audit History", path: "/dashboard/audit-history", subtitle: "Reports & PDFs" },
  { icon: ShieldCheck, label: "Credit Readiness", path: "/dashboard/credit-readiness", subtitle: "Borrowing Assessment" },
  { icon: TrendingUp, label: "Investments", path: "/dashboard/investments" },
  { icon: Umbrella, label: "Microinsurance", path: "/dashboard/microinsurance" },
  { icon: Target, label: "SDG Impact", path: "/dashboard/sdg" },
  { icon: MessageSquare, label: "Messages", path: "/dashboard/messages" },
  { icon: AlertCircle, label: "Complaints", path: "/dashboard/complaints" },
  { icon: Settings, label: "Settings", path: "/dashboard/settings" },
];

export function DashboardSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, signOut, isAdmin } = useAuth();
  const [payg, setPayg] = useState<{ label: string; credits: number } | null>(null);

  const expiryDate = profile?.subscription_expires_at ? new Date(profile.subscription_expires_at) : null;
  const daysLeft = expiryDate ? Math.ceil((expiryDate.getTime() - Date.now()) / 86_400_000) : null;
  const subscriber = isActiveSubscriber(profile);
  const showSubscription = Boolean(profile && (subscriber || profile.subscription_expires_at));
  const planLabel = profile?.subscription_type
    ? formatPlanLabel(profile.subscription_type)
    : "Free";
  const expiryLabel = expiryDate
    ? daysLeft !== null && daysLeft < 0
      ? `Expired ${expiryDate.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}`
      : `Ends ${expiryDate.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}${
          daysLeft === 0 ? " (today)" : daysLeft !== null ? ` · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : ""
        }`
    : "Active subscription";

  // Pay-as-you-go status: which credit pack tier the member holds and how
  // many credits remain, surfaced next to their current plan.
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("user_credit_packs")
        .select("pack_name, credits_remaining, status, expires_at")
        .eq("user_id", profile.id)
        .eq("status", "active");
      if (cancelled) return;
      const now = Date.now();
      const active = (data ?? []).filter(
        (p) => !p.expires_at || new Date(p.expires_at).getTime() > now,
      );
      if (active.length === 0) {
        setPayg(null);
        return;
      }
      const best = [...active].sort((a, b) => (b.credits_remaining ?? 0) - (a.credits_remaining ?? 0))[0];
      const credits = active.reduce((sum, p) => sum + (p.credits_remaining ?? 0), 0);
      setPayg({ label: best.pack_name, credits });
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
  };

  return (
    <aside className="w-64 bg-card border-r border-border h-svh flex flex-col">
      <div className="p-4 border-b border-border shrink-0">
        <Link to="/home" className="flex items-center gap-2">
          <img src={investoursLogo} alt="Investours" className="w-8 h-8" />
          <span className="font-bold text-lg">Investours</span>
        </Link>
      </div>

      <div className="p-4 border-b border-border shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
            <User className="w-5 h-5 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-medium truncate">{profile?.full_name || "User"}</p>
            <span className={cn(
              "text-xs px-2 py-0.5 rounded-full",
              subscriber ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
            )}>
              {subscriber ? planLabel.toUpperCase() : "FREE"}
            </span>
            {showSubscription ? (
              <div className="mt-2 rounded-md border border-border bg-muted/40 px-2 py-1.5 text-[11px] leading-snug">
                <p className="font-medium text-foreground">{planLabel}</p>
                <p className={daysLeft !== null && daysLeft <= 7 ? "text-amber-700" : "text-muted-foreground"}>
                  {expiryLabel}
                </p>
              </div>
            ) : null}
            {payg && (
              <div className="mt-2 text-xs text-muted-foreground">
                <p>
                  Pay-as-you-go: <span className="font-medium text-foreground">{payg.label}</span>
                </p>
                <p>{payg.credits} credit{payg.credits === 1 ? "" : "s"} available</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <nav className="flex-1 min-h-0 p-2 space-y-1 overflow-y-auto">
        {sidebarItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path === "/dashboard/credit-readiness" ? `${item.path}${location.search}` : item.path}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors",
                isActive 
                  ? "bg-primary text-primary-foreground" 
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <item.icon className="w-4 h-4 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="truncate">{item.label}</div>
                {item.subtitle && (
                  <div className="text-xs opacity-70 truncate">{item.subtitle}</div>
                )}
              </div>
            </Link>
          );
        })}
        
        {/* Mobile-only sign out inside the menu list; the sheet has no room at
            the footer that is not also a nav scroll away. */}
        <button
          onClick={handleSignOut}
          className="md:hidden flex items-center gap-3 px-3 py-2 rounded-lg text-sm w-full text-destructive hover:bg-destructive/10 transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          Log Out
        </button>

        {/* Admin Panel - Only visible to admin users */}
        {isAdmin && (
          <Link
            to="/admin"
            className={cn(
              "flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors",
              location.pathname.startsWith("/admin")
                ? "bg-primary text-primary-foreground" 
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Shield className="w-4 h-4 shrink-0" />
            <span>Admin Panel</span>
          </Link>
        )}
      </nav>

      <div className="p-2 border-t border-border shrink-0 hidden md:block">
        <button
          onClick={handleSignOut}
          className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive w-full transition-colors"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </aside>
  );
}