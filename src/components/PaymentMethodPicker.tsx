import { CreditCard, Landmark } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PaymentGateway } from "@/lib/flutterwave";

interface PaymentMethodPickerProps {
  value: PaymentGateway;
  onChange: (gateway: PaymentGateway) => void;
  disabled?: boolean;
  className?: string;
}

const OPTIONS: { value: PaymentGateway; label: string; note: string; icon: typeof CreditCard }[] = [
  {
    value: "paystack",
    label: "Paystack",
    note: "Cards, transfer, USSD",
    icon: CreditCard,
  },
  {
    value: "flutterwave",
    label: "Flutterwave",
    note: "Cards, bank, mobile money",
    icon: Landmark,
  },
];

export function PaymentMethodPicker({
  value,
  onChange,
  disabled = false,
  className,
}: PaymentMethodPickerProps) {
  return (
    <div className={className}>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Choose payment method
      </p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Payment method">
        {OPTIONS.map((option) => {
          const active = value === option.value;
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex items-start gap-2 rounded-lg border p-3 text-left transition-colors disabled:opacity-60",
                active
                  ? "border-primary bg-primary/10 ring-1 ring-primary"
                  : "border-border bg-card hover:border-primary/40",
              )}
            >
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{option.label}</span>
                <span className="block text-[11px] text-muted-foreground">{option.note}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default PaymentMethodPicker;
