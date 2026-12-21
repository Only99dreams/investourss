import { useEffect, useState } from "react";
import {
  DEFAULT_HOMEPAGE_CTA_SETTINGS,
  fetchHomepageCtaSettings,
} from "@/lib/homepageCta";

export const useHomepageCtaVisibility = () => {
  const [settings, setSettings] = useState(DEFAULT_HOMEPAGE_CTA_SETTINGS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;

    fetchHomepageCtaSettings()
      .then((result) => {
        if (mounted) setSettings(result);
      })
      .catch(() => {
        if (mounted) setSettings(DEFAULT_HOMEPAGE_CTA_SETTINGS);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  return {
    challengeVisible: settings.challenge,
    partnerVisible: settings.partner,
    challengeLink: settings.challengeLink,
    partnerLink: settings.partnerLink,
    loading,
  };
};
