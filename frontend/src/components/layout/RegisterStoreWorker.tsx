"use client";

import { useEffect } from "react";

export default function RegisterStoreWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/store-worker.js").catch(() => {
        // Shopping still works if the browser disables service workers.
      });
    }
  }, []);
  return null;
}
