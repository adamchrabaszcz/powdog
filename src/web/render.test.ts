import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Mode, Score } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { BRAND, renderNoRun, renderPage } from './render.ts';

// The phone page (#150): made-up picks, the page read back as text.

const NOW = Date.parse('2026-11-30T12:00:00Z');
const score = (spotId: string, value: number, mode: Mode, over: Partial<Score> = {}): Score => ({
  spotId,
  date: '2026-11-30',
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going', 'sunny <and> calm'],
  ...over,
});
const day = (date: string, picks: Score[]) => ({ date, picks, nearMisses: [], best: picks[0]?.spotId ?? null });
const view = (over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-11-30T10:17:00.000Z',
  ageHours: 1.7,
  outOfDate: false,
  spotNames: { praded: 'Praděd', czarna: 'Czarna Góra', snieznik: 'Śnieżnik' },
  problems: [],
  homeBase: true,
  modes: {
    lift: [day('2026-11-30', [score('praded', 55, 'lift')])],
    splitboard: [day('2026-11-30', [])],
    dog: [day('2026-11-30', [score('czarna', 68, 'dog', { confidence: 'low', confidenceWhy: 'models say 8–32 cm' })])],
    piste: [day('2026-11-30', [score('snieznik', 60, 'piste')])],
  },
  ...over,
});
/** One screen's HTML, from its opening tag to the next screen. */
const screen = (page: string, id: string) => page.slice(page.indexOf(`id="${id}"`)).split('</section>\n<section')[0]!;

