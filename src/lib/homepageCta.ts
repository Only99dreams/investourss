import { supabase } from "@/integrations/supabase/client";

export const HOMEPAGE_CTA_KEYS = {
  challenge: "homepage_creativity_challenge_button_visible",
  partner: "homepage_enterprise_partner_button_visible",
  challengeLink: "homepage_creativity_challenge_link",
  partnerLink: "homepage_enterprise_partner_link",
} as const;

export interface HomepageCtaVisibility {
  challenge: boolean;
  partner: boolean;
}

export interface HomepageCtaLinks {
  challengeLink: string;
  partnerLink: string;
}

// Preserve the current homepage until an admin changes the settings:
// the challenge button is shown and the partner button is hidden.
export const DEFAULT_HOMEPAGE_CTA_VISIBILITY: HomepageCtaVisibility = {
  challenge: true,
  partner: false,
};

export const DEFAULT_HOMEPAGE_CTA_LINKS: HomepageCtaLinks = {
  challengeLink: "https://competition.investours.app/",
  partnerLink: "/ambassador",
};

const parseStringSetting = (value: unknown, fallback: string): string => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || fallback;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const field of ["url", "link", "value", "path"]) {
      const candidate = record[field];
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  }
  return fallback;
};

const safeLandingLink = (value: string, fallback: string): string => {
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : fallback;
  } catch {
    return fallback;
  }
};

const parseBooleanSetting = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }

  // system_settings values are JSONB. Support object shapes too so the
  // toggles keep working if a setting was edited as JSON in Supabase.
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const field of ["visible", "enabled", "is_active"]) {
      if (field in record) return parseBooleanSetting(record[field], fallback);
    }
  }

  return fallback;
};

export interface HomepageCtaSettings extends HomepageCtaVisibility, HomepageCtaLinks {}

export const DEFAULT_HOMEPAGE_CTA_SETTINGS: HomepageCtaSettings = {
  ...DEFAULT_HOMEPAGE_CTA_VISIBILITY,
  ...DEFAULT_HOMEPAGE_CTA_LINKS,
};

export const fetchHomepageCtaVisibility = async (): Promise<HomepageCtaVisibility> => {
  const settings = await fetchHomepageCtaSettings();
  return { challenge: settings.challenge, partner: settings.partner };
};

export const fetchHomepageCtaSettings = async (): Promise<HomepageCtaSettings> => {
  const { data, error } = await supabase
    .from("system_settings")
    .select("key,value")
    .in("key", Object.values(HOMEPAGE_CTA_KEYS));

  if (error) throw error;

  const values = new Map((data ?? []).map((row) => [row.key, row.value]));

  return {
    challenge: parseBooleanSetting(
      values.get(HOMEPAGE_CTA_KEYS.challenge),
      DEFAULT_HOMEPAGE_CTA_VISIBILITY.challenge,
    ),
    partner: parseBooleanSetting(
      values.get(HOMEPAGE_CTA_KEYS.partner),
      DEFAULT_HOMEPAGE_CTA_VISIBILITY.partner,
    ),
    challengeLink: safeLandingLink(
      parseStringSetting(values.get(HOMEPAGE_CTA_KEYS.challengeLink), DEFAULT_HOMEPAGE_CTA_LINKS.challengeLink),
      DEFAULT_HOMEPAGE_CTA_LINKS.challengeLink,
    ),
    partnerLink: safeLandingLink(
      parseStringSetting(values.get(HOMEPAGE_CTA_KEYS.partnerLink), DEFAULT_HOMEPAGE_CTA_LINKS.partnerLink),
      DEFAULT_HOMEPAGE_CTA_LINKS.partnerLink,
    ),
  };
};

export const saveHomepageCtaVisibility = async (
  visibility: HomepageCtaVisibility,
): Promise<void> => {
  const updatedAt = new Date().toISOString();
  const { error } = await supabase.from("system_settings").upsert(
    [
      {
        key: HOMEPAGE_CTA_KEYS.challenge,
        value: visibility.challenge,
        updated_at: updatedAt,
      },
      {
        key: HOMEPAGE_CTA_KEYS.partner,
        value: visibility.partner,
        updated_at: updatedAt,
      },
    ],
    { onConflict: "key" },
  );

  if (error) throw error;
};

export const saveHomepageCtaSettings = async (
  settings: HomepageCtaSettings,
): Promise<void> => {
  const updatedAt = new Date().toISOString();
  const { error } = await supabase.from("system_settings").upsert(
    [
      { key: HOMEPAGE_CTA_KEYS.challenge, value: settings.challenge, updated_at: updatedAt },
      { key: HOMEPAGE_CTA_KEYS.partner, value: settings.partner, updated_at: updatedAt },
      { key: HOMEPAGE_CTA_KEYS.challengeLink, value: settings.challengeLink, updated_at: updatedAt },
      { key: HOMEPAGE_CTA_KEYS.partnerLink, value: settings.partnerLink, updated_at: updatedAt },
    ],
    { onConflict: "key" },
  );

  if (error) throw error;
};
