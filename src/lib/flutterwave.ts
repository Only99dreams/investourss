import { supabase } from "@/integrations/supabase/client";
import { beginPaymentOverlay } from "@/lib/paymentOverlay";

export type PaymentGateway = "paystack" | "flutterwave";

export const FLUTTERWAVE_PUBLIC_KEY = import.meta.env.VITE_FLUTTERWAVE_PUBLIC_KEY as
  | string
  | undefined;

const FLUTTERWAVE_SCRIPT_URL = "https://checkout.flutterwave.com/v3.js";

export interface FlutterwaveResponse {
  status?: string;
  tx_ref?: string;
  transaction_id?: number | string;
  flw_ref?: string;
}

interface FlutterwaveCheckoutOptions {
  publicKey: string;
  txRef: string;
  /** Major units (naira / dollars), not kobo or cents. */
  amount: number;
  currency: "NGN" | "USD";
  email: string;
  name?: string;
  phone?: string;
  title?: string;
  description?: string;
  meta?: Record<string, unknown>;
  onSuccess: (response: FlutterwaveResponse) => void;
  onClose?: () => void;
}

declare global {
  interface Window {
    FlutterwaveCheckout?: (config: Record<string, unknown>) => void;
  }
}

let scriptPromise: Promise<void> | null = null;

export function loadFlutterwaveScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Flutterwave checkout is only available in a browser."));
  }
  if (window.FlutterwaveCheckout) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${FLUTTERWAVE_SCRIPT_URL}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () =>
        reject(new Error("Could not load Flutterwave checkout.")),
      );
      if (window.FlutterwaveCheckout) resolve();
      return;
    }

    const script = document.createElement("script");
    script.src = FLUTTERWAVE_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Could not load Flutterwave checkout."));
    };
    document.body.appendChild(script);
  });

  return scriptPromise;
}

export async function openFlutterwaveCheckout(options: FlutterwaveCheckoutOptions): Promise<void> {
  if (!options.publicKey) {
    throw new Error(
      "Flutterwave is not configured yet. Add VITE_FLUTTERWAVE_PUBLIC_KEY to the frontend environment.",
    );
  }
  await loadFlutterwaveScript();
  if (!window.FlutterwaveCheckout) {
    throw new Error("Flutterwave checkout did not load. Please try again.");
  }

  let completed = false;
  const cleanMeta = Object.fromEntries(
    Object.entries(options.meta ?? {}).filter(([, value]) => value !== null && value !== undefined),
  );
  const closePaymentOverlay = beginPaymentOverlay();
  try {
    window.FlutterwaveCheckout({
      public_key: options.publicKey,
      tx_ref: options.txRef,
      amount: Number(options.amount),
      currency: options.currency,
      customer: {
        email: options.email,
        ...(options.name ? { name: options.name } : {}),
        ...(options.phone ? { phone_number: options.phone } : {}),
      },
      customizations: {
        title: options.title ?? "Investours",
        description: options.description ?? "Secure payment",
      },
      meta: cleanMeta,
      callback: (response: FlutterwaveResponse) => {
        completed = true;
        closePaymentOverlay();
        options.onSuccess(response);
      },
      onclose: () => {
        closePaymentOverlay();
        // Flutterwave may fire onclose after a successful callback; do not
        // show a "cancelled" message in that case.
        if (!completed) options.onClose?.();
      },
    });
  } catch (error) {
    closePaymentOverlay();
    throw error;
  }
}

/**
 * Ask the trusted edge function to confirm the charge with the chosen gateway
 * before activating the order, subscription, credits, product or franchise.
 */
export async function verifyPaymentWithGateway(
  gateway: PaymentGateway,
  reference: string,
  transactionId?: string | number,
): Promise<void> {
  if (gateway === "flutterwave") {
    const { error } = await supabase.functions.invoke("verify-flutterwave-payment", {
      body: {
        reference,
        transaction_id: transactionId != null ? String(transactionId) : undefined,
      },
    });
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await supabase.functions.invoke("verify-payment", {
    body: { reference },
  });
  if (error) throw new Error(error.message);
}
