import { useCallback } from "react";
import { usePaystackPayment } from "react-paystack";
import { beginPaymentOverlay } from "@/lib/paymentOverlay";

export function useTrackedPaystackPayment(
  config: Parameters<typeof usePaystackPayment>[0],
) {
  const initializePayment = usePaystackPayment(config);

  return useCallback(
    (options: Parameters<typeof initializePayment>[0]) => {
      const closePaymentOverlay = beginPaymentOverlay();

      try {
        initializePayment({
          ...options,
          onSuccess: (response) => {
            closePaymentOverlay();
            options.onSuccess?.(response);
          },
          onClose: () => {
            closePaymentOverlay();
            options.onClose?.();
          },
        });
      } catch (error) {
        closePaymentOverlay();
        throw error;
      }
    },
    [initializePayment],
  );
}
