import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { 
  Check, 
  ArrowRight,
  Loader2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import Header from "@/components/Header";
import { cn } from "@/lib/utils";
import { Footer } from "@/components/ui/Footer";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTrackedPaystackPayment } from "@/hooks/useTrackedPaystackPayment";
import { useToast } from "@/hooks/use-toast";
import { useCurrency } from "@/contexts/CurrencyContext";
import { PaymentMethodPicker } from "@/components/PaymentMethodPicker";
import {
  FLUTTERWAVE_PUBLIC_KEY,
  openFlutterwaveCheckout,
  verifyPaymentWithGateway,
  type PaymentGateway,
} from "@/lib/flutterwave";
import {
  PLAN_PRICING,
  PROCESSING_FEE_NOTE,
  checkoutTotal,
  creditPackPrice,
  formatSavings,
  toMinorUnits,
  type SubscriptionPlanKey,
} from "@/lib/pricing";

const PAYSTACK_PUBLIC_KEY = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string;

interface CreditPack {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: number;
  price_usd: number | null;
  validity_days: number;
  sort_order: number;
}

const fadeInUp = {
  initial: { opacity: 0, y: 30 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5 }
};

const staggerContainer = {
  animate: {
    transition: {
      staggerChildren: 0.1
    }
  }
};

