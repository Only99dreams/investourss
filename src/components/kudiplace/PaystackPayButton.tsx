import { useState } from "react";
import { useTrackedPaystackPayment } from "@/hooks/useTrackedPaystackPayment";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { PaymentMethodPicker } from "@/components/PaymentMethodPicker";
import {
  FLUTTERWAVE_PUBLIC_KEY,
  openFlutterwaveCheckout,
  type PaymentGateway,
} from "@/lib/flutterwave";

const PAYSTACK_PUBLIC_KEY = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string;

interface PaystackPayButtonProps {
  email: string;
  amountKobo: number;
  currency: "NGN" | "USD";
  reference: string;
  metadata: Record<string, unknown>;
  label: string;
  title?: string;
  description?: string;
  customerName?: string;
  customerPhone?: string;
  className?: string;
  onSuccess: (reference: string, gateway: PaymentGateway, transactionId?: string) => void | Promise<void>;
  onClose?: () => void;
}

/**
 * Payment button for KudiPlace checkout. Users choose Paystack or Flutterwave;
 * both gateways pass the same reference and metadata to server verification.
 */
export function PaystackPayButton({
  email,
  amountKobo,
  currency,
  reference,
  metadata,
  label,
  title,
  description,
  customerName,
  customerPhone,
  className,
  onSuccess,
  onClose,
}: PaystackPayButtonProps) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [gateway, setGateway] = useState<PaymentGateway>("paystack");
  const amountMajor = Math.max(0.01, Math.round(amountKobo) / 100);
  const fullMetadata = {
    ...metadata,
    currency,
    expected_amount: amountMajor,
  };

  const initializePayment = useTrackedPaystackPayment({
    reference,
    email,
    amount: Math.max(1, Math.round(amountKobo)),
    publicKey: PAYSTACK_PUBLIC_KEY,
    currency,
    metadata: { ...fullMetadata, custom_fields: [] },
  });

  const handleClick = async () => {
    setBusy(true);
    if (gateway === "flutterwave") {
      try {
        await openFlutterwaveCheckout({
          publicKey: FLUTTERWAVE_PUBLIC_KEY ?? "",
          txRef: reference,
          amount: amountMajor,
          currency,
          email,
          name: customerName,
          phone: customerPhone,
          title: title ?? "KudiPlace by Investours",
          description: description ?? label,
          meta: fullMetadata,
          onSuccess: async (response) => {
            try {
              await onSuccess(
                response.tx_ref || reference,
                "flutterwave",
                response.transaction_id != null ? String(response.transaction_id) : undefined,
              );
            } finally {
              setBusy(false);
            }
          },
          onClose: () => {
            setBusy(false);
            onClose?.();
          },
        });
      } catch (error) {
        setBusy(false);
        toast({
          title: "Could not open Flutterwave",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
      return;
    }

    initializePayment({
      onSuccess: async (transaction: { reference?: string }) => {
        try {
          await onSuccess(transaction?.reference ?? reference, "paystack");
        } finally {
          setBusy(false);
        }
      },
      onClose: () => {
        setBusy(false);
        onClose?.();
      },
    });
  };

  const gatewayLabel = gateway === "flutterwave" ? "Flutterwave" : "Paystack";

  return (
    <div className="space-y-3">
      <PaymentMethodPicker value={gateway} onChange={setGateway} disabled={busy} />
      <Button
        onClick={handleClick}
        disabled={busy}
        className={
          className ??
          (gateway === "flutterwave"
            ? "w-full bg-[#f5a623] text-white hover:bg-[#e0961f]"
            : "w-full bg-[#0ba4db] text-white hover:bg-[#0993c5]")
        }
      >
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {busy ? "Confirming payment…" : `${label} with ${gatewayLabel}`}
      </Button>
    </div>
  );
}

export default PaystackPayButton;
