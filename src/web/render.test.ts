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
    expect(page.match(/<img class="logo" src="\/brand\/logo-colour.svg"/g)).toHaveLength(4); // the two small brands, Best's big header, the About line
    expect(page).toContain('<link rel="apple-touch-icon" href="/brand/app-icon-180.png">');
    expect(page).toContain('<link rel="manifest" href="/brand/manifest.webmanifest">');
    expect(page).toContain('-apple-system,system-ui,Roboto'); // the phone's own font, nothing to download
  });

  it('is one app frame: the top bar, the screens that slide, the bottom bar, each once (#162)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toMatch(/<body class="app">\s*<header class="top">[^]*<div class="screens">[^]*<\/div>\s*<footer class="bottom">[^]*<\/body>/);
    expect(page.match(/<nav class="tabs"/g)).toHaveLength(1);
    expect(page.match(/class="dots"/g)).toHaveLength(1);
    expect(page).toContain(
      '<a href="#best" class="t0">Best</a><a href="#snow" class="t1">Snow</a><a href="#more" class="t2">More</a><span class="line" aria-hidden="true"></span>',
    );
    expect(page.indexOf('id="best"')).toBeLessThan(page.indexOf('id="snow"'));
    expect(page.indexOf('id="snow"')).toBeLessThan(page.indexOf('id="more"'));
    expect(page.match(/<div class="dots" aria-hidden="true">(<span><\/span>)+/)![0].match(/<span>/g)).toHaveLength(3);
    expect(page).toContain('<p class="run">Run Mon 11:17 · 1.7 h ago</p>');
  });

  it('slides and scrolls only the content: up and down within a screen, sideways between them (#157, #160)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('body.app{display:flex;flex-direction:column;height:100dvh;overflow:hidden}');
    expect(page).toContain('.screen{flex:0 0 100%;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;');
    expect(page).not.toContain('overscroll-behavior:contain');
  });

  it('moves the tab underline and the dot pill with the swipe, and darkens the tab arrived at, with no script (#162)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('@supports (animation-timeline: scroll()) and (timeline-scope: none){');
    expect(page).toContain('.screens{scroll-timeline:--swipe x}');
    // Three screens: the underline moves two tab widths, the pill two dots (8 px and an 8 px gap each).
    expect(page).toContain('@keyframes line{from{transform:translateX(0)}to{transform:translateX(200%)}}');
    expect(page).toContain('@keyframes pill{from{transform:translateX(0)}to{transform:translateX(32px)}}');
    expect(page).toContain('gap:8px;width:max-content');
    expect(page).toContain('.dots span{width:8px;height:8px;border-radius:4px;');
    expect(page).toContain('.dots .pill{position:absolute;left:-5px;top:0;width:18px;height:8px;border-radius:4px;'); // centred over its dot
    expect(page).toContain('@keyframes tab0{0%{color:var(--ink)}50%{color:var(--muted)}}');
    expect(page).toContain('@keyframes tab1{0%{color:var(--muted)}50%{color:var(--ink)}100%{color:var(--muted)}}');
    expect(page).toContain('@keyframes tab2{50%{color:var(--muted)}100%{color:var(--ink)}}');
    // The small brand: as you swipe away from Best, or as Best's big header scrolls under the bar.
    expect(page).toContain('.brand.swipe{animation:show linear both;animation-timeline:--swipe;');
    expect(page).toContain('.brand.fold{animation:show linear both;animation-timeline:--hero;');
  });

  it('still says where you are without scroll-driven animations, or without timeline-scope to reach the bars (#163 review)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('@supports not ((animation-timeline: scroll()) and (timeline-scope: none)){\n.tabs .line,.dots .pill{display:none}\n.where{display:block}');
    expect(screen(page, 'more')).toContain('<h2 class="where">More</h2>');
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
    // A link to the Snow screen (#154), named by its heading and lines, no aria-label to hide them (#164 review).
    expect(best).toMatch(/<a class="card snow" href="#snow"><svg class="flake" width="28"[^>]*>.*<\/svg><div><h2>Snow coming<\/h2>/);
    // Above the best pick, where a phone shows it without scrolling (#162).
    expect(best.indexOf('Snow coming')).toBeLessThan(best.indexOf('class="card best"'));
    expect(screen(renderPage(view(), NOW), 'best')).not.toContain('Snow coming');
  });

  describe('the Snow screen (#154)', () => {
    const snow = [{ range: 'Jeseníky', spotId: 'praded', from: '2026-11-30', until: '2026-12-01', cm: 20, lo: 16, hi: 24, byModel: { icon_d2: 22, ecmwf_ifs: 18 } }];
    const planAhead = {
      at: '2026-11-30T10:17:00.000Z',
      windows: [
        { range: 'Karkonosze', spotId: 'snieznik', from: '2026-12-03', until: '2026-12-04', chancePct: 86, lo: 19, hi: 45, runs: 51 },
        { range: 'Jeseníky', spotId: 'praded', from: '2026-12-10', until: '2026-12-11', chancePct: 45, lo: 8, hi: 30, runs: 51 },
      ],
    };
    const page = () => screen(renderPage(view({ snow, planAhead }), NOW), 'snow');
    const cells = (card: string) => card.match(/<span class="strip" aria-hidden="true">(.*?)<\/span>/)![1]!.match(/<i[^>]*>/g)!;
    const cards = (v: Partial<LatestView>) => screen(renderPage(view(v), NOW), 'snow').split('<details class="card range">').slice(1);

    it('has one card per range, the forecast’s snowfalls first, a range’s snowfall and window together', () => {
      const cards = page().split('<details class="card range">').slice(1);
      expect(cards).toHaveLength(2);
      expect(cards[0]).toContain('<b>Jeseníky</b>');
      expect(cards[0]).toContain('<span class="lines"><span><b>16–24 cm</b> · Mon 30 Nov–Tue 1 Dec</span><span><b>45% · 8–30 cm</b> · Thu 10–Fri 11 Dec</span></span>');
      expect(cards[1]).toContain('<b>Karkonosze</b>');
      expect(cards[1]).toContain('<span><b>86% · 19–45 cm</b> · Thu 3–Fri 4 Dec</span>');
    });

    it('keeps the summary to phrasing content: no list or block inside it (#164 review)', () => {
      for (const card of cards({ snow, planAhead })) {
        const summary = card.slice(card.indexOf('<summary>'), card.indexOf('</summary>'));
        expect(summary).not.toMatch(/<(ul|li|div|p)[ >]/);
      }
    });

    it('draws the days nothing was read for hollow, never as no snow (#164 review)', () => {
      // Plan ahead read two days ago: its 15 days end two days before the strip's.
      const old = cards({ planAhead: { ...planAhead, at: '2026-11-28T10:07:00.000Z' } }).map(cells)[0]!;
      expect(old.slice(12)).toEqual(['<i>', '<i class="unread">', '<i class="unread">']);
      // No plan ahead: only the forecast's days 1–3 were read.
      const forecastOnly = cards({ snow }).map(cells)[0]!;
      expect(forecastOnly.slice(2, 4)).toEqual(['<i>', '<i class="unread">']);
      expect(forecastOnly.filter((c) => c === '<i class="unread">')).toHaveLength(12);
    });

    it('says the forecast’s snowfalls aren’t shown when the run is out of date, never “no big snowfall” (#164 review)', () => {
      const old = screen(renderPage(view({ outOfDate: true, ageHours: 9.2, snow: [] }), NOW), 'snow');
      expect(old).toContain(`<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old, so the forecast’s snowfalls aren’t shown.</p>`);
      expect(old).toContain('The forecast’s snowfalls aren’t shown.</p>');
      expect(old).not.toContain('No big snowfall');
      expect(old).not.toContain('Solid: the forecast’s snowfall.');
      // Plan ahead has its own age limit, so its cards still show; days 1–3 were read by neither, so they're hollow.
      const windows = cards({ outOfDate: true, ageHours: 9.2, snow: [], planAhead });
      expect(windows).toHaveLength(2);
      for (const card of windows) expect(cells(card).slice(0, 4)).toEqual(['<i class="unread">', '<i class="unread">', '<i class="unread">', expect.not.stringContaining('unread')]);
    });

    it('draws each range’s 15 days under one day axis from today: solid for the forecast, shaded by chance for plan ahead', () => {
      const snowScreen = page();
      expect(snowScreen).toContain('<div class="strip axis" aria-hidden="true"><i>M<b>30</b></i><i>T<b>1</b></i>');
      expect(snowScreen.match(/<div class="strip axis"[^]*?<\/div>/)![0].match(/<i>/g)).toHaveLength(15);
      const [jeseniky, karkonosze] = snowScreen.split('<details class="card range">').slice(1).map(cells);
      expect(jeseniky).toHaveLength(15);
      expect(jeseniky!.slice(0, 3)).toEqual(['<i class="fall">', '<i class="fall">', '<i>']);
      expect(jeseniky![10]).toBe('<i class="chance" style="--p:45%">');
      expect(karkonosze![3]).toBe('<i class="chance" style="--p:86%">');
      expect(karkonosze!.filter((c) => c !== '<i>')).toHaveLength(2);
      // Light and dark: the strips use the theme's colours, never a fixed one.
      expect(renderPage(view(), NOW)).toContain('.strip i.chance{background:color-mix(in srgb,var(--snow) var(--p),var(--line))}');
    });

    it('opens a card in place on the spot and the figures behind it, names escaped', () => {
      const v = view({ snow, planAhead, spotNames: { praded: 'Praděd <top>', snieznik: 'Śnieżnik' } });
      const jeseniky = screen(renderPage(v, NOW), 'snow').split('<details class="card range">')[1]!;
      expect(jeseniky).toContain('<li>Forecast, heaviest at Praděd &lt;top&gt;: about 20 cm</li><li class="muted">ICON-D2 22 cm · ECMWF 18 cm</li>');
      expect(jeseniky).toContain('<li>Plan ahead at Praděd &lt;top&gt;: 45% of 51 runs bring 20+ cm</li><li class="muted">Most runs 8–30 cm over the two days</li>');
      expect(page()).toContain('ECMWF’s ensemble, read Mon 11:17');
    });

    it('says when no snow is coming, and when plan ahead isn’t there', () => {
      expect(screen(renderPage(view({ planAhead: { at: planAhead.at, windows: [] } }), NOW), 'snow')).toContain(
        'No big snowfall in the forecast, and no 20+ cm likely in ECMWF’s ensemble outlook.',
      );
      const none = screen(renderPage(view(), NOW), 'snow');
      expect(none).toContain('No big snowfall in the forecast.</p>');
      expect(none).toContain('Plan ahead isn’t available now');
    });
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
