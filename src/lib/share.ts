/**
 * Share copy for the Investours Creativity & Enterprise Challenge posts.
 *
 * Posts filed under the configured competition category are competition entries,
 * so sharing one has to carry the pitch with it. The message/category pattern can
 * be overridden from admin settings (system_settings).
 */

export const AIWC_CATEGORY = "aiwc";

export const DEFAULT_AIWC_SHARE_TEXT = `I'm competing in the Investours Creativity & Enterprise Challenge!
Competing for a share of the NGN 1,500,000+ prize pool!
To vote for me, unlock Investours' AI-powered tools starting at just NGN 2,720.
You get premium AI access, and your vote instantly validates my entry!
#Investours #AITools`;

export const DEFAULT_AIWC_OG_DESCRIPTION =
  "I'm competing in the Investours Creativity & Enterprise Challenge! " +
  "Competing for a share of the NGN 1,500,000+ prize pool!";

export const DEFAULT_AIWC_CATEGORY_PATTERN = "aiwc, competition, idea competition";

let shareTextOverride = "";
let shareOgOverride = "";
let categoryPatternOverride = "";

export function configureAiwcShare(options: {
  shareText?: string | null;
  ogDescription?: string | null;
  categoryPattern?: string | null;
}) {
  if (options.shareText !== undefined) shareTextOverride = (options.shareText ?? "").trim();
  if (options.ogDescription !== undefined) shareOgOverride = (options.ogDescription ?? "").trim();
  if (options.categoryPattern !== undefined) categoryPatternOverride = (options.categoryPattern ?? "").trim();
}

export function getAiwcShareText(): string {
  return shareTextOverride || DEFAULT_AIWC_SHARE_TEXT;
}

export function getAiwcOgDescription(): string {
  return shareOgOverride || DEFAULT_AIWC_OG_DESCRIPTION;
}

export function getAiwcCategoryPattern(): string {
  return categoryPatternOverride || DEFAULT_AIWC_CATEGORY_PATTERN;
}

// Backward-compatible exports used by older code.
export const AIWC_SHARE_TEXT = DEFAULT_AIWC_SHARE_TEXT;
export const AIWC_OG_DESCRIPTION = DEFAULT_AIWC_OG_DESCRIPTION;

function matchesCategoryPattern(value: string, pattern: string): boolean {
  const tokens = pattern
    .split(/[,\n]/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  const compact = value.replace(/[\s_.-]+/g, "");
  for (const token of tokens) {
    if (!token) continue;
    const tokenCompact = token.replace(/[\s_.-]+/g, "");
    if (value.includes(token) || (tokenCompact && compact === tokenCompact)) return true;
  }
  return false;
}

export function isAiwcCategory(value?: string | null): boolean {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return false;
  return matchesCategoryPattern(v, getAiwcCategoryPattern());
}

export function postShareText(
  post: { category?: string | null; content?: string | null } | undefined | null,
  pageUrl: string,
  categoryLabel?: string,
): string {
  if (isAiwcCategory(post?.category) || isAiwcCategory(categoryLabel)) {
    return `${getAiwcShareText()}\n\n${pageUrl}`;
  }

  const content = post?.content ?? "";
  const preview = content.length > 100 ? `${content.substring(0, 100)}...` : content;
  return `Check out this post from Investours Opportunity Hub: "${preview}"\n\n${pageUrl}`;
}

export function buildReferralShareUrl(
  postId: string,
  referralCode: string | null | undefined,
): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://investours.app";
  const refParam = referralCode ? `?ref=${encodeURIComponent(referralCode)}` : "";
  return `${origin}/post/${encodeURIComponent(postId)}${refParam}`;
}

/** Link-preview description for a post. */
export function postOgDescription(
  post: { category?: string | null; content?: string | null } | undefined | null,
  likesCount: number,
  commentsCount: number,
): string {
  if (isAiwcCategory(post?.category)) {
    return getAiwcOgDescription();
  }

  const contentPreview = (post?.content ?? "").substring(0, 200);
  return contentPreview
    ? `${contentPreview}${contentPreview.length >= 200 ? "..." : ""} - ${likesCount} likes, ${commentsCount} comments`
    : "Check out this opportunity on Investours";
}
