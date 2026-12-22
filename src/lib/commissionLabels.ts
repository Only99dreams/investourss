/**
 * Commission labels and ledger narrations used to be prefixed with
 * "Ambassador". Keep the commission wording everywhere while dropping that
 * prefix from user- and admin-facing text.
 */
export function stripAmbassadorFromCommission(
  value: string | null | undefined,
): string | null {
  if (!value) return value ?? null;
  if (!/commission/i.test(value)) return value;

  const cleaned = value
    .replace(/\bAmbassador\s+(?=(?:first[-_ ]time|recurring|indirect|direct|level[-_ ]?\d|referral|commission|bonus|earnings?)\b)/gi, "")
    .replace(/\bAmbassador['’]s\s+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return cleaned || null;
}
