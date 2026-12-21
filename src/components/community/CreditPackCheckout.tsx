import { useCallback, useEffect, useState } from "react";
import { useTrackedPaystackPayment } from "@/hooks/useTrackedPaystackPayment";
import { CheckCircle2, Coins, Loader2, ShieldCheck, Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useCurrency } from "@/contexts/CurrencyContext";
import {
  PROCESSING_FEE_NOTE,
  checkoutTotal,
  creditPackPrice,
  formatMoney,
  roundMoney,
  toMinorUnits,
} from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { PaymentMethodPicker } from "@/components/PaymentMethodPicker";
import {
  FLUTTERWAVE_PUBLIC_KEY,
  openFlutterwaveCheckout,
  verifyPaymentWithGateway,
  type PaymentGateway,
} from "@/lib/flutterwave";

const PAYSTACK_PUBLIC_KEY = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string;

interface CreditPack {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: number;
  price_usd: number | null;
  validity_days: number;
  sort_order: number | null;
}

/** Voting allowance per pack tier, mirroring voting_power_tiers. */
const PACK_VOTES: Record<string, number> = {
  starter: 1,
  standard: 2,
  annual: 3,
};

const votesForPack = (name: string) => {
  const key = Object.keys(PACK_VOTES).find((k) => name.toLowerCase().includes(k));
  return key ? PACK_VOTES[key] : 0;
};

interface CreditPackCheckoutProps {
  onPurchased: () => void;
  onCancel: () => void;
}

/**
 * Buys a platform credit pack without leaving the page.
 *
 * Mirrors the flow on AuditorPacks so there is one behaviour, not two: reserve
 * an order, charge the card through Paystack, then activate. The client's
 * activation call can lose the race with the webhook, so a failure falls back to
 * polling for the order to become active rather than telling the user their
 * payment did not land.
 */
