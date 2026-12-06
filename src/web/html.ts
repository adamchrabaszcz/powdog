// What every part of the phone page (#150) shares: escaping, the brand files, the logo, a screen's
// fallback name. Plain TypeScript, no I/O.

import { DEFAULT_SCORING } from '../core/scoring/index.ts';

/** Times and dates on the page are Warsaw's, as in the menu bar. */
export const ZONE = DEFAULT_SCORING.daytime.timeZone;

/** One screen: its anchor and its tab. */
export interface Screen {
  id: string;
  label: string;
}

/** Text into HTML: every name and reason comes from data. */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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

/** The logo; decorative next to the written name, so no alternative text. */
export const logo = (size: number) => `<img class="logo" src="${BRAND.logo}" width="${size}" height="${size}" alt="">`;

/** A screen's own name, shown only where the bars can't follow the swipe (no scroll-driven animations). */
export const where = (label: string) => `<h2 class="where">${label}</h2>`;