describe('renderPage', () => {
  it('is one whole page with no script, linking the brand files instead of carrying a copy (#156)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).not.toContain('<script');
    expect(page).not.toContain('<svg viewBox="0 0 100 100" role="img"'); // the logo stays in docs/brand/ only
    expect(page.match(/<img class="logo" src="\/brand\/logo-colour.svg"/g)).toHaveLength(3); // Best's header; More's header and About line
    expect(page).toContain('<link rel="apple-touch-icon" href="/brand/app-icon-180.png">');
    expect(page).toContain('<link rel="manifest" href="/brand/manifest.webmanifest">');
    expect(page).toContain('-apple-system,system-ui,Roboto'); // the phone's own font, nothing to download
  });

  it('keeps the header, tabs and dots in place: only the cards scroll (#157)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('.screen{flex:0 0 100%;height:100%;overflow:hidden;');
    // Up and down only, and only the vertical end held: a sideways swipe on the cards moves the screen (#160).
    expect(page).toContain('.screen>main{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;');
    expect(page).not.toContain('overscroll-behavior:contain');
    // Every screen is header, tabs, the scrolling cards, then the footer with the dots.
    for (const id of ['best', 'more']) expect(screen(page, id)).toMatch(/<header[^]*<nav class="tabs"[^]*<main>[^]*<\/main>\s*<footer>[^]*class="dots"/);
  });

  it('puts the screens in order, each marking itself in the tabs and the dots', () => {
    const page = renderPage(view(), NOW);
    expect(page.indexOf('id="best"')).toBeLessThan(page.indexOf('id="more"'));
    expect(screen(page, 'best')).toContain('<a href="#best" aria-current="page">Best</a><a href="#more">More</a>');
    expect(screen(page, 'more')).toContain('<a href="#best">Best</a><a href="#more" aria-current="page">More</a>');
    expect(screen(page, 'more')).toContain('aria-label="Screen 2 of 2"><span></span><span class="on"></span>');
  });

  it('shows the best pick first: where, when, the mode, how sure and why, its text escaped', () => {
    const best = screen(renderPage(view(), NOW), 'best');
    expect(best).toContain('Best · Mon 30 Nov · Splitboard with the dog');
    expect(best).toContain('<h1>Czarna Góra</h1><span class="score">68</span>');
    expect(best).toContain('<span class="conf low">low confidence</span>');
    expect(best).toContain('Under 70: not worth a trip yet');
    expect(best).toContain('<li>sunny &lt;and&gt; calm</li>');
    expect(best).toContain('<li class="muted">models say 8–32 cm</li></ul>'); // why, once: the word is in the top line
    expect(best).not.toContain('confidence low');
    expect(best).toContain('Run Mon 11:17 · 1.7 h ago');
  });

  it('lets a powder pick worth going for win over a higher Piste score', () => {
    const v = view();
    v.modes.dog = [day('2026-11-30', [score('czarna', 72, 'dog')])];
    v.modes.piste = [day('2026-11-30', [score('snieznik', 90, 'piste')])];
    expect(renderPage(v, NOW)).toContain('<h1>Czarna Góra</h1><span class="score">72</span>');
    expect(renderPage(v, NOW)).toContain('Worth going');
  });

  it('never shows yesterday’s pick after midnight', () => {
    const v = view({ modes: { lift: [day('2026-11-29', [score('praded', 95, 'lift')])], splitboard: [], dog: [], piste: [] } });
    expect(renderPage(v, NOW)).toContain('<h1>Nothing to pick</h1>');
  });

  it('shows an out-of-date run as such: a warning and no best pick', () => {
    const best = screen(renderPage(view({ outOfDate: true, ageHours: 9.2 }), NOW), 'best');
    expect(best).toContain(`Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old.`);
    // Readable in both themes (#152 review): white on a deep red, never on dark mode's light coral.
    expect(renderPage(view(), NOW)).toContain('.warn{margin:0;padding:12px 14px;border-radius:12px;background:#c0392b;color:#fff');
    expect(best).toContain('<h1>No current pick</h1>');
    expect(best).not.toContain('class="score"');
  });

  it('says when there’s no home base', () => {
    expect(renderPage(view({ homeBase: false }), NOW)).toContain('No home base: the drive doesn’t count');
    expect(renderPage(view(), NOW)).not.toContain('No home base');
  });

  it('sums up the snow coming: the snowfalls first, then the likeliest plan-ahead windows', () => {
    const snow = [{ range: 'Jeseníky', spotId: 'praded', from: '2026-11-30', until: '2026-12-01', cm: 20, lo: 16, hi: 24, byModel: {} }];
    const planAhead = { at: '2026-11-30T10:17:00.000Z', windows: [{ range: 'Karkonosze', spotId: 'snieznik', from: '2026-12-03', until: '2026-12-04', chancePct: 86, lo: 19, hi: 45, runs: 51 }] };
    const best = screen(renderPage(view({ snow, planAhead }), NOW), 'best');
    expect(best).toContain('<li><b>Jeseníky</b> 16–24 cm · Mon–Tue</li><li><b>Karkonosze</b> 86% of 20+ cm, most runs 19–45 cm · Thu 3–Fri 4 Dec</li>');
    expect(best).toMatch(/aria-label="Snow coming"><svg class="flake" width="28"[^>]*>.*<\/svg><div><h2>Snow coming<\/h2>/);
    expect(screen(renderPage(view(), NOW), 'best')).not.toContain('Snow coming');
  });

  it('keeps data problems and model coverage on the last screen, opening in place', () => {
    const coverage = [{ spotId: 'praded', model: 'icon_d2' as const, kind: 'area' as const }];
    const more = screen(renderPage(view({ problems: ['praded: <rain> missing'], coverage }), NOW), 'more');
    expect(more).toContain('<summary>Data problems <span class="muted">1</span></summary><ul><li>praded: &lt;rain&gt; missing</li></ul>');
    expect(more).toContain('<summary>Model coverage <span class="muted">1</span></summary>');
    expect(more).toContain('How it works');
    const empty = screen(renderPage(view(), NOW), 'more');
    expect(empty).toContain('No data problems');
    expect(empty).toContain('Every model covers every spot');
  });
});

describe('the brand files the page links (#156)', () => {
  // Served from docs/ (wrangler.jsonc "assets"), so /brand/x is docs/brand/x. Read as the menu bar's tests
  // read files: base64, the one form the project's Node types allow; a missing file throws.
  const read = (path: string) => {
    const base64 = readFileSync(new URL(`../../docs${path}`, import.meta.url)).toString('base64');
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  };

  it('all exist, and so do the icons the manifest names', () => {
    for (const path of Object.values(BRAND)) expect(read(path).length).toBeGreaterThan(0);
    const manifest = JSON.parse(read(BRAND.manifest)) as { start_url: string; display: string; icons: { src: string; sizes: string }[] };
    expect(manifest).toMatchObject({ start_url: '/', display: 'standalone' });
    expect(manifest.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512']);
    for (const icon of manifest.icons) expect(read(icon.src).length).toBeGreaterThan(0);
  });

  it('are the only files served: docs/.assetsignore lets through docs/brand/ alone', () => {
    expect(read('/.assetsignore').split('\n').filter((l) => l && !l.startsWith('#'))).toEqual(['*', '!brand/', '!brand/**']);
  });
});

describe('renderNoRun', () => {
  it('says the page fills after the first run', () => {
    expect(renderNoRun()).toContain('No run stored yet');
  });
});
