// What every part of the phone page (#150) shares: escaping, the brand files, the logo, a screen's
// fallback name. Plain TypeScript, no I/O.

import { DEFAULT_SCORING } from '../core/scoring/index.ts';

/** Times and dates on the page are Warsaw's, as in the menu bar. */
export const ZONE = DEFAULT_SCORING.daytime.timeZone;

/** One screen: its anchor and its tab. */
export interface Screen {
  id: string;
  label: string;
  /** A tab drawn as an icon only (#268): the label is then its name for screen readers. */
  icon?: string;
}

/** Text into HTML: every name and reason comes from data. */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * A link to a spot's page (#230), escaped for an attribute: `from` is the screen it was opened from, so the page's back
 * link returns there (#276, #375); `date` scrolls the page to that day's card.
 */
export const spotHref = (spotId: string, from: string, date?: string) => `/app/spot/${esc(encodeURIComponent(spotId))}?from=${esc(from)}${date ? `#${esc(date)}` : ''}`;

/**
 * The brand files, served as plain files from docs/brand/ (#156): public, and outside the MIT-licensed code
 * (README, Licence). The page links them and never carries a copy.
 */
export const BRAND = {
  logo: '/brand/logo-colour.svg',
  touchIcon: '/brand/app-icon-180.png',
  icon: '/brand/app-icon-192.png',
  manifest: '/brand/manifest.webmanifest',
};

/**
 * A page's head (#259): the phone's viewport, light and dark, the brand files linked and the page's own CSS
 * inline; the app page and the landing page share it.
 */
export const head = (css: string) => `<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f6f4ef" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#15181c" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-title" content="powdog">
<link rel="icon" href="${BRAND.icon}">
<link rel="apple-touch-icon" href="${BRAND.touchIcon}">
<link rel="manifest" href="${BRAND.manifest}">
<title>powdog</title>
<style>${css}</style>
</head>`;

/** The logo; decorative next to the written name, so no alternative text. */
export const logo = (size: number) => `<img class="logo" src="${BRAND.logo}" width="${size}" height="${size}" alt="">`;

/** A screen's own name, shown only where the bars can't follow the swipe (no scroll-driven animations). */
export const where = (label: string) => `<h2 class="where">${label}</h2>`;
