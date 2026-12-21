import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, Crown, Loader2, Megaphone, ShieldCheck, Tag } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/contexts/CurrencyContext";
import { useToast } from "@/hooks/use-toast";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { verifyPaymentWithGateway, type PaymentGateway } from "@/lib/flutterwave";
import {
  FRANCHISE_PLANS,
  formatKudiMoney,
  franchiseAdAllowance,
  franchisePrice,
  type FranchisePlan,
  type FranchisePlanCode,
} from "@/lib/kudiplace";
import { createFranchiseOrder, validateFranchisePromo } from "@/lib/kudiplaceApi";
import { PaystackPayButton } from "@/components/kudiplace/PaystackPayButton";

interface FranchiseOrderResult {
  free: boolean;
  reference: string;
  amount_kobo: number;
  payable_amount: number;
  discount_amount: number;
  vat_amount: number;
  amount: number;
  plan_name: string;
}

export function FranchisePlansSection() {
  const { user, profile, refreshProfile } = useAuth();
  const { currency } = useCurrency();
  const { toast } = useToast();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const type = currency === "USD" ? "USD" : "NGN";
  const referralCode = searchParams.get("ref") ?? "";

  const [selected, setSelected] = useState<FranchisePlan | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discount: number;
    id: string;
    fixedPriceNgn: number | null;
  } | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [orderBusy, setOrderBusy] = useState(false);
  const [order, setOrder] = useState<FranchiseOrderResult | null>(null);
  const [activating, setActivating] = useState(false);

  const price = selected ? franchisePrice(selected, type) : 0;
  const discount =
    appliedPromo && selected
      ? appliedPromo.fixedPriceNgn !== null && type === "NGN"
        ? Math.max(price - appliedPromo.fixedPriceNgn, 0)
        : Math.round(price * appliedPromo.discount) / 100
      : 0;
  const base = order
    ? Math.max(Number(order.amount) - Number(order.discount_amount), 0)
    : appliedPromo && appliedPromo.fixedPriceNgn !== null && type === "NGN"
      ? Math.min(price, appliedPromo.fixedPriceNgn)
      : Math.max(price - discount, 0);
  const vat = type === "NGN" ? Math.round(base * 0.075 * 100) / 100 : 0;
  const payable = order ? Number(order.payable_amount) : Math.round((base + vat) * 100) / 100;

  const openPlan = (plan: FranchisePlan) => {
    setSelected(plan);
    setPromoInput("");
    setAppliedPromo(null);
    setOrder(null);
  };

  const applyPromo = async () => {
    if (!selected || !user) {
      toast({ title: "Sign in to apply a promo code", variant: "destructive" });
      return;
    }
    if (!promoInput.trim()) return;
    setPromoBusy(true);
    try {
      const result = await validateFranchisePromo(promoInput.trim().toUpperCase(), selected.code, user.id);
      if (result.valid) {
        setAppliedPromo({
          code: promoInput.trim().toUpperCase(),
          discount: Number(result.discount_percentage ?? 0),
          id: String(result.promo_code_id ?? ""),
          fixedPriceNgn:
            result.fixed_price_ngn != null ? Number(result.fixed_price_ngn) : null,
        });
        toast({
          title: "Promo code applied",
          description:
            type === "NGN" && result.fixed_price_ngn != null
              ? `Promo price: ${formatKudiMoney(Number(result.fixed_price_ngn), "NGN")} before VAT.`
              : `${result.discount_percentage}% off ${selected.name}.`,
        });
      } else {
        toast({ title: "Invalid promo code", description: result.message, variant: "destructive" });
      }
    } catch (error) {
      toast({
        title: "Could not check promo code",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPromoBusy(false);
    }
  };

  const startCheckout = async () => {
    if (!selected) return;
    if (!user) {
      navigate(`/auth?mode=login&redirect=${encodeURIComponent("/kudiplace?plan=" + selected.code)}`);
      return;
    }
    setOrderBusy(true);
    try {
      const result = await createFranchiseOrder({
        planCode: selected.code as FranchisePlanCode,
        promoCode: appliedPromo?.code ?? null,
        currency: type,
        referralCode: referralCode || null,
      });
      if (!result?.success) throw new Error("Could not create the franchise order.");
      const typed = result as unknown as FranchiseOrderResult;
      if (typed.free) {
        await refreshProfile();
        toast({
          title: "Franchise activated!",
          description: `${typed.plan_name} is now active with a 100% promo code.`,
        });
        setSelected(null);
        setOrder(null);
        return;
      }
      setOrder(typed);
    } catch (error) {
      toast({
        title: "Could not start checkout",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setOrderBusy(false);
    }
  };

  const confirmPayment = async (
    reference: string,
    gateway: PaymentGateway,
    transactionId?: string,
  ) => {
    setActivating(true);
    try {
      await verifyPaymentWithGateway(gateway, reference, transactionId);
      await refreshProfile();
      toast({ title: "Franchise activated!", description: `${selected?.name} is now active for 12 months.` });
      setSelected(null);
      setOrder(null);
    } catch (error) {
      toast({
        title: "Activation pending",
        description:
          error instanceof Error
            ? error.message
            : "Payment received. Activation will complete automatically.",
        variant: "destructive",
      });
    } finally {
      setActivating(false);
    }
  };

  const promoNote = useMemo(
    () =>
      appliedPromo
        ? appliedPromo.fixedPriceNgn !== null && type === "NGN"
          ? `${appliedPromo.code} · fixed promo price`
          : `${appliedPromo.code} · ${appliedPromo.discount}% off`
        : "",
    [appliedPromo, type],
  );

  return (
    <section id="franchise-plans" className="space-y-6">
      <div className="text-center">
        <Badge variant="outline" className="mb-3 gap-1">
          <Crown className="h-3 w-3 text-primary" /> Franchise Plans
        </Badge>
        <h2 className="text-2xl font-bold md:text-3xl">KudiPlace Franchise Plans</h2>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-muted-foreground">
          No product to create? Choose a franchise plan. Your personal store automatically
          carries marketplace products that match your plan. New listings use a default{" "}
          {Math.round(rates.franchiseDefaultMargin * 100)}% sales margin; active franchisees can set
          product-specific margins. Plans run for 12 months.
        </p>
      </div>
      {ratesError ? (
        <p role="status" className="text-center text-sm text-destructive">
          Current commission rates could not be verified; displayed estimates may be outdated.
        </p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {FRANCHISE_PLANS.map((plan) => {
          const planPrice = franchisePrice(plan, type);
          const allowance = franchiseAdAllowance(plan, type);
          return (
            <Card key={plan.code} className="flex flex-col border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-lg">
                  {plan.name}
                  <Badge variant="secondary">{Math.round(rates.franchiseDefaultMargin * 100)}% sales margin</Badge>
                </CardTitle>
                <CardDescription>{plan.includes}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-4">
                <div>
                  <p className="text-3xl font-bold text-primary">{formatKudiMoney(planPrice, type)}</p>
                  <p className="text-xs text-muted-foreground">for 12 months</p>
                  {type === "NGN" ? (
                    <p className="mt-1 text-xs text-muted-foreground">+ 7.5% VAT at checkout</p>
                  ) : null}
                </div>
                <ul className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{plan.includes}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{Math.round(rates.franchiseDefaultMargin * 100)}% sales margin on sales</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Tag className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>
                      Direct affiliate commission ({Math.round(rates.franchiseAffiliateCommission * 100)}%):{" "}
                      {formatKudiMoney(planPrice * rates.franchiseAffiliateCommission, type)}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Tag className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>
                      Sub-affiliate commission ({Math.round(rates.franchiseSubAffiliateCommission * 100)}%):{" "}
                      {formatKudiMoney(planPrice * rates.franchiseSubAffiliateCommission, type)}
                    </span>
                  </li>
                  <li>
                    <div className="rounded-xl border-2 border-amber-400/70 bg-gradient-to-br from-amber-50 to-yellow-100/70 p-4 shadow-md dark:from-amber-950/40 dark:to-yellow-950/20">
                      <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                        <Megaphone className="h-5 w-5 shrink-0" />
                        <span className="text-xs font-bold uppercase tracking-wider">
                          Monthly ad allowance
                        </span>
                      </div>
                      <p className="mt-2 text-2xl font-extrabold text-amber-950 dark:text-amber-100">
                        {formatKudiMoney(allowance, type)}
                        <span className="ml-1 text-sm font-semibold">/ month</span>
                      </p>
                      <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                        For 12 months
                      </p>
                    </div>
                  </li>
                  {plan.code === "complete" ? (
                    <li className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span>Eligible for 60% Special Protection (Terms &amp; Conditions apply)</span>
                    </li>
                  ) : null}
                </ul>
                <Button className="mt-auto w-full" onClick={() => openPlan(plan)}>
                  Get {plan.name}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) { setSelected(null); setOrder(null); } }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{selected?.name}</DialogTitle>
            <DialogDescription>
              Activate your franchise for 12 months. Your store gets matching products at once.
            </DialogDescription>
          </DialogHeader>

          {selected ? (
            <div className="space-y-4">
              <div className="space-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Plan price</span>
                  <span>{formatKudiMoney(Number(order?.amount ?? price), type)}</span>
                </div>
                {(appliedPromo || (order && order.discount_amount > 0)) ? (
                  <div className="flex justify-between text-green-700">
                    <span>Promo discount {promoNote}</span>
                    <span>-{formatKudiMoney(Number(order?.discount_amount ?? discount), type)}</span>
                  </div>
                ) : null}
                {type === "NGN" ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">VAT (7.5%)</span>
                    <span>{formatKudiMoney(Number(order?.vat_amount ?? vat), type)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t pt-2 font-bold">
                  <span>Total payable</span>
                  <span className="text-primary">{formatKudiMoney(payable, type)}</span>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Monthly ad allowance</span>
                  <span>{formatKudiMoney(franchiseAdAllowance(selected, type), type)}</span>
                </div>
              </div>

              {!order ? (
                <div className="space-y-2">
                  <Label htmlFor="franchise-promo">Promo code (optional)</Label>
                  <div className="flex gap-2">
                    <Input
                      id="franchise-promo"
                      placeholder="Enter promo code"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      disabled={Boolean(appliedPromo) || promoBusy}
                    />
                    {appliedPromo ? (
                      <Button variant="outline" onClick={() => { setAppliedPromo(null); setPromoInput(""); }}>
                        Remove
                      </Button>
                    ) : (
                      <Button variant="outline" onClick={applyPromo} disabled={promoBusy || !promoInput.trim()}>
                        {promoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}

              {order ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Choose Paystack or Flutterwave and complete payment to activate {selected.name}.
                  </p>
                  <PaystackPayButton
                    email={profile?.email ?? user?.email ?? ""}
                    amountKobo={Number(order.amount_kobo)}
                    currency={type}
                    reference={order.reference}
                    label={`Pay ${formatKudiMoney(payable, type)}`}
                    className="w-full"
                    title="KudiPlace Franchise"
                    description={selected.name}
                    customerName={profile?.full_name ?? undefined}
                    customerPhone={profile?.phone ?? undefined}
                    metadata={{
                      user_id: user?.id ?? "",
                      payment_type: "franchise",
                      plan_code: selected.code,
                      currency: type,
                      order_id: order.reference,
                    }}
                    onSuccess={confirmPayment}
                    onClose={() => toast({ title: "Payment cancelled", description: "You closed the payment window." })}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => { setSelected(null); setOrder(null); }} disabled={orderBusy || activating}>
              Cancel
            </Button>
            {!order ? (
              <Button onClick={startCheckout} disabled={orderBusy}>
                {orderBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {user ? "Continue" : "Sign in to continue"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export default FranchisePlansSection;
