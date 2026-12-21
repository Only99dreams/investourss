import { useEffect } from "react";
import { loadAiwcShareSettings } from "@/lib/shareSettings";

/**
 * Loads admin-controlled competition share copy into the share module.
 * Mount once near the app root so every share action uses the saved message.
 */
export const useAiwcShareSettings = () => {
  useEffect(() => {
    void loadAiwcShareSettings().catch((error) => {
      console.error("Failed to load competition share settings:", error);
    });
  }, []);
};
