import { Button } from "@/components/ui/button";
import { useCurrency } from "@/contexts/CurrencyContext";

interface CurrencySwitcherProps {
  className?: string;
  compact?: boolean;
}

export function CurrencySwitcher({ className, compact = false }: CurrencySwitcherProps) {
  const { currency, toggleCurrency } = useCurrency();
  const label = currency === "USD" ? "$ USD" : "₦ NGN";

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={className}
      onClick={toggleCurrency}
      aria-label={`Switch currency. Current currency: ${currency}`}
      title={`Current currency: ${currency}`}
    >
      {compact ? currency : label}
    </Button>
  );
}
