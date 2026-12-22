import type { VercelRequest, VercelResponse } from "@vercel/node";

/**
 * Proxies a KudiPlace product cover through investours.app so link-preview
 * crawlers (WhatsApp, Facebook, Telegram, etc.) can fetch it from the same
 * domain as the shared page. Some crawlers fail to fetch Supabase storage URLs.
 *
 * The image URL is always read from the product row, so this is not an open
 * proxy.
 */

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "";
const SITE_URL = (process.env.SITE_URL || "https://investours.app").replace(/\/$/, "");

function requestOrigin(req: VercelRequest): string {
  const proto = String(req.headers["x-forwarded-proto"] ?? "https")
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "")
    .split(",")[0]
    .trim();
  return host ? `${proto}://${host}` : SITE_URL;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const id = String(req.query.id ?? "").trim();
  const origin = requestOrigin(req);
  const fallback = `${origin}/logo.png`;

  const redirectToFallback = () => {
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.redirect(302, fallback);
  };

  if (!id) return redirectToFallback();
  if (!SUPABASE_URL || !SUPABASE_KEY) return redirectToFallback();

  try {
    const productRes = await fetch(
      `${SUPABASE_URL}/rest/v1/marketplace_products?id=eq.${encodeURIComponent(id)}` +
        `&select=cover_url&limit=1`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
    );
    if (!productRes.ok) return redirectToFallback();
    const rows = await productRes.json();
    const coverUrl = Array.isArray(rows) ? String(rows[0]?.cover_url ?? "").trim() : "";
    if (!coverUrl) return redirectToFallback();

    const imageRes = await fetch(coverUrl);
    if (!imageRes.ok) return redirectToFallback();
    const contentType = imageRes.headers.get("content-type") || "image/jpeg";
    const bytes = Buffer.from(await imageRes.arrayBuffer());

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(bytes.length));
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
    return res.status(200).send(bytes);
  } catch (error) {
    console.error("[kudiplace-image] proxy failed:", error);
    return redirectToFallback();
  }
}
