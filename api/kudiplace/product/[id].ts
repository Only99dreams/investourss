import type { VercelRequest, VercelResponse } from "@vercel/node";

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

const CRAWLER_UA =
  /facebookexternalhit|facebookcatalog|facebot|whatsapp|twitterbot|linkedinbot|slackbot|slack-imgproxy|discordbot|telegrambot|skypeuripreview|applebot|redditbot|embedly|pinterest|quora|vkshare|bot\b|crawler|spider|preview/i;

function isCrawler(userAgent: string): boolean {
  if (!userAgent) return false;
  return CRAWLER_UA.test(userAgent);
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

type ProductRow = {
  id: string;
  owner_id?: string | null;
  title: string | null;
  description: string | null;
  cover_url: string | null;
  product_type: string | null;
  store_name: string | null;
  owner_name: string | null;
};

async function fetchProduct(id: string): Promise<ProductRow | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/marketplace_products?id=eq.${encodeURIComponent(id)}` +
      `&select=id,owner_id,title,description,cover_url,product_type&limit=1`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const product = rows[0] as ProductRow;

  // Best-effort: resolve seller name from store/profile (columns not on marketplace_products).
  if (product.owner_id) {
    try {
      const [storeRes, profileRes] = await Promise.all([
        fetch(
          `${SUPABASE_URL}/rest/v1/user_stores?user_id=eq.${encodeURIComponent(product.owner_id)}&select=store_name&limit=1`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
        ),
        fetch(
          `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(product.owner_id)}&select=full_name&limit=1`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
        ),
      ]);
      if (storeRes.ok) {
        const s = await storeRes.json();
        if (Array.isArray(s) && s[0]?.store_name) product.store_name = String(s[0].store_name);
      }
      if (profileRes.ok) {
        const p = await profileRes.json();
        if (Array.isArray(p) && p[0]?.full_name) product.owner_name = String(p[0].full_name);
      }
    } catch {
      // ignore - seller name is optional for OG
    }
  }

  return product;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const id = String(req.query.id ?? "").trim();
  const ref = String(req.query.ref ?? "").trim();
  const reseller = String(req.query.reseller ?? "").trim();
  const franchiseSale = String(req.query.franchise_sale ?? "") === "1";

  const noStore = (status: number, message: string) => {
    res.setHeader("Cache-Control", "no-store");
    return res.status(status).send(
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />` +
        `<meta name="viewport" content="width=device-width,initial-scale=1" />` +
        `<meta name="robots" content="noindex,nofollow" />` +
        `<title>${escapeHtml(message)}</title></head>` +
        `<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem">` +
        `<h1 style="font-size:1.5rem">${escapeHtml(message)}</h1>` +
        `<p><a href="${escapeHtml(`${SITE_URL}/kudiplace`)}">Browse KudiPlace Marketplace</a></p>` +
        `</body></html>`,
    );
  };

  if (!id) return noStore(400, "This link is incomplete.");
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error("[kudiplace-product] Missing Supabase configuration on the server.");
    return noStore(500, "This page is temporarily unavailable.");
  }

  const product = await fetchProduct(id).catch((error) => {
    console.error("[kudiplace-product] lookup failed:", error);
    return null;
  });
  if (!product) return noStore(404, "This product is not available.");

  const origin = requestOrigin(req);
  const canonicalUrl = `${origin}/kudiplace/product/${encodeURIComponent(product.id)}`;
  const appParams = new URLSearchParams();
  appParams.set("open", "1");
  if (ref) appParams.set("ref", ref);
  if (reseller) appParams.set("reseller", reseller);
  if (franchiseSale) appParams.set("franchise_sale", "1");
  const appUrl = `${origin}/kudiplace/product/${encodeURIComponent(product.id)}?${appParams.toString()}`;

  // When opened as a normal page, serve the SPA shell. (Vercel rewrites all
  // /kudiplace/product/:id requests to this function.)
  if (String(req.query.open ?? "") === "1") {
    try {
      const indexRes = await fetch(`${origin}/index.html`, {
        headers: { "user-agent": "Investours-OG-Proxy" },
      });
      const spaHtml = await indexRes.text();
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(spaHtml);
    } catch {
      res.setHeader("Cache-Control", "no-store");
      return res.redirect(302, `${origin}/kudiplace`);
    }
  }

  if (!isCrawler(String(req.headers["user-agent"] ?? ""))) {
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(302, appUrl);
  }

  const title = (product.title || "KudiPlace Product").trim();
  const seller = (product.store_name || product.owner_name || "Investours Creator").trim();
  const kind = product.product_type === "audiobook" ? "Audiobook" : "Ebook";
  const descBase = (product.description || "").trim().replace(/\s+/g, " ");
  const desc = [kind, `by ${seller}`, descBase]
    .filter(Boolean)
    .join(" — ")
    .slice(0, 300);
  const proxiedImage = `${origin}/api/kudiplace/image/${encodeURIComponent(product.id)}`;
  const image = (product.cover_url ? proxiedImage : `${origin}/logo.png`).trim();
  const imageType = product.cover_url
    ? /\.png(\?|#|$)/i.test(product.cover_url)
      ? "image/png"
      : /\.webp(\?|#|$)/i.test(product.cover_url)
        ? "image/webp"
        : "image/jpeg"
    : "image/png";
  const imageAlt = `${title} cover`;

  const imageTags = `
  <meta property="og:image" content="${escapeHtml(image)}" />
  <meta property="og:image:secure_url" content="${escapeHtml(image)}" />
  <meta property="og:image:type" content="${escapeHtml(imageType)}" />
  <meta property="og:image:alt" content="${escapeHtml(imageAlt)}" />`;
  const twitterImageTags = `
  <meta name="twitter:image" content="${escapeHtml(image)}" />
  <meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}" />`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} | KudiPlace</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />

  <meta property="og:site_name" content="Investours KudiPlace" />
  <meta property="og:type" content="product" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(desc)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />${imageTags}
  <meta property="og:locale" content="en_NG" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(desc)}" />${twitterImageTags}

  <link rel="icon" type="image/png" href="${escapeHtml(`${SITE_URL}/favicon.png`)}" />
</head>
<body style="margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a">
  <main style="max-width:44rem;margin:0 auto;padding:2rem 1rem 4rem">
    <p style="margin:0 0 1rem"><a href="${escapeHtml(`${SITE_URL}/kudiplace`)}" style="color:#2563eb;text-decoration:none;font-weight:600">KudiPlace by Investours</a></p>
    <article style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
      <img src="${escapeHtml(image)}" alt="${escapeHtml(imageAlt)}" style="width:100%;max-height:420px;object-fit:cover;display:block;background:#e2e8f0" />
      <div style="padding:1.5rem">
        <p style="margin:0 0 .5rem;font-size:.8rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b">${escapeHtml(kind)}</p>
        <h1 style="margin:0 0 .5rem;font-size:1.75rem;line-height:1.2">${escapeHtml(title)}</h1>
        <p style="margin:0 0 .75rem;color:#475569">By ${escapeHtml(seller)}</p>
        ${descBase ? `<p style="margin:0;white-space:pre-wrap;line-height:1.6;color:#334155">${escapeHtml(descBase.slice(0, 500))}</p>` : ""}
        <p style="margin-top:1.5rem">
          <a href="${escapeHtml(appUrl)}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:.8rem 1.2rem;border-radius:10px;font-weight:700">Buy on KudiPlace</a>
        </p>
      </div>
    </article>
  </main>
</body>
</html>`;

  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=86400");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.status(200).send(html);
}
