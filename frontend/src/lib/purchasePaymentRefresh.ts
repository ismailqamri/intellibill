"use client";

import { useEffect, useEffectEvent } from "react";
const eventName = "intellibill-purchase-payment";
export function publishPurchasePayment() {
  window.dispatchEvent(new Event(eventName));
  try { localStorage.setItem(eventName, String(Date.now())); } catch {}
}
// Focus handles returning from another tab; storage handles a payment in a different tab.
export function usePurchasePaymentRefresh(refresh: () => void) {
  const onRefresh = useEffectEvent(refresh);
  useEffect(() => {
    const reload = () => onRefresh();
    const storage = (event: StorageEvent) => { if (event.key === eventName) reload(); };
    window.addEventListener(eventName, reload);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", reload);
    return () => { window.removeEventListener(eventName, reload); window.removeEventListener("storage", storage); window.removeEventListener("focus", reload); };
  }, []);
}
