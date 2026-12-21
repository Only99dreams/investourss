import { supabase } from "@/integrations/supabase/client";
import {
  configureAiwcShare,
  DEFAULT_AIWC_CATEGORY_PATTERN,
  DEFAULT_AIWC_OG_DESCRIPTION,
  DEFAULT_AIWC_SHARE_TEXT,
} from "@/lib/share";

export const AIWC_SHARE_SETTING_KEYS = {
  message: "aiwc_share_message",
  ogDescription: "aiwc_share_og_description",
  categoryPattern: "aiwc_share_categories",
} as const;

export interface AiwcShareSettings {
  message: string;
  ogDescription: string;
  categoryPattern: string;
}

export const DEFAULT_AIWC_SHARE_SETTINGS: AiwcShareSettings = {
  message: DEFAULT_AIWC_SHARE_TEXT,
  ogDescription: DEFAULT_AIWC_OG_DESCRIPTION,
  categoryPattern: DEFAULT_AIWC_CATEGORY_PATTERN,
};

const readString = (value: unknown, fallback: string): string => {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "message", "value"]) {
      if (typeof record[key] === "string" && record[key].trim()) return record[key] as string;
    }
  }
  return fallback;
};

export const fetchAiwcShareSettings = async (): Promise<AiwcShareSettings> => {
  const { data, error } = await supabase
    .from("system_settings")
    .select("key,value")
    .in("key", Object.values(AIWC_SHARE_SETTING_KEYS));
  if (error) throw error;

  const values = new Map((data ?? []).map((row) => [row.key, row.value]));
  return {
    message: readString(values.get(AIWC_SHARE_SETTING_KEYS.message), DEFAULT_AIWC_SHARE_TEXT),
    ogDescription: readString(
      values.get(AIWC_SHARE_SETTING_KEYS.ogDescription),
      DEFAULT_AIWC_OG_DESCRIPTION,
    ),
    categoryPattern: readString(
      values.get(AIWC_SHARE_SETTING_KEYS.categoryPattern),
      DEFAULT_AIWC_CATEGORY_PATTERN,
    ),
  };
};

export const loadAiwcShareSettings = async (): Promise<AiwcShareSettings> => {
  const settings = await fetchAiwcShareSettings();
  configureAiwcShare({
    shareText: settings.message,
    ogDescription: settings.ogDescription,
    categoryPattern: settings.categoryPattern,
  });
  return settings;
};

export const saveAiwcShareSettings = async (settings: AiwcShareSettings): Promise<void> => {
  const updatedAt = new Date().toISOString();
  const { error } = await supabase.from("system_settings").upsert(
    [
      { key: AIWC_SHARE_SETTING_KEYS.message, value: settings.message, updated_at: updatedAt },
      {
        key: AIWC_SHARE_SETTING_KEYS.ogDescription,
        value: settings.ogDescription,
        updated_at: updatedAt,
      },
      {
        key: AIWC_SHARE_SETTING_KEYS.categoryPattern,
        value: settings.categoryPattern,
        updated_at: updatedAt,
      },
    ],
    { onConflict: "key" },
  );
  if (error) throw error;

  configureAiwcShare({
    shareText: settings.message,
    ogDescription: settings.ogDescription,
    categoryPattern: settings.categoryPattern,
  });
};