const Pricing = () => {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { currency, format } = useCurrency();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [creditPacks, setCreditPacks] = useState<CreditPack[]>([]);
  const [packsLoading, setPacksLoading] = useState(true);
  const [b2bProcessing, setB2bProcessing] = useState(false);
  const [gateway, setGateway] = useState<PaymentGateway>("paystack");
  const [pricingSectionOrder, setPricingSectionOrder] = useState<"premium_first" | "payg_first">("premium_first");

  // Carry the Bookmaker return target through the purchase flow so the member
  // lands back on the ebook they were writing once credits are active.
  const returnBookId = searchParams.get("book");
  const returnParams = new URLSearchParams();
  if (searchParams.get("from")) returnParams.set("from", searchParams.get("from")!);
  if (returnBookId) returnParams.set("book", returnBookId);
  const returnSuffix = returnParams.toString() ? `?${returnParams.toString()}` : "";
  const packsHref = `/auditor/packs${returnSuffix}`;
  const subscribeHref = (plan: string) => {
    const params = new URLSearchParams(returnParams);
    params.set("plan", plan);
    return `/subscribe?${params.toString()}`;
  };
  const bookmakerHref = returnBookId ? `/bookmaker/create?book=${encodeURIComponent(returnBookId)}` : null;

  const planPrice = (key: SubscriptionPlanKey) =>
    currency === "USD" ? PLAN_PRICING[key].usd : PLAN_PRICING[key].ngn;
  const planSavings = (key: SubscriptionPlanKey) =>
    formatSavings(PLAN_PRICING[key], currency);

  // NGN keeps its 7.5% VAT; USD is charged exactly as listed. Both show the
  // processing-fee note so the checkout total never comes as a surprise.
  const feeNote = (
    <div className="space-y-0.5">
      {currency === "NGN" && (
        <div className="text-xs text-muted-foreground">+ 7.5% VAT at checkout</div>
      )}
      <div className="text-xs text-muted-foreground">{PROCESSING_FEE_NOTE}</div>
    </div>
  );

  useEffect(() => {
    const fetchPacks = async () => {
      try {
        const { data, error } = await supabase
          .from("audit_credit_packs")
          .select("id,name,description,credits,price,price_usd,validity_days,sort_order")
          .order("sort_order");
        if (error) throw error;
        setCreditPacks((data ?? []) as CreditPack[]);
      } catch (err) {
        console.error("Failed to fetch credit packs:", err);
      } finally {
        setPacksLoading(false);
      }
    };
    fetchPacks();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchPricingOrder = async () => {
      const { data, error } = await supabase
        .from("system_settings")
        .select("value")
        .eq("key", "pricing_section_order")
        .maybeSingle();
      if (error) {
        console.error("Failed to load pricing section order:", error);
        return;
      }
      if (!cancelled && data?.value === "payg_first") setPricingSectionOrder("payg_first");
    };
    void fetchPricingOrder();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── B2B Paystack ───────────────────────────────────────────────────────────
  const paystackHookConfig = {
    publicKey: PAYSTACK_PUBLIC_KEY,
    email: profile?.email ?? user?.email ?? "",
    currency,
  };
  const initializePayment = useTrackedPaystackPayment(paystackHookConfig);

  const activateB2B = async (
    reference: string,
    chosenGateway: PaymentGateway,
    transactionId?: string,
  ) => {
    try {
      // Activation is server-verified: the edge function confirms the charge
      // with the chosen gateway and reads the plan from recorded metadata.
      await verifyPaymentWithGateway(chosenGateway, reference, transactionId);
      toast({ title: "B2B Subscription Activated!", description: "Your B2B plan is now active." });
      if (bookmakerHref) navigate(bookmakerHref);
    } catch (err) {
      toast({ title: "Activation Pending", description: "Payment received. We're confirming automatically…", variant: "destructive" });
    } finally {
      setB2bProcessing(false);
    }
  };

  const handleB2BPayment = async () => {
    if (!user) {
      toast({ title: "Login Required", description: "Please log in to continue.", variant: "destructive" });
      return;
    }
    setB2bProcessing(true);
    const reference = `INV-B2B-${user.id.slice(0, 8)}-${Date.now()}`;
    const amount = planPrice("b2b_quarterly");
    const total = checkoutTotal(amount, currency);
    const amountKobo = toMinorUnits(total);
    const metadata = {
      payment_type: "subscription",
      user_id: user.id,
      plan_type: "b2b_quarterly",
      currency,
      expected_amount: total,
    };

    if (gateway === "flutterwave") {
      try {
        await openFlutterwaveCheckout({
          publicKey: FLUTTERWAVE_PUBLIC_KEY ?? "",
          txRef: reference,
          amount: total,
          currency,
          email: profile?.email ?? user?.email ?? "",
          name: profile?.full_name ?? undefined,
          phone: profile?.phone ?? undefined,
          title: "Investours B2B Subscription",
          description: "B2B Plan (12 months)",
          meta: metadata,
          onSuccess: (response) => {
            void activateB2B(
              response.tx_ref ?? reference,
              "flutterwave",
              response.transaction_id != null ? String(response.transaction_id) : undefined,
            );
          },
          onClose: () => {
            setB2bProcessing(false);
            toast({ title: "Payment Cancelled", description: "You closed the payment window." });
          },
        });
      } catch (err) {
        setB2bProcessing(false);
        toast({
          title: "Could not open Flutterwave",
          description: err instanceof Error ? err.message : "Please try again.",
          variant: "destructive",
        });
      }
      return;
    }

    initializePayment({
      config: {
        reference,
        amount: amountKobo,
        email: profile?.email ?? user?.email ?? "",
        metadata: {
          ...metadata,
          custom_fields: [
            { display_name: "Plan", variable_name: "plan_type", value: "b2b_quarterly" },
            { display_name: "User ID", variable_name: "user_id", value: user.id },
          ],
        },
      },
      onSuccess: (transaction) => {
        void activateB2B(transaction.reference ?? reference, "paystack");
      },
      onClose: () => {
        setB2bProcessing(false);
        toast({ title: "Payment Cancelled", description: "You closed the payment window." });
      },
    });
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      
      {/* Hero Section */}
      <section className="pt-24 md:pt-32 pb-16 gradient-hero relative overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-40 -right-40 w-80 h-80 bg-primary/5 rounded-full blur-3xl" />
          <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-accent/5 rounded-full blur-3xl" />
        </div>
        
        <div className="container mx-auto px-4 relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="text-center max-w-3xl mx-auto"
          >
            <h1 className="text-3xl md:text-4xl lg:text-5xl font-bold text-foreground mb-4">
              Investours Pricing
            </h1>
            <p className="text-xl md:text-2xl text-muted-foreground mb-2">
              Build Smarter. Earn Better. Stay Financially Safe.
            </p>
            <p className="text-lg text-muted-foreground">
              Choose the plan that fits your goals.
            </p>
          </motion.div>
        </div>
      </section>

      {/* Individual & Business Plans */}
      <section className="py-16 md:py-24">
        <div className="container mx-auto px-4">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-12"
          >
            <h2 className="text-2xl md:text-3xl font-bold text-foreground mb-2">
              Individual & Business Plans
            </h2>
            <p className="text-muted-foreground">
              Use Platform Credit Packs (pay-as-you-go) for on-demand AI solutions,
              or upgrade to Premium for unlimited access to all tools, mentorship, and opportunities.
            </p>
          </motion.div>

          <motion.div
            variants={staggerContainer}
            initial="initial"
            whileInView="animate"
            viewport={{ once: true }}
            className="grid md:grid-cols-2 gap-8 max-w-5xl mx-auto"
          >
            {/* Premium Plan */}
            <motion.div
              variants={fadeInUp}
              className={pricingSectionOrder === "premium_first" ? "order-1" : "order-2"}
            >
              <Card variant="elevated" className="h-full border-2 border-primary shadow-xl relative overflow-hidden">
                <div className="absolute top-0 right-0 bg-primary text-primary-foreground px-4 py-1 text-sm font-semibold rounded-bl-lg">
                  RECOMMENDED
                </div>
                <CardHeader className="text-center pb-4 pt-8">
                  <CardTitle className="text-2xl font-bold text-primary">Premium Plan</CardTitle>
                  <CardDescription className="text-base">
                    For users ready to unlock full AI tools and opportunities.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Pricing Options */}
                  <div className="space-y-3">
                    <div className="bg-primary/10 rounded-lg p-4 border border-primary/20">
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="text-sm font-medium">1-Month Plan</span>
                        <div className="text-right">
                          <span className="text-2xl font-bold text-foreground">{format(planPrice("monthly"))}</span>
                          {feeNote}
                          <div className="text-xs text-primary font-medium">4 ebooks included</div>
                        </div>
                      </div>
                      <Link to={subscribeHref("premium-monthly")}>
                        <Button variant="default" className="w-full" size="sm">
                          Upgrade Now
                        </Button>
                      </Link>
                    </div>

                    <div className="bg-accent/10 rounded-lg p-4 border-2 border-accent/30 relative">
                      <Badge className="absolute -top-2 -right-2 bg-accent text-accent-foreground">
                        {planSavings("quarterly")}
                      </Badge>
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="text-sm font-medium">3-Month Plan</span>
                        <div className="text-right">
                          <span className="text-2xl font-bold text-foreground">{format(planPrice("quarterly"))}</span>
                          {feeNote}
                          <div className="text-xs text-primary font-medium">8 ebooks included</div>
                        </div>
                      </div>
                      <Link to={subscribeHref("premium-quarterly")}>
                        <Button variant="accent" className="w-full" size="sm">
                          Upgrade Now
                        </Button>
                      </Link>
                    </div>

                    <div className="bg-accent/10 rounded-lg p-4 border-2 border-accent/30 relative">
                      <Badge className="absolute -top-2 -right-2 bg-accent text-accent-foreground">
                        {planSavings("biennial")}
                      </Badge>
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="text-sm font-medium">6-Month Plan</span>
                        <div className="text-right">
                          <span className="text-2xl font-bold text-foreground">{format(planPrice("biennial"))}</span>
                          {feeNote}
                          <div className="text-xs text-primary font-medium">16 ebooks included</div>
                        </div>
                      </div>
                      <Link to={subscribeHref("premium-biennial")}>
                        <Button variant="accent" className="w-full" size="sm">
                          Upgrade Now
                        </Button>
                      </Link>
                    </div>

                    <div className="bg-investours-gold/10 rounded-lg p-4 border-2 border-investours-gold/30 relative">
                      <Badge className="absolute -top-2 -right-2 bg-investours-gold text-foreground">
                        {planSavings("annual")}
                      </Badge>
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="text-sm font-medium">12-Month Plan</span>
                        <div className="text-right">
                          <span className="text-2xl font-bold text-foreground">{format(planPrice("annual"))}</span>
                          {feeNote}
                          <div className="text-xs text-primary font-medium">32 ebooks included</div>
                        </div>
                      </div>
                      <Link to={subscribeHref("premium-annual")}>
                        <Button variant="default" className="w-full bg-investours-gold hover:bg-investours-gold/90 text-foreground" size="sm">
                          Upgrade Now
                        </Button>
                      </Link>
                    </div>

                    <div className="bg-primary/10 rounded-lg p-4 border-2 border-primary/30 relative">
                      <Badge className="absolute -top-2 -right-2 bg-primary text-primary-foreground">
                        Best for Teams
                      </Badge>
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="text-sm font-medium">B2B Subscription</span>
                        <div className="text-right">
                          <span className="text-2xl font-bold text-foreground">{format(planPrice("b2b_quarterly"))}</span>
                          {feeNote}
                          <div className="text-xs text-primary font-medium">Unlimited ebooks for your team</div>
                        </div>
                      </div>
                      <PaymentMethodPicker
                        value={gateway}
                        onChange={setGateway}
                        disabled={b2bProcessing}
                        className="mb-3"
                      />
                      <Button
                        variant="default"
                        className="w-full"
                        size="sm"
                        onClick={() => void handleB2BPayment()}
                        disabled={b2bProcessing}
                      >
                        {b2bProcessing ? (
                          <>
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                            Processing…
                          </>
                        ) : (
                          "Upgrade Now"
                        )}
                      </Button>
                    </div>
                  </div>

                  {/* Features */}
                  <div className="border-t border-border pt-4">
                    <p className="text-sm font-semibold mb-3">All Platform Credit Pack features, plus:</p>
                    <ul className="space-y-2">
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Unlimited AI Business Plan Generator Usage</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Download Business Plans (PDF)</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Save Business Plan History</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Unlimited AI Financial Tutor Access</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Unlimited Deep Scam Analysis</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Premium Learning &amp; Mentorship Content</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Additional Support</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Investours Growth Partner (IGP) Benefits (Lower Withdrawal Fees)</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                        <span className="text-sm">Early Access to Licensed Investment &amp; Microinsurance Partners (As Available)</span>
                      </li>
                    </ul>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            {/* Platform Credit Packs */}
            <motion.div
              variants={fadeInUp}
              className={pricingSectionOrder === "payg_first" ? "order-1" : "order-2"}
            >
              <Card variant="elevated" className="h-full border-2 border-border/50">
                <CardHeader className="text-center pb-4">
                  <CardTitle className="text-2xl font-bold">Platform Credit Packs</CardTitle>
                  <CardDescription className="text-base">
                    Pay-as-you-go credits for on-demand AI solutions.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-3">
                    {packsLoading ? (
                      <div className="flex justify-center py-8">
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      </div>
                    ) : (
                      creditPacks.map((pack) => {
                        const isAnnual = pack.name.toLowerCase().includes("annual");
                        const isStandard = pack.name.toLowerCase().includes("standard");
                        return (
                          <div
                            key={pack.id}
                            className={`rounded-lg p-4 border-2 relative ${
                              isAnnual
                                ? "bg-investours-gold/10 border-investours-gold/30"
                                : isStandard
                                ? "bg-accent/10 border-accent/30"
                                : "bg-primary/10 border-primary/20"
                            }`}
                          >
                            {isAnnual && (
                              <Badge className="absolute -top-2 -right-2 bg-investours-gold text-foreground">
                                Best Value
                              </Badge>
                            )}
                            <div className="flex items-baseline justify-between mb-2">
                              <span className="text-sm font-medium">
                                {pack.name.toLowerCase().includes("starter")
                                  ? "Starter Credit Pack"
                                  : pack.name.toLowerCase().includes("standard")
                                  ? "Standard Credit Pack"
                                  : "Annual Credit Pack"}
                              </span>
                              <div className="text-right">
                                <span className="text-xl font-bold text-foreground">{format(creditPackPrice(pack, currency))}</span>
                                <span className="text-sm text-muted-foreground"> one-time</span>
                              </div>
                            </div>
                            <div className="text-xs text-muted-foreground mb-1">
                              {pack.credits} Platform Credits · Valid {pack.validity_days} Days
                            </div>
                            {currency === "NGN" && (
                              <div className="text-xs text-muted-foreground mb-1">+ 7.5% VAT at checkout</div>
                            )}
                            <div className="text-xs text-muted-foreground mb-3">{PROCESSING_FEE_NOTE}</div>
                            <Link to={packsHref}>
                              <Button
                                variant={isAnnual ? "default" : isStandard ? "accent" : "default"}
                                className={`w-full ${isAnnual ? "bg-investours-gold hover:bg-investours-gold/90 text-foreground" : ""}`}
                                size="sm"
                              >
                                Get Credit Pack
                              </Button>
                            </Link>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <ul className="space-y-2 pt-2">
                    <li className="flex items-start gap-2">
                      <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                      <span className="text-sm">Spend credits on AI Financial Audits, Scam Detector scans, Bookmaker ebooks &amp; audiobook narration</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                      <span className="text-sm">Financial Health Scores &amp; leakage detection</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                      <span className="text-sm">Recovery opportunity recommendations</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                      <span className="text-sm">No automatic renewal — pay only for what you use</span>
                    </li>
                  </ul>
                  <Link to={packsHref} className="block mt-4">
                    <Button variant="outline" className="w-full" size="lg">
                      Get Started with Credits
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </Button>
                  </Link>
                  <p className="mt-3 text-center text-xs text-muted-foreground">
                    Writing an ebook? Credits from this pack also work in{" "}
                    <Link to="/bookmaker" className="font-medium text-primary hover:underline">
                      Bookmaker by Investours
                    </Link>
                    .
                  </p>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        </div>
        <p className="mt-8 text-center text-xs text-muted-foreground">
          Plan allowances cover ebook creation only. Audiobook narration is paid with platform credits from a credit pack.
        </p>
      </section>

      <Footer />
    </div>
  );
};

export default Pricing;