'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { readConsent } from '@/lib/cookie-consent';

const GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? 'G-861FT0TQN1';

type GtagFn = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

function isProductionHmlHost(): boolean {
  if (typeof window === 'undefined') return false;
  if (process.env.NODE_ENV !== 'production') return false;
  const host = window.location.hostname;
  return host === 'humanmadelogic.com' || host === 'www.humanmadelogic.com';
}

function analyticsAllowed(): boolean {
  const consent = readConsent();
  return consent.decided && consent.analytics;
}

function gaDisableProperty(): string {
  return `ga-disable-${GA_ID}`;
}

function gaSessionCookieName(): string {
  return `_ga_${GA_ID.replace(/^G-/, '')}`;
}

function setGaDisabled(disabled: boolean) {
  (window as unknown as Record<string, boolean>)[gaDisableProperty()] = disabled;
}

function expireCookie(name: string, domain?: string) {
  const domainAttr = domain ? `; domain=${domain}` : '';
  document.cookie = `${name}=; Max-Age=0; path=/${domainAttr}`;
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}`;
}

function cookieDomainsForHost(hostname: string): Array<string | undefined> {
  const domains = new Set<string | undefined>([undefined, hostname, `.${hostname}`]);
  const parts = hostname.split('.').filter(Boolean);
  if (parts.length >= 2) {
    const base = parts.slice(-2).join('.');
    domains.add(base);
    domains.add(`.${base}`);
  }
  if (hostname === 'humanmadelogic.com' || hostname === 'www.humanmadelogic.com') {
    domains.add('humanmadelogic.com');
    domains.add('.humanmadelogic.com');
  }
  return Array.from(domains);
}

function clearGaCookies() {
  const names = new Set(['_ga', gaSessionCookieName()]);
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name === '_ga' || name?.startsWith('_ga_')) names.add(name);
  }
  const domains = cookieDomainsForHost(window.location.hostname);
  for (const name of Array.from(names)) {
    for (const domain of domains) {
      expireCookie(name, domain);
    }
  }
}

function disableGaAfterWithdrawal() {
  setGaDisabled(true);
  if (typeof window.gtag === 'function') {
    window.gtag('consent', 'update', { analytics_storage: 'denied' });
  }
  clearGaCookies();
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * GA4 on the production apex/www host only. The Google tag is not loaded until
 * the visitor accepts analytics cookies. Consent Mode denied defaults alone are
 * not used as a substitute for that gate.
 */
export function ProductionGoogleAnalytics() {
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(false);
  const [mount, setMount] = useState(false);
  const gaHasLoaded = useRef(false);
  const lastTrackedPath = useRef<string | null>(null);

  useEffect(() => {
    const hostOk = isProductionHmlHost();
    setMount(hostOk);
    if (!hostOk) return;

    const sync = () => {
      setEnabled(analyticsAllowed());
    };
    sync();
    window.addEventListener('hml-consent-change', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('hml-consent-change', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (!mount) return;

    if (!enabled) {
      if (gaHasLoaded.current) {
        disableGaAfterWithdrawal();
        lastTrackedPath.current = null;
      }
      return;
    }

    setGaDisabled(false);
    if (gaHasLoaded.current && typeof window.gtag === 'function') {
      window.gtag('consent', 'update', { analytics_storage: 'granted' });
      window.gtag('config', GA_ID, { anonymize_ip: true });
      lastTrackedPath.current = currentPath();
    }
  }, [enabled, mount]);

  useEffect(() => {
    if (!mount || !enabled) return;
    const path = currentPath();
    if (!gaHasLoaded.current) {
      gaHasLoaded.current = true;
      lastTrackedPath.current = path;
      return;
    }
    if (lastTrackedPath.current === path) return;
    lastTrackedPath.current = path;
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', 'page_view', {
      page_path: path,
      page_location: window.location.href,
      page_title: document.title,
    });
  }, [pathname, enabled, mount]);

  if (!mount || !enabled) return null;

  return (
    <>
      <Script id="gtag-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = gtag;
          gtag('consent', 'default', {
            analytics_storage: 'granted',
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied'
          });
          gtag('js', new Date());
        `}
      </Script>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
        strategy="afterInteractive"
      />
      <Script id="gtag-config" strategy="afterInteractive">
        {`
          gtag('consent', 'update', { analytics_storage: 'granted' });
          gtag('config', '${GA_ID}', { anonymize_ip: true });
        `}
      </Script>
    </>
  );
}
