let activeCheckoutCount = 0;
const listeners = new Set<() => void>();

export function isPaymentOverlayOpen(): boolean {
  return activeCheckoutCount > 0;
}

export function subscribeToPaymentOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function beginPaymentOverlay(): () => void {
  activeCheckoutCount += 1;
  listeners.forEach((listener) => listener());

  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    activeCheckoutCount = Math.max(0, activeCheckoutCount - 1);
    listeners.forEach((listener) => listener());
  };
}