export function CreditPackCheckout({ onPurchased, onCancel }: CreditPackCheckoutProps) {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { currency } = useCurrency();
  const [packs, setPacks] = useState<CreditPack[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [gateway, setGateway] = useState<PaymentGateway>("paystack");
  const [promoCode, setPromoCode] = useState("");
  const [promoLoading, setPromoLoading] = useState(false);
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    promo_code_id: string;
    discount_percentage: number;
    credit_pack_id: string | null;
    credit_pack_name: string | null;
  } | null>(null);

  const discountFor = (price: number) =>
    appliedPromo
      ? roundMoney((price * appliedPromo.discount_percentage) / 100, currency)
      : 0;
  const priceAfterPromo = (price: number) =>
    roundMoney(Math.max(price - discountFor(price), 0), currency);

  const applyPromo = async () => {
    const code = promoCode.trim().toUpperCase();
    if (!code || !user) return;
    setPromoLoading(true);
    try {
      const { data, error } = await supabase.rpc("validate_credit_promo_code", {
        p_code: code,
        p_user_id: user.id,
      });
      if (error) throw error;
      const result = data as {
        valid: boolean;
        message?: string;
        discount_percentage?: number;
        promo_code_id?: string;
        credit_pack_id?: string | null;
        credit_pack_name?: string | null;
      };
      if (result.valid && result.promo_code_id) {
        setAppliedPromo({
          code,
          promo_code_id: result.promo_code_id,
          discount_percentage: Number(result.discount_percentage ?? 0),
          credit_pack_id: result.credit_pack_id ?? null,
          credit_pack_name: result.credit_pack_name ?? null,
        });
        toast({
          title: "Promo code applied",
          description: result.credit_pack_name
            ? `${result.discount_percentage}% off the ${result.credit_pack_name} pack.`
            : `${result.discount_percentage}% off any credit pack.`,
        });
      } else {
        toast({
          title: "Invalid promo code",
          description: result.message ?? "This code cannot be used for credit packs.",
          variant: "destructive",
        });
      }
    } catch (err) {
      toast({
        title: "Could not check the code",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPromoLoading(false);
    }
  };

  const removePromo = () => {
    setAppliedPromo(null);
    setPromoCode("");
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("audit_credit_packs")
          .select("id,name,description,credits,price,price_usd,validity_days,sort_order")
          .eq("is_active", true)
          .order("sort_order");
        if (error) throw error;
        if (!cancelled) setPacks((data ?? []) as CreditPack[]);
      } catch (err) {
        console.error("Failed to load packs:", err);
        if (!cancelled) {
          toast({
            title: "Could not load packs",
            description: "Please try again in a moment.",
            variant: "destructive",
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Poll the order until the webhook has activated it. */
  const waitForActivation = useCallback(async (reference: string): Promise<boolean> => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const { data } = await supabase
        .from("user_credit_packs")
        .select("status")
        .eq("reference", reference)
        .maybeSingle();
      if (data && data.status === "active") return true;
      await new Promise((r) => setTimeout(r, 2500));
    }
    return false;
  }, []);

  const activate = useCallback(
    async (
      reference: string,
      _amountKobo: number,
      chosenGateway: PaymentGateway = "paystack",
      transactionId?: string,
    ) => {
      if (!user) return;
      setActivating(true);
      try {
        // Activation is service-role only; the edge function verifies the
        // charge with the chosen gateway, so a fabricated reference cannot
        // mint free credits or free voting power.
        await verifyPaymentWithGateway(chosenGateway, reference, transactionId);

        toast({
          title: "Credit pack activated",
          description: "Your credits are ready, and your voting power is live.",
        });
        onPurchased();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Activation failed.";
        // An order the webhook already processed is not an error to show.
        if (/not found|could not find|already/i.test(msg)) {
          onPurchased();
          return;
        }
        toast({
          title: "Confirming your payment",
          description: "Payment received — your credits are being activated.",
        });
        if (await waitForActivation(reference)) {
          toast({ title: "Credit pack activated", description: "Your credits are ready." });
          onPurchased();
        } else {
          toast({
            title: "Activation pending",
            description: "Your payment went through and will be activated shortly.",
            variant: "destructive",
          });
        }
      } finally {
        setActivating(false);
      }
    },
    [user, toast, onPurchased, waitForActivation],
  );

  const paystackConfig = {
    publicKey: PAYSTACK_PUBLIC_KEY,
    email: profile?.email ?? user?.email ?? "",
    currency,
  };
  const initializePayment = useTrackedPaystackPayment(paystackConfig);

  const packPrice = (pack: CreditPack) => creditPackPrice(pack, currency);

  const purchase = async (pack: CreditPack) => {
    if (!user) {
      toast({ title: "Login Required", description: "Please log in to continue.", variant: "destructive" });
      return;
    }
    if (appliedPromo?.credit_pack_id && appliedPromo.credit_pack_id !== pack.id) {
      toast({
        title: "Promo code does not apply",
        description: `This code is for the ${appliedPromo.credit_pack_name ?? "selected"} pack.`,
        variant: "destructive",
      });
      return;
    }
    setPurchasing(pack.id);
    try {
      const { data, error } = await supabase.rpc("purchase_audit_pack", {
        p_pack_id: pack.id,
        p_promo_code_id: appliedPromo?.promo_code_id ?? null,
        p_currency: currency,
      });
      if (error) throw error;
      const result = data as {
        success: boolean; message?: string; reference?: string;
        amount?: number; pack_name?: string; free?: boolean; currency?: string;
      };
      if (!result?.success) throw new Error(result?.message || "Could not start the purchase.");

      if (result.free) {
        toast({
          title: "Credit pack activated",
          description: "Your promo code covered the full price, so the credits are ready.",
        });
        onPurchased();
        return;
      }

      const reference = result.reference ?? "";
      const orderCurrency = result.currency === "USD" ? "USD" : currency;
      const amount = result.amount ?? priceAfterPromo(packPrice(pack));
      const packName = result.pack_name ?? pack.name;
      // NGN adds VAT on top; USD is charged exactly as listed.
      const totalWithVat = checkoutTotal(amount, orderCurrency);
      const amountMinor = toMinorUnits(totalWithVat);

      if (gateway === "flutterwave") {
        await openFlutterwaveCheckout({
          publicKey: FLUTTERWAVE_PUBLIC_KEY ?? "",
          txRef: reference,
          amount: totalWithVat,
          currency: orderCurrency,
          email: profile?.email ?? user?.email ?? "",
          name: profile?.full_name ?? undefined,
          phone: profile?.phone ?? undefined,
          title: "Investours Credit Pack",
          description: packName,
          meta: {
            payment_type: "audit_pack",
            user_id: user.id,
            pack_name: packName,
            currency: orderCurrency,
            expected_amount: totalWithVat,
          },
          onSuccess: (response) => {
            void activate(
              response.tx_ref ?? reference,
              amountMinor,
              "flutterwave",
              response.transaction_id != null ? String(response.transaction_id) : undefined,
            );
          },
          onClose: () =>
            toast({ title: "Payment cancelled", description: "You have not been charged." }),
        });
      } else {
        initializePayment({
          config: {
            reference,
            amount: amountMinor,
            // Repeated from the hook config: react-paystack types the per-call
            // config as Omit<PaystackProps, "publicKey">, so email is required
            // here even though the hook already has it.
            email: profile?.email ?? user?.email ?? "",
            metadata: {
              payment_type: "audit_pack",
              user_id: user.id,
              pack_name: packName,
              currency: orderCurrency,
              expected_amount: totalWithVat,
              custom_fields: [
                { display_name: "Pack", variable_name: "pack_name", value: packName },
                { display_name: "User ID", variable_name: "user_id", value: user.id },
              ],
            },
          },
          onSuccess: (transaction: { reference?: string }) =>
            void activate(transaction.reference ?? reference, amountMinor, "paystack"),
          // react-paystack names the dismiss handler onClose, not onCancel.
          onClose: () =>
            toast({ title: "Payment cancelled", description: "You have not been charged." }),
        });
      }
    } catch (err) {
      toast({
        title: "Could not start the purchase",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPurchasing(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Tag className="h-3.5 w-3.5" /> Promo code
        </p>
        {appliedPromo ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-secondary/40 px-2 py-1.5">
            <span className="text-sm">
              <span className="font-mono font-semibold">{appliedPromo.code}</span>
              <span className="ml-2 text-emerald-600">
                {appliedPromo.discount_percentage}% off
              </span>
              {appliedPromo.credit_pack_name && (
                <span className="ml-2 block text-xs text-muted-foreground">
                  {appliedPromo.credit_pack_name} only
                </span>
              )}
            </span>
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={removePromo}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : (
          <div className="mt-2 flex gap-2">
            <Input
              value={promoCode}
              onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
              placeholder="Enter code"
              className="h-9 font-mono"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void applyPromo();
                }
              }}
            />
            <Button
              variant="outline"
              className="h-9"
              disabled={promoLoading || !promoCode.trim()}
              onClick={() => void applyPromo()}
            >
              {promoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
            </Button>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-border p-3">
        <PaymentMethodPicker
          value={gateway}
          onChange={setGateway}
          disabled={Boolean(purchasing) || activating}
        />
      </div>

      {packs.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No credit packs are available right now.
        </p>
      ) : (
        packs.map((pack) => {
          const votes = votesForPack(pack.name);
          const promoApplies =
            appliedPromo && (!appliedPromo.credit_pack_id || appliedPromo.credit_pack_id === pack.id);
          const busy = purchasing === pack.id || activating;
          return (
            <div
              key={pack.id}
              className={cn(
                "rounded-lg border p-3 transition-colors",
                votes === 3 ? "border-primary/50 bg-primary/5" : "border-border",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <Coins className="w-4 h-4 text-primary" />
                    {pack.name.replace(/Audit/gi, "Credits")}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {pack.credits} credits &middot; valid {pack.validity_days} days
                  </p>
                  {pack.description &&
                    // Pack descriptions are often authored as "X Platform
                    // Credits · Valid Y Days", which duplicates the structured
                    // line below; skip that repeat.
                    !(/credit/i.test(pack.description) && /valid/i.test(pack.description) && /\d/.test(pack.description)) && (
                    <p className="mt-1 text-xs text-muted-foreground">{pack.description.replace(/Audit/gi, "Credits")}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  {appliedPromo && promoApplies ? (
                    <>
                      <p className="text-sm font-semibold">
                        {formatMoney(priceAfterPromo(packPrice(pack)), currency)}{" "}
                        <span className="text-xs font-normal text-muted-foreground line-through">
                          {formatMoney(packPrice(pack), currency)}
                        </span>
                      </p>
                      <p className="text-xs text-emerald-600">
                        Save {formatMoney(discountFor(packPrice(pack)), currency)} (
                        {appliedPromo.discount_percentage}%)
                      </p>
                      {currency === "NGN" && (
                        <p className="text-xs text-muted-foreground">
                          + {formatMoney(roundMoney(priceAfterPromo(packPrice(pack)) * 0.075, "NGN"), "NGN")} VAT (7.5%)
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold">
                        {formatMoney(packPrice(pack), currency)}
                      </p>
                      {currency === "NGN" && (
                        <p className="text-xs text-muted-foreground">
                          + {formatMoney(roundMoney(packPrice(pack) * 0.075, "NGN"), "NGN")} VAT (7.5%)
                        </p>
                      )}
                    </>
                  )}
                  <p className="text-[10px] leading-tight text-muted-foreground">
                    {PROCESSING_FEE_NOTE}
                  </p>
                  {votes > 0 && (
                    <Badge variant="secondary" className="mt-1">
                      {votes} vote{votes === 1 ? "" : "s"}/stage
                    </Badge>
                  )}
                </div>
              </div>
              {appliedPromo && !promoApplies && (
                <p className="mt-2 text-xs text-amber-600">
                  Promo code applies to {appliedPromo.credit_pack_name ?? "another pack"} only.
                </p>
              )}
              <Button
                className="mt-3 w-full"
                disabled={busy || Boolean(appliedPromo && !promoApplies)}
                onClick={() => void purchase(pack)}
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 mr-2" />
                )}
                {purchasing === pack.id ? "Opening payment…" : `Buy ${pack.name.replace(/Audit/gi, "Credits")}`}
              </Button>
            </div>
          );
        })
      )}

      <p className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 w-3.5 h-3.5 shrink-0" />
        Choose Paystack or Flutterwave at checkout. Credits activate automatically,
        and your voting power updates straight away.
      </p>

      <Button variant="ghost" className="w-full" onClick={onCancel}>
        Back
      </Button>
    </div>
  );
}
