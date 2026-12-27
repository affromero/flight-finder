'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

const HEARTBEAT_MS = 30 * 1000;
const MAX_DURATION_MS = 30 * 60 * 1000;

/** Counts a page once somebody can see it. Pages that Next.js loads ahead are never counted. */
export function ClientBeacon() {
  const pathname = usePathname();
  const isFirstPage = useRef(true);

  useEffect(() => {
    const referrer = isFirstPage.current ? document.referrer.slice(0, 1024) : undefined;
    isFirstPage.current = false;
    // Browsers offer crypto.randomUUID only over https.
    if (pathname.startsWith('/admin') || !window.isSecureContext) return;

    const viewId = crypto.randomUUID();
    let shownFor = 0;
    let shownSince: number | null = null;
    let scrollDepth = 0;

    function measureScroll() {
      const height = document.documentElement.scrollHeight - window.innerHeight;
      const depth = height > 0 ? window.scrollY / height : 1;
      scrollDepth = Math.max(scrollDepth, Math.min(Math.max(depth, 0), 1));
    }

    function report() {
      const now = performance.now();
      const wasShown = shownSince !== null;
      if (shownSince !== null) shownFor += now - shownSince;
      shownSince = document.visibilityState === 'visible' ? now : null;
      // Nothing new from a page in the background.
      if (!wasShown && shownSince === null) return;

      measureScroll();
      navigator.sendBeacon(
        '/api/analytics/event',
        JSON.stringify({
          viewId,
          path: pathname,
          duration: Math.min(Math.round(shownFor), MAX_DURATION_MS),
          scrollDepth: Math.round(scrollDepth * 100) / 100,
          referrer,
        }),
      );
    }

    report();
    const heartbeat = window.setInterval(report, HEARTBEAT_MS);
    window.addEventListener('scroll', measureScroll, { passive: true });
    window.addEventListener('pagehide', report);
    document.addEventListener('visibilitychange', report);

    return () => {
      report();
      window.clearInterval(heartbeat);
      window.removeEventListener('scroll', measureScroll);
      window.removeEventListener('pagehide', report);
      document.removeEventListener('visibilitychange', report);
    };
  }, [pathname]);

  return null;
}
