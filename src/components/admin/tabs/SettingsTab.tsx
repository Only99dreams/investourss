import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Settings as SettingsIcon } from "lucide-react";
import { HOMEPAGE_CTA_KEYS } from "@/lib/homepageCta";
import { invalidatePublicCommissionRates } from "@/hooks/usePublicCommissionRates";

interface SystemSetting {
  key: string;
  value: string;
}

const COMMISSION_SETTING_INFO: Record<string, { label: string; description: string }> = {
  general_withdrawal_fee: {
    label: "Withdrawal fee — free accounts",
    description: "Percentage deducted from withdrawals for free accounts.",
  },
  premium_withdrawal_fee: {
    label: "Withdrawal fee — paid accounts",
    description: "Percentage deducted from withdrawals for paid accounts.",
  },
  kudiplace_marketplace_commission: {
    label: "General marketplace commission",
    description: "Platform commission rate on KudiPlace marketplace sales.",
  },
  franchise_default_margin: {
    label: "Franchisee default margin",
    description: "Default product margin for new franchisee listings.",
  },
  franchise_affiliate_commission: {
    label: "Affiliate franchise commission",
    description: "Direct referral commission for a franchise purchase.",
  },
  franchise_sub_affiliate_commission: {
    label: "Sub-affiliate franchise commission",
    description: "Second-level referral commission for a franchise purchase.",
  },
  affiliate_direct_commission: {
    label: "Direct platform commission",
    description: "First-time direct referral commission.",
  },
  affiliate_recurring_commission: {
    label: "Recurring commission",
    description: "Recurring commission for standard subscriptions.",
  },
  affiliate_b2b_recurring_commission: {
    label: "B2B recurring commission",
    description: "Recurring commission for active B2B subscribers.",
  },
  affiliate_indirect_commission: {
    label: "Indirect bonus",
    description: "Second-level affiliate commission.",
  },
  affiliate_non_subscription_commission: {
    label: "Non-subscription commission",
    description: "Commission for eligible non-subscription purchases.",
  },
};

const SettingsTab = () => {
  const { toast } = useToast();
  const [settings, setSettings] = useState<SystemSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchSettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("system_settings")
        .select("*")
        .order("key");

      if (error) throw error;
      setSettings((data || []).map((setting) => ({
        key: setting.key,
        value: String(setting.value ?? ""),
      })));
    } catch (error) {
      console.error("Error fetching settings:", error);
      toast({
        title: "Error",
        description: "Failed to load settings",
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  const updateSetting = async (key: string, value: string) => {
    if (COMMISSION_SETTING_INFO[key]) {
      const rate = Number(value);
      if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
        toast({
          title: "Invalid rate",
          description: "Enter a decimal between 0 and 1 (for example, 0.20 for 20%).",
          variant: "destructive",
        });
        return;
      }
    }

    setSaving(true);
    try {
      const { error } = await supabase
        .from("system_settings")
        .upsert({
          key,
          value,
          updated_at: new Date().toISOString()
        });

      if (error) throw error;
      invalidatePublicCommissionRates();

      toast({
        title: "Success",
        description: "Setting updated successfully"
      });

      fetchSettings();
    } catch (error) {
      console.error("Error updating setting:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update setting",
        variant: "destructive"
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSettingChange = (key: string, value: string) => {
    setSettings(prev =>
      prev.map(setting =>
        setting.key === key ? { ...setting, value } : setting
      )
    );
  };

  const commissionSettings = settings.filter((setting) =>
    Boolean(COMMISSION_SETTING_INFO[setting.key]) ||
    setting.key.includes("commission") ||
    setting.key.includes("withdrawal_fee")
  );

  const homepageCtaKeys = new Set<string>(Object.values(HOMEPAGE_CTA_KEYS));
  const otherSettings = settings.filter(setting =>
    !commissionSettings.includes(setting) && !homepageCtaKeys.has(setting.key)
  );

  if (loading) {
    return (
      <Card>
        <CardContent className="flex justify-center p-8">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Commission Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SettingsIcon className="w-5 h-5" />
            Fees and Commission Rates
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {commissionSettings.map((setting) => (
            <div key={setting.key} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div>
                <Label className="text-sm font-medium">
                  {COMMISSION_SETTING_INFO[setting.key]?.label ??
                    setting.key.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {COMMISSION_SETTING_INFO[setting.key]?.description ?? "Commission percentage."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={setting.value}
                  onChange={(e) => handleSettingChange(setting.key, e.target.value)}
                  className="w-24"
                />
                <span className="text-sm text-muted-foreground">0.30 = 30%</span>
              </div>
              <Button
                onClick={() => updateSetting(setting.key, setting.value)}
                disabled={saving}
                size="sm"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Update"}
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Other Settings */}
      {otherSettings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Other Settings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {otherSettings.map((setting) => (
              <div key={setting.key} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                <div>
                  <Label className="text-sm font-medium">
                    {setting.key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                  </Label>
                  {setting.key === "pricing_section_order" ? (
                    <p className="text-xs text-muted-foreground">
                      Choose which pricing section appears first on the Pricing page.
                    </p>
                  ) : null}
                </div>
                {setting.key === "pricing_section_order" ? (
                  <Select
                    value={setting.value === "payg_first" ? "payg_first" : "premium_first"}
                    onValueChange={(value) => handleSettingChange(setting.key, value)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="premium_first">Premium Plans first</SelectItem>
                      <SelectItem value="payg_first">Pay-as-you-go first</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={setting.value}
                    onChange={(e) => handleSettingChange(setting.key, e.target.value)}
                  />
                )}
                <Button
                  onClick={() => updateSetting(setting.key, setting.value)}
                  disabled={saving}
                  size="sm"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Update"}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default SettingsTab;