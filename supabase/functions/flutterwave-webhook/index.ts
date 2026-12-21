import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/**
 * flutterwave-webhook: confirms Flutterwave charge.completed events.
 * The helper functions are kept inside this folder so dashboard deployments
 * that upload one function at a time can bundle it.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, verif-hash",
};

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i += 1) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

interface FlutterwaveTransaction {
  id: number | string;
  tx_ref: string;
  amount: number;
  currency: string;
  status: string;
  meta?: Record<string, unknown> | string | null;
  customer?: { email?: string } | null;
}

interface FlutterwaveVerifyResponse {
  status?: boolean | string;
  message?: string;
  data?: FlutterwaveTransaction | FlutterwaveTransaction[];
}

async function verifyFlutterwaveTransaction(
  secretKey: string,
  options: { reference?: string; transactionId?: string | number },
): Promise<FlutterwaveTransaction> {
  let url = "";
  if (options.transactionId != null && String(options.transactionId).trim() !== "") {
    url = `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(
      String(options.transactionId).trim(),
    )}/verify`;
  } else if (options.reference) {
    url = `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
      options.reference,
    )}`;
  } else {
    throw new Error("reference or transaction_id is required");
  }

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  let body: FlutterwaveVerifyResponse;
  try {
    body = (await response.json()) as FlutterwaveVerifyResponse;
  } catch {
    throw new Error("Flutterwave returned an unreadable response.");
  }

  if (!response.ok || body.status !== "success" || !body.data) {
    throw new Error(body.message || "Flutterwave could not verify this payment.");
  }
  const data = Array.isArray(body.data) ? body.data[0] : body.data;
  if (!data) throw new Error("Flutterwave returned no transaction.");
  return data;
}

function readMeta(tx: FlutterwaveTransaction): Record<string, unknown> {
  const raw = tx.meta;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return raw as Record<string, unknown>;
}

// deno-lint-ignore no-explicit-any
async function activateFlutterwaveTransaction(admin: any, tx: FlutterwaveTransaction): Promise<{ kind: string }> {
  if (String(tx.status).toLowerCase() !== "successful") {
    throw new Error("This Flutterwave payment was not successful.");
  }

  const meta = readMeta(tx);
  const userId = typeof meta.user_id === "string" ? meta.user_id : null;
  const paymentType = typeof meta.payment_type === "string" ? meta.payment_type : "";
  const reference = String(tx.tx_ref ?? "");
  const currency = String(tx.currency ?? meta.currency ?? "NGN").toUpperCase();
  const paidAmount = Number(tx.amount);

  if (!userId) throw new Error("Payment is missing its user.");
  if (!reference) throw new Error("Payment is missing its reference.");
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    throw new Error("Payment amount is invalid.");
  }

  const expectedAmount = Number(meta.expected_amount);
  if (Number.isFinite(expectedAmount) && expectedAmount > 0 && paidAmount + 0.02 < expectedAmount) {
    throw new Error("The amount paid is less than the expected amount.");
  }
  const expectedCurrency = typeof meta.currency === "string" ? meta.currency.toUpperCase() : "";
  if (expectedCurrency && currency !== expectedCurrency) {
    throw new Error("The payment currency does not match the order.");
  }

  const amountKobo = Math.round(paidAmount * 100);

  if (paymentType === "audit_pack") {
    const { error } = await admin.rpc("activate_audit_pack_payment", {
      p_user_id: userId,
      p_reference: reference,
      p_amount_kobo: amountKobo,
      p_currency: currency,
    });
    if (error) throw new Error(error.message);
    return { kind: "audit_pack" };
  }

  if (paymentType === "marketplace") {
    const { error } = await admin.rpc("activate_marketplace_order", {
      p_user_id: userId,
      p_reference: reference,
      p_amount_kobo: amountKobo,
    });
    if (error) throw new Error(error.message);
    return { kind: "marketplace" };
  }

  if (paymentType === "franchise") {
    const { error } = await admin.rpc("activate_franchise_plan", {
      p_user_id: userId,
      p_reference: reference,
      p_amount_kobo: amountKobo,
      p_currency: currency,
    });
    if (error) throw new Error(error.message);
    return { kind: "franchise" };
  }

  if (paymentType !== "subscription") {
    throw new Error("Unknown payment type.");
  }

  const planType = typeof meta.plan_type === "string" ? meta.plan_type : null;
  if (!planType) throw new Error("Payment is missing its plan.");
  const promoCodeId = typeof meta.promo_code_id === "string" ? meta.promo_code_id : null;

  const { error } = await admin.rpc("activate_paystack_subscription", {
    p_user_id: userId,
    p_reference: reference,
    p_plan_type: planType,
    p_amount_kobo: amountKobo,
    p_promo_code_id: promoCodeId,
    p_currency: currency,
  });
  if (error) throw new Error(error.message);
  return { kind: "subscription" };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const secretKey = Deno.env.get("FLUTTERWAVE_SECRET_KEY");
  const webhookHash = Deno.env.get("FLUTTERWAVE_WEBHOOK_HASH");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secretKey || !webhookHash || !supabaseUrl || !serviceKey) {
    console.error("flutterwave-webhook: missing server configuration");
    return new Response("Server configuration error", { status: 500 });
  }

  const signature = req.headers.get("verif-hash") ?? "";
  if (!signature || !secureEqual(signature, webhookHash)) {
    return new Response("Invalid signature", { status: 401 });
  }

  const body = await req.text();
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  if (event?.event !== "charge.completed") return new Response("OK", { status: 200 });

  const data = event.data ?? {};
  if (String(data.status).toLowerCase() !== "successful") {
    return new Response("OK", { status: 200 });
  }

  let tx: FlutterwaveTransaction;
  try {
    // Confirm with Flutterwave instead of trusting only the webhook payload.
    tx = await verifyFlutterwaveTransaction(secretKey, {
      transactionId: data.id,
      reference: data.tx_ref,
    });
  } catch (err) {
    console.error("flutterwave-webhook: verification failed", err);
    return new Response("Verification failed", { status: 502 });
  }

  if (data.tx_ref && String(tx.tx_ref) !== String(data.tx_ref)) {
    console.error("flutterwave-webhook: tx_ref mismatch", data.tx_ref, tx.tx_ref);
    return new Response("Reference mismatch", { status: 400 });
  }

  const admin = createClient(supabaseUrl, serviceKey);
  try {
    await activateFlutterwaveTransaction(admin, tx);
  } catch (err) {
    console.error("flutterwave-webhook: activation failed", err);
    return new Response("Activation failed", { status: 500 });
  }
  return new Response("OK", { status: 200 });
});
