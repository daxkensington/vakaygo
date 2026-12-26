"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function ScrollToTop() {
  const pathname = usePathname();

  useEffect(() => {
    // Preserve the browser's jump to a server-rendered section, including
    // a Book now tap made before the homepage finished hydrating.
    const target = window.location.hash.slice(1);
    if (target && document.getElementById(target)) return;
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}
