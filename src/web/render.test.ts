import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LiftStatus } from '../core/lift-status.ts';
import type { Mode, Score } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import type { Storm } from '../core/storms.ts';
import { HOME_SCRIPT, starButton } from './home-script.ts';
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
/** The link after an avalanche line without a level (#222). */
const LINK = ' <a href="https://www.avalanches.org/" target="_blank" rel="noopener">bulletins ↗</a>';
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
  it('is one whole page with one script, the home script exactly as hashed, at the end (ADR 0015), linking the brand files instead of carrying a copy (#156)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toMatch(/^<!doctype html>/);
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(page).toContain(`<script>${HOME_SCRIPT}</script>\n</body>`);
    expect(page).not.toMatch(/ on[a-z]+=/); // no inline handlers: the CSP allows none
    expect(page).not.toContain('<svg viewBox="0 0 100 100" role="img"'); // the logo stays in docs/brand/ only
    expect(page.match(/<img class="logo" src="\/brand\/logo-colour.svg"/g)).toHaveLength(4); // the two small brands, Best's big header, the About line
    expect(page).toContain('<link rel="apple-touch-icon" href="/brand/app-icon-180.png">');
    expect(page).toContain('<link rel="manifest" href="/brand/manifest.webmanifest">');
    expect(page).toContain('-apple-system,system-ui,Roboto'); // the phone's own font, nothing to download
  });

  it('is one app frame: the top bar, the screens that slide, the bottom bar, each once (#162)', () => {
    const page = renderPage(view(), NOW);
    // The plan-ahead stripe is defined once, first, for every striped bar (#174).
    expect(page).toMatch(/<body class="app">\s*<svg width="0" height="0" class="defs"[^]*?<\/svg>\s*<header class="top">[^]*<div class="screens">[^]*<\/div>\s*<p class="pagestatus"[^>]*><\/p>\s*<footer class="bottom">[^]*<\/body>/);
    expect(page.match(/<pattern id="plan"/g)).toHaveLength(1);
    expect(page.match(/<nav class="tabs"/g)).toHaveLength(1);
    expect(page.match(/class="dots"/g)).toHaveLength(1);
    // The swipe order; short mode tabs so eight fit a phone (#155, #268), the best pick's mode marked; Your spots and
    // More as icons, named for screen readers.
    const tabs = page.match(/<nav class="tabs" aria-label="Screens">(.*?)<span class="line"/)![1]!;
    expect(tabs.match(/<a /g)).toHaveLength(8);
    expect(tabs).toMatch(/^<a href="#best" class="t0">Best<\/a><a href="#fav" class="t1 icontab"><svg class="ico ico-star" width="18"[^]*?<\/svg><span class="sr">Your spots<\/span><\/a><a href="#snow" class="t2">Snow<\/a>/);
    expect(tabs).toContain(
      '<a href="#lift" class="t3">Lift</a><a href="#splitboard" class="t4">Split</a><a href="#dog" class="t5 win">Dog<span class="sr"> (best)</span></a><a href="#piste" class="t6">Piste</a>',
    );
    expect(tabs).toMatch(/<a href="#more" class="t7 icontab"><svg class="ico ico-more" width="18"[^]*?<\/svg><span class="sr">More<\/span><\/a>$/);
    const order = ['best', 'fav', 'snow', 'lift', 'splitboard', 'dog', 'piste', 'more'].map((id) => page.indexOf(`<section class="screen" id="${id}"`));
    expect(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!))).toBe(true);
    expect(page.match(/<div class="dots" aria-hidden="true">(<span><\/span>)+/)![0].match(/<span>/g)).toHaveLength(8);
    // One status line for the page (#268), outside the screens, just above the bottom bar.
    expect(page.match(/<[a-z]+ [^>]*data-page-status role="status"/g)).toHaveLength(1);
    expect(page).toContain('</div>\n<p class="pagestatus" data-page-status role="status" aria-live="polite"></p>\n<footer class="bottom">');
    expect(page).toContain('<p class="run">Run Mon 11:17 · 1.7 h ago</p>');
  });

  it('slides and scrolls only the content: up and down within a screen, sideways between them (#157, #160)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('.screen{flex:0 0 100%;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;');
    expect(page).not.toContain('overscroll-behavior:contain');
  });

  it('pins the phone page to the screen, so a keyboard has no page to scroll and leave scrolled (#319)', () => {
    // Measured on an iPhone 13 mini (home-screen app): the page measured 2213 px for a 664 px app, as WebKit counted
    // the screens' clipped content; iOS scrolled into that for the keyboard and held it (the bottom bar left halfway
    // up), however often a script scrolled back. Pinned, the page is the app's 664 px with nothing to scroll.
    const page = renderPage(view(), NOW);
    expect(page).toContain('body.app{position:fixed;inset:0;height:auto;display:flex;flex-direction:column;overflow:hidden}');
    // Neither earlier try comes back: a viewport height on the page, or a home-screen-only height.
    expect(page).not.toMatch(/100[dl]vh/);
    expect(page).not.toContain('display-mode:standalone){body.app');
  });

  it('moves the tab underline and the dot pill with the swipe, and darkens the tab arrived at, with no script (#162)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('@supports (animation-timeline: scroll()) and (timeline-scope: none){');
    expect(page).toContain('.screens{scroll-timeline:--swipe x}');
    // Eight screens (#268): the underline moves seven tab widths, the pill seven dots (8 px and an 8 px gap each).
    expect(page).toContain('@keyframes line{from{transform:translateX(0)}to{transform:translateX(700%)}}');
    expect(page).toContain('@keyframes pill{from{transform:translateX(0)}to{transform:translateX(112px)}}');
    expect(page).toContain('gap:8px;width:max-content');
    expect(page).toContain('.dots span{width:8px;height:8px;border-radius:4px;');
    expect(page).toContain('.dots .pill{position:absolute;left:-5px;top:0;width:18px;height:8px;border-radius:4px;'); // centred over its dot
    expect(page).toContain('@keyframes tab0{0%{color:var(--ink)}14.3%{color:var(--muted)}}');
    expect(page).toContain('@keyframes tab3{28.6%{color:var(--muted)}42.9%{color:var(--ink)}57.1%{color:var(--muted)}}');
    expect(page).toContain('@keyframes tab7{85.7%{color:var(--muted)}100%{color:var(--ink)}}');
    // The small brand: as you swipe away from Best, or as Best's big header scrolls under the bar.
    expect(page).toContain('.brand.swipe{animation:show linear both;animation-timeline:--swipe;');
    expect(page).toContain('.brand.fold{animation:show linear both;animation-timeline:--hero;');
  });

  it('still says where you are without scroll-driven animations, or without timeline-scope to reach the bars (#163 review)', () => {
    const page = renderPage(view(), NOW);
    expect(page).toContain('@supports not ((animation-timeline: scroll()) and (timeline-scope: none)){\n.tabs .line,.dots .pill{display:none}\n.where{display:block}');
    expect(screen(page, 'more')).toContain('<h2 class="where">More</h2>');
  });

  it('shows the best pick first, on its ridge: the mode, where, when, how sure, a gauge, and why with an icon each (#174)', () => {
    const best = screen(renderPage(view(), NOW), 'best');
    expect(best.indexOf('<article class="hero card best">')).toBeLessThan(best.indexOf('<nav class="tiles"'));
    expect(best).toContain('<svg class="ridge"');
    expect(best).toContain('<svg class="ico ico-dog" width="18"');
    expect(best).toContain('</svg>Best · Dog</span>');
    // How sure as dots alone, named for screen readers (#174 review).
    // The name links to the spot's page at that day, back to Best (#375).
    expect(best).toContain('<h1><a href="/app/spot/czarna?from=best#2026-11-30">Czarna Góra</a></h1><p class="muted">Mon 30 Nov · <span class="dots3 low" role="img" aria-label="low confidence"><i class="on"></i><i></i><i></i></span></p>');
    // The gauge says how far from worth going: no sentence for it (#174 review).
    expect(best).toContain('</span></p></div><svg class="gauge" width="88" height="88" viewBox="0 0 84 84" role="img" aria-label="score 68 of 100">');
    expect(best).not.toContain('short of worth going');
    expect(best).not.toContain('class="conf');
    // Why, short (design round 4): the day as icons, the avalanche line always in words; the rest a tap away, escaped.
    const why = best.match(/<details class="card why">[^]*?<\/details>/)![0];
    expect(why).toMatch(/^<details class="card why"><summary><span class="facts cols"><span class="fact" role="img" aria-label="avalanche level not available">/);
    expect(why).toContain(`<span>avalanche level not available: check the bulletin before going${LINK}</span></span></span>`);
    expect(why).toMatch(/<span class="reasons icons"><span class="li"><svg class="ico ico-avalanche"[^>]*>.*?<\/svg><span>avalanche level not available: check the bulletin before going </);
    expect(why).toContain('<span class="more muted">Reasons<span class="chev" aria-hidden="true">›</span></span></summary>');
    expect(why).toContain('<span>sunny &lt;and&gt; calm</span></li>');
    expect(why).toContain('<span>models say 8–32 cm</span></li></ul>');
    // The ridge sits behind the answer only, never behind the reasons.
    expect(best.indexOf('</article>')).toBeLessThan(best.indexOf('<details class="card why">'));
  });

  it('draws the best pick’s day as a row of icons from the run’s facts, its side’s snow and the user’s drive (design round 4)', () => {
    const f = { cloudPct: 10, sunFrom: 9, sunTo: 13, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: { flat: { freshCm: 15, quality: 'light' as const, surface: 'powder' as const, crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false } } };
    const v = view({ facts: { czarna: { '2026-11-30': f } }, driveHours: { czarna: 1.5 } });
    const why = screen(renderPage(v, NOW), 'best').match(/<details class="card why">[^]*?<\/details>/)![0];
    expect([...why.matchAll(/class="fact" role="img" aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'avalanche level not available',
      'sunny, sunniest 9:00–13:00',
      '15 cm fresh, light',
      'wind 12 km/h',
      '-8 to -3 °C',
      '1 h 30 min drive',
    ]);
    expect(why).toContain('<svg class="ico ico-sun"');
    // The snow number says its unit, small after it (#234).
    expect(why).toContain('<span class="num"><b>15</b><small>cm</small></span>');
  });

  it('draws a day above the clouds with its own sky icon, from the run’s sun share (#264)', () => {
    const f = { cloudPct: 95, sunFrom: 10, sunTo: 14, sunPct: 75, aboveClouds: true, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: {} };
    const why = screen(renderPage(view({ facts: { czarna: { '2026-11-30': f } } }), NOW), 'best').match(/<details class="card why">[^]*?<\/details>/)![0];
    expect(why).toContain('<svg class="ico ico-above-clouds"');
    expect(why).toContain('aria-label="sunny above the clouds, sunniest 10:00–14:00"');
  });

  it('lets a powder pick worth going for win over a higher Piste score', () => {
    const v = view();
    v.modes.dog = [day('2026-11-30', [score('czarna', 72, 'dog')])];
    v.modes.piste = [day('2026-11-30', [score('snieznik', 90, 'piste')])];
    const best = screen(renderPage(v, NOW), 'best');
    expect(best).toContain('Czarna Góra</a></h1>');
    expect(best).toContain('<svg class="gauge" width="88" height="88" viewBox="0 0 84 84" role="img" aria-label="score 72 of 100">');
  });

  it('has a tile per way of riding, each its best day, the best pick’s outlined, each leading to its screen (#174)', () => {
    const v = view();
    v.modes.lift = [day('2026-11-30', [score('praded', 55, 'lift')]), day('2026-12-01', [score('snieznik', 63, 'lift')])];
    const tiles = screen(renderPage(v, NOW), 'best').match(/<nav class="tiles"[^]*?<\/nav>/)![0];
    expect(tiles.match(/<a class="tile/g)).toHaveLength(4);
    // Lift's best day is the later one, with the higher score.
    expect(tiles).toContain('<a class="tile" href="#lift"><span class="tm"><span>Lift</span><svg class="ico ico-lift"');
    expect(tiles).toMatch(/href="#lift">.*?<span class="spot">Śnieżnik<\/span><span class="day">Tue 1 Dec<\/span>.*?aria-label="score 63 of 100"/);
    expect(tiles).toContain('<a class="tile best" href="#dog">');
    expect(tiles).toContain('href="#splitboard"><span class="tm"><span>Split</span><svg class="ico ico-splitboard" width="20" height="20" viewBox="0 0 24 24"');
    expect(tiles).toContain('<span class="day">Nothing worth going for</span>');
  });

  it('shows which day is good for what: a row per mode, a square per day, green from 70, the best pick outlined (#174)', () => {
    const v = view();
    v.modes.lift = [day('2026-11-30', [score('praded', 74, 'lift')]), day('2026-12-01', [])];
    const week = screen(renderPage(v, NOW), 'best').match(/<section class="card week"[^]*?<\/section>/)![0];
    expect(week).toContain('<div class="grid" style="--days:2"><span></span><span class="h">Mon<b>30</b></span><span class="h">Tue<b>1</b></span>');
    expect(week).toContain('<span class="m"><svg class="ico ico-lift" width="16"');
    expect(week).toContain('Lift</span><a class="cell worth best" href="#lift">74</a><a class="cell" href="#lift">–</a>');
    expect(week).toContain('Dog</span><a class="cell" href="#dog">68</a><span class="cell none"></span>');
    expect(week).not.toContain('class="legend"'); // the colours say it (#174 review)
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

  it('says when there’s no home base, with a button to set it from the phone’s location, once the welcome card is hidden (#170, #224)', () => {
    const without = screen(renderPage(view({ homeBase: false }), NOW, undefined, { welcomeHidden: true }), 'best');
    expect(without).toContain(
      '<div class="home"><p class="muted">No home base: the drive doesn’t count (split, dog and piste days).</p>' +
        '<button type="button" data-home>Set home from my location</button><span class="muted" data-home-status role="status"></span></div>',
    );
    expect(without).not.toContain('Welcome to powdog');
    const withHome = screen(renderPage(view(), NOW), 'best');
    expect(withHome).not.toContain('No home base');
    expect(withHome).not.toContain('data-home');
  });

  describe('the welcome card on Best (#224)', () => {
    const best = (over: Partial<LatestView>, n?: Parameters<typeof renderPage>[2], settings?: Parameters<typeof renderPage>[3]) =>
      screen(renderPage(view(over), NOW, n, settings), 'best');
    const card = (html: string) => html.match(/<section class="card welcome"[^]*?<\/section>/)![0];

    it('greets a new user under the hero: what powdog is, three first steps and Hide, in place of the “No home base” note', () => {
      const page = best({ homeBase: false });
      const welcome = card(page);
      expect(welcome).toContain('<h2>Welcome to powdog</h2><span class="act"><button type="button" data-hide-welcome>Hide</button><span class="muted" data-settings-status role="status"></span></span>');
      expect(welcome).toContain(
        '<p class="muted">Where and when the best snow is near you: lift days, splitboard and dog tours, sunny piste days. From free forecasts and avalanche bulletins.</p>',
      );
      const steps = [...welcome.matchAll(/<li[^>]*><svg class="ico ico-([a-z]+)"[^>]*>.*?<\/svg><span>([^<]+)<\/span>/g)].map((m) => [m[1], m[2]]);
      expect(steps).toEqual([
        ['pin', 'Set your home base, so the drive counts'],
        ['bell', 'Turn on notifications for powder alerts'],
        ['addhome', 'Add powdog to your home screen: iPhone Share → Add to Home Screen · Android ⋮ → Install app'],
      ]);
      expect(welcome).toContain('Set your home base, so the drive counts</span><button type="button" data-home>Set home from my location</button><span class="muted" data-home-status role="status"></span></li>');
      expect(welcome).toContain('Turn on notifications for powder alerts</span><a href="#more">More ›</a></li>');
      // Under the hero, before the tiles; the only home button on Best, so no separate note.
      expect(page.indexOf('</article>')).toBeLessThan(page.indexOf('<section class="card welcome"'));
      expect(page.indexOf('<section class="card welcome"')).toBeLessThan(page.indexOf('<nav class="tiles"'));
      expect(page).not.toContain('No home base');
      expect(page.match(/data-home>/g)).toHaveLength(1);
    });

    it('marks notifications done once they’re on, and hides adding to the home screen when opened from there, by CSS', () => {
      const on = card(best({ homeBase: false }, { state: 'on', topic: 'powdog-abcdefghijklmnopqrstu123' }));
      expect(on).toContain('Turn on notifications for powder alerts</span><b class="done">✓ on</b></li>');
      expect(on).not.toContain('href="#more"');
      expect(on).not.toContain('powdog-abc'); // the topic stays on More
      expect(card(best({ homeBase: false }, { state: 'connecting', topic: 'powdog-abcdefghijklmnopqrstu123' }))).toContain('<a href="#more">More ›</a>');
      expect(card(best({ homeBase: false }))).toContain('<li class="addhome">');
      expect(renderPage(view(), NOW)).toContain('@media (display-mode:standalone){.welcome .addhome{display:none}}');
    });

    it('goes away once a home base is set, or once hidden', () => {
      expect(best({ homeBase: true })).not.toContain('welcome');
      expect(best({ homeBase: true }, undefined, { welcomeHidden: true })).not.toContain('welcome');
      expect(best({ homeBase: false }, undefined, { welcomeHidden: true })).not.toContain('Welcome to powdog');
    });
  });

  it('says on More whether a home base is set, never where, with a button to update it (#170)', () => {
    const set = screen(renderPage(view({ homeBase: true }), NOW), 'more');
    expect(set).toContain(
      '<div class="row home"><span>Home base: set</span><button type="button" data-home>Update from my location</button><span class="muted" data-home-status role="status"></span></div>',
    );
    expect(screen(renderPage(view({ homeBase: false }), NOW), 'more')).toContain('<span>Home base: not set</span><button type="button" data-home>Update from my location</button>');
    // The view carries no coordinates, and the row shows none.
    expect(set.match(/<div class="row home">.*?<\/div>/)![0]).not.toMatch(/\d/);
  });

  describe('notifications on More (#172)', () => {
    const TOPIC = 'powdog-abcdefghijklmnopqrstu123';
    const more = (n?: Parameters<typeof renderPage>[2]) => screen(renderPage(view(), NOW, n), 'more');
    const button = (step: string, label: string) =>
      `<span class="act"><button type="button" data-notify="${step}">${label}</button><span class="muted" data-notify-status role="status"></span></span>`;

    it('off: says so, with a button to turn them on, and no topic', () => {
      for (const page of [more(), more({ state: 'off' })]) {
        expect(page).toContain(`<div class="row notify"><span>Notifications: off</span>${button('start', 'Turn on')}</div>`);
        expect(page).not.toContain('<code>');
        expect(page).not.toContain('ntfy://');
        expect(page).not.toContain('data-notify="test"');
      }
    });

    it('connecting: the steps, open, then Send test message, I got it and Cancel', () => {
      const page = more({ state: 'connecting', topic: TOPIC });
      expect(page).toContain('<span>Notifications: connecting</span>');
      const list = page.match(/<ol class="steps">[^]*?<\/ol>/)![0];
      expect(list).not.toContain('<details');
      expect(list).toContain(
        '<li>Install ntfy: <a href="https://apps.apple.com/app/ntfy/id1625396347">App Store</a> · <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy">Google Play</a></li>',
      );
      expect(list).toContain(`<li>Android: <a href="ntfy://ntfy.sh/${TOPIC}?display=powdog">Subscribe in ntfy</a>.`);
      expect(list).toContain(
        `iPhone: <span class="copy"><code>${TOPIC}</code><button type="button" data-copy>Copy</button><span class="muted" data-notify-status role="status"></span></span> then in ntfy tap +, paste, Subscribe</li>`,
      );
      expect(list).toContain('<li>Allow notifications when the app asks</li>');
      expect(list).toContain(`<li><span class="acts">${button('test', 'Send test message')}${button('confirm', 'I got it')}${button('off', 'Cancel')}</span></li></ol>`);
      expect(page).not.toContain('data-notify="start"');
    });

    it('on: Send test message and Turn off, the same steps behind “Connect another phone”', () => {
      const page = more({ state: 'on', topic: TOPIC });
      expect(page).toContain(`<div class="row notify"><span>Notifications: on</span><span class="acts">${button('test', 'Send test message')}${button('off', 'Turn off')}</span></div>`);
      expect(page).toMatch(/<details class="row"><summary>Connect another phone<\/summary><ol class="steps">[^]*?<code>powdog-abcdefghijklmnopqrstu123<\/code>[^]*?<\/ol><\/details>/);
      expect(page).not.toContain('data-notify="confirm"');
    });

    it('escapes the topic, in the code and the link: the owner’s was typed in by hand', () => {
      const page = more({ state: 'on', topic: 'my "topic" <b>&' });
      expect(page).toContain('<code>my &quot;topic&quot; &lt;b&gt;&amp;</code>');
      expect(page).toContain('<a href="ntfy://ntfy.sh/my%20%22topic%22%20%3Cb%3E%26?display=powdog">');
      expect(page).not.toContain('<b>&');
    });

    it('keeps the page’s rules: the one script, no inline handler', () => {
      const page = renderPage(view(), NOW, { state: 'connecting', topic: TOPIC });
      expect(page.match(/<script/g)).toHaveLength(1);
      expect(page).not.toMatch(/ on[a-z]+=/);
    });
  });

  it('sums up the snow coming as layered strips, the top three ranges, leading to Snow (#174)', () => {
    const snow = [{ range: 'Jeseníky', spotId: 'praded', from: '2026-11-30', until: '2026-12-01', cm: 20, lo: 16, hi: 24, byModel: {} }];
    const windows = ['Karkonosze', 'Krkonoše', 'Tatry'].map((range, i) => ({ range, spotId: 'snieznik', from: '2026-12-03', until: '2026-12-04', chancePct: 86 - i, lo: 19, hi: 45, runs: 51 }));
    const best = screen(renderPage(view({ snow, planAhead: { at: '2026-11-30T10:17:00.000Z', windows } }), NOW), 'best');
    const teaser = best.match(/<a class="card snow"[^]*?<\/a>/)![0];
    // Each range: its name, the words for screen readers, its strip of bars with their figures (design round 4).
    expect(teaser).toContain('<span class="trange"><b class="rname">Jeseníky</b><span class="sr">16–24 cm, Mon 30 Nov–Tue 1 Dec</span><svg class="strip"');
    expect(teaser).toMatch(/<text [^>]*class="fig">16–24<\/text>/);
    expect(teaser).toMatch(/fill="url\(#plan\)"\/><text [^>]*class="fig">19–45<\/text>.*?class="pct">86%<\/text>/);
    expect(teaser).not.toContain('Tatry');
    // A link to the Snow screen (#154), named by its heading and lines, no aria-label to hide them (#164 review).
    expect(teaser).toMatch(/^<a class="card snow" href="#snow"><span class="snow-head"><svg class="ico ico-fresh"[^>]*>.*?<\/svg><h2>Snow coming<\/h2>/);
    // At a glance first (#174): the answer, the tiles, then the snow and the week.
    expect(best.indexOf('<nav class="tiles"')).toBeLessThan(best.indexOf('Snow coming'));
    expect(best.indexOf('Snow coming')).toBeLessThan(best.indexOf('<section class="card week"'));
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
    /**
     * Each of a strip's 15 days as drawn (design round 4): 'snow' under a forecast bar, 'plan' under a striped
     * one, '·' a thin line (read, no snow), '○' hollow (nothing read). Read back from the SVG's rects.
     */
    const cells = (card: string) => {
      const svg = card.match(/<svg class="strip"[^]*?<\/svg>/)![0];
      const out = Array<string>(15).fill('?');
      // Window bars (rx 4) and day bars (rx 3, #178) alike; a cap has no fill of its own.
      for (const m of svg.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="[\d.]+" rx="[34]" fill="([^"]+)"/g)) {
        const from = (Number(m[1]) - 2) / 20;
        for (let i = from; i < from + (Number(m[2]) + 4) / 20; i++) out[i] = m[3] === 'url(#plan)' ? 'plan' : 'snow';
      }
      for (const m of svg.matchAll(/<rect x="([\d.]+)" y="41" width="16" height="3" rx="1.5" fill="var\(--track\)"/g)) out[(Number(m[1]) - 2) / 20] = '·';
      for (const m of svg.matchAll(/<rect x="([\d.]+)" y="40.5" width="15" height="3" rx="1.5" fill="none"/g)) out[(Number(m[1]) - 2.5) / 20] = '○';
      return out;
    };
    const cards = (v: Partial<LatestView>) => screen(renderPage(view(v), NOW), 'snow').split('<details class="card range">').slice(1);

    it('has one card per range, the forecast’s snowfalls first, a range’s snowfall and window together', () => {
      const cards = page().split('<details class="card range">').slice(1);
      expect(cards).toHaveLength(2);
      expect(cards[0]).toContain('<b>Jeseníky</b>');
      // A range with both: two bars on its strip, each with its figure on top (design round 4), and the same as words.
      expect(cards[0]).toContain('<span class="sr">16–24 cm, Mon 30 Nov–Tue 1 Dec; 45% chance of 20+ cm, 8–30 cm, Thu 10–Fri 11 Dec</span><svg class="strip"');
      expect(cards[0]).toMatch(/class="fig">16–24<\/text>.*class="fig">8–30<\/text>.*class="pct">45%<\/text>/);
      expect(cards[1]).toContain('<b>Karkonosze</b>');
      expect(cards[1]).toMatch(/class="fig">19–45<\/text>.*class="pct">86%<\/text>/);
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
      expect(old.slice(12)).toEqual(['·', '○', '○']);
      // No plan ahead: only the forecast's days 1–3 were read.
      const forecastOnly = cards({ snow }).map(cells)[0]!;
      expect(forecastOnly.slice(0, 4)).toEqual(['snow', 'snow', '·', '○']);
      expect(forecastOnly.filter((c) => c === '○')).toHaveLength(12);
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
      for (const card of windows) expect(cells(card).slice(0, 4)).toEqual(['○', '○', '○', expect.not.stringContaining('○')]);
    });

    it('draws each range’s 15 days under one day axis from today: a bar per snowfall as tall as its cm, solid for the forecast, striped for plan ahead (design round 4)', () => {
      const snowScreen = page();
      expect(snowScreen).toContain('<div class="strip axis" aria-hidden="true"><i>M<b>30</b></i><i>T<b>1</b></i>');
      expect(snowScreen.match(/<div class="strip axis"[^]*?<\/div>/)![0].match(/<i>/g)).toHaveLength(15);
      const [jeseniky, karkonosze] = snowScreen.split('<details class="card range">').slice(1).map(cells);
      expect(jeseniky).toEqual(['snow', 'snow', '·', '·', '·', '·', '·', '·', '·', '·', 'plan', 'plan', '·', '·', '·']);
      expect(karkonosze!.filter((c) => c === 'plan')).toEqual(['plan', 'plan']);
      // As tall as the likely cm on one 0–50 cm scale: 20 cm lower than 32.
      const top = (card: string) => Number(card.match(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="[\d.]+" rx="4"/)![1]);
      const [j, k] = snowScreen.split('<details class="card range">').slice(1);
      expect(top(j!)).toBeGreaterThan(top(k!));
      // The legend, once, at the bottom (#102): each mark as the strips draw it, with a word or two.
      expect(snowScreen.match(/<p class="snowkey muted"/g)).toHaveLength(1);
      expect(snowScreen).toMatch(/<p class="snowkey muted"[^]*?<p class="note muted">/);
      expect(snowScreen).toMatch(/fill="url\(#plan\)"\/><\/svg>Plan ahead/);
      expect(snowScreen).toMatch(/class="cap"\/>[^]*?<\/svg>Snowier runs/);
      expect(snowScreen).toContain('</svg>Chance of 10+ cm</span>');
      expect(snowScreen).not.toContain('class="key');
      // Under the cards only what they don't show (#174 review): where plan ahead comes from, and how old it is.
      expect(snowScreen).toContain('<p class="note muted">Plan ahead: ECMWF’s ensemble, read Mon 11:17.</p>');
      // Light and dark: the bars and the stripe use the theme's colours, never a fixed one.
      expect(renderPage(view(), NOW)).toMatch(/<pattern id="plan"[^]*?fill="var\(--snow\)"/);
    });

    describe('each whole storm (#196)', () => {
      // Jeseníky: a storm from the forecast (Mon 30–Tue 1) into plan ahead (Wed 2–Thu 3), then one only in plan
      // ahead (Thu 10–Fri 11). Karkonosze: one in plan ahead carried from before the runs, the days' medians only.
      const crossing: Storm = {
        from: '2026-11-30',
        until: '2026-12-03',
        forecastUntil: '2026-12-01',
        models: { icon_d2: 22, ecmwf_ifs: 18 },
        forecastCm: 20,
        plan: { from: '2026-12-02', until: '2026-12-03', lo: 2, likely: 6, hi: 15, chancePct: 10, runs: 51 },
        totalCm: 26,
        stillSnowing: false,
        spots: { forecast: 'praded', plan: 'praded' },
      };
      const later: Storm = {
        from: '2026-12-10',
        until: '2026-12-11',
        models: {},
        forecastCm: 0,
        plan: { from: '2026-12-10', until: '2026-12-11', lo: 20, likely: 45, hi: 70, chancePct: 27, runs: 51 },
        totalCm: 45,
        stillSnowing: false,
        spots: { plan: 'praded' },
      };
      const medians: Storm = { from: '2026-12-03', until: '2026-12-04', models: {}, forecastCm: 0, plan: { from: '2026-12-03', until: '2026-12-04', likely: 12 }, totalCm: 12, stillSnowing: false, spots: { plan: 'snieznik' } };
      const storms = { Jeseníky: [crossing, later], Karkonosze: [medians] };
      const detailOf = (card: string) => card.slice(card.indexOf('<div class="detail">'));
      const opened = (v: Partial<LatestView> = {}) => cards({ snow, planAhead, storms, spotNames: { praded: 'Praděd <top>', snieznik: 'Śnieżnik' }, ...v }).map(detailOf);

      it('opens a card in place on a group per storm, headed by its days and total, its spot pinned and escaped', () => {
        const [jeseniky] = opened();
        expect(jeseniky).toMatch(
          /^<div class="detail"><p class="grouphead"><b>Mon 30 Nov–Thu 3 total<\/b><span class="at muted"><svg class="ico ico-pin"[^>]*>.*?<\/svg>Praděd &lt;top&gt;<\/span><\/p><p class="groupsub muted">Each model Mon–Tue \+ likely Wed–Thu on top<\/p><svg class="bars"/,
        );
        expect(jeseniky).toContain('<p class="grouphead"><b>Thu 10–Fri 11 total</b>');
        // The old groups are gone.
        expect(jeseniky).not.toContain('Forecast · each model');
        expect(jeseniky).not.toContain('Plan ahead · 45%');
        // A crossing storm's two spots both pinned when they differ.
        const two = opened({ storms: { Jeseníky: [{ ...crossing, spots: { forecast: 'praded', plan: 'snieznik' } }] } })[0]!;
        expect(two).toMatch(/<\/svg>Praděd &lt;top&gt; · Śnieżnik<\/span>/);
      });

      it('stacks plan ahead’s likely on each model’s bar, striped, square where they meet, the figure the whole bar’s', () => {
        const [jeseniky] = opened();
        const group = jeseniky!.slice(0, jeseniky!.indexOf('Thu 10–Fri 11'));
        const bar = group.match(
          /<path d="M([\d.]+) ([\d.]+)H[\d.]+V[\d.]+A4 4 [^"]*Z" fill="var\(--snow\)"\/><path d="M[\d.]+ [\d.]+A[\d.]+ [\d.]+ 0 0 1 [\d.]+ ([\d.]+)H[^"]*V([\d.]+)H[\d.]+Z" fill="url\(#plan\)"\/><text [^>]*class="fig">28<\/text><text [^>]*>ICON-D2<\/text>/,
        )!;
        // The solid part's top is square (no arc before its first line) and meets the striped part's square bottom.
        expect(bar[4]).toBe(bar[2]);
        // One scale for the card, up to its biggest bar (Thu 10–Fri 11's high, 70 cm): 28 cm stands 23 of 58 high.
        expect(Number(bar[3])).toBeCloseTo(64 - (28 / 70) * 58, 1);
        expect(group).toMatch(/class="fig">24<\/text><text [^>]*>ECMWF<\/text>/);
        // A storm only in the forecast: plain bars, rounded as before.
        const alone = opened({ storms: { Jeseníky: [{ ...crossing, until: '2026-12-01', stillSnowing: true }].map(({ plan: _, ...x }) => x) } })[0]!;
        expect(alone).toContain('<p class="groupsub muted">Each model Mon–Tue, still snowing</p>');
        expect(alone).toMatch(/<rect [^>]*rx="4" fill="var\(--snow\)"\/><text [^>]*class="fig">22<\/text>/);
        expect(alone).not.toMatch(/<path [^>]*fill="(var\(--snow\)|url\(#plan\))"/);
      });

      it('shows a storm only in plan ahead as the runs’ low, likely and high, and as the days’ medians without the runs', () => {
        const [jeseniky, karkonosze] = opened();
        const later = jeseniky!.slice(jeseniky!.indexOf('Thu 10–Fri 11'));
        expect(later).toContain('<p class="groupsub muted">Plan ahead · 27% of 51 runs</p>');
        expect(later).toMatch(/fill="url\(#plan\)"\/><text [^>]*class="fig">20<\/text><text [^>]*>low<\/text>.*class="fig">45<\/text><text [^>]*>likely<\/text>.*class="fig">70<\/text><text [^>]*>high<\/text>/);
        expect(karkonosze).toContain('<b>Thu 3–Fri 4 total</b><span class="at muted"><svg class="ico ico-pin"');
        expect(karkonosze).toContain('Śnieżnik</span></p><p class="groupsub muted">Plan ahead · likely, from the days’ medians</p>');
        expect(karkonosze!.match(/class="fig">/g)).toHaveLength(1);
        expect(karkonosze).toMatch(/class="fig">12<\/text><text [^>]*>likely<\/text>/);
      });

      it('opens a card on its plan-ahead window when no day reaches a storm, never empty (#196 review)', () => {
        // A split ensemble: Karkonosze's window has an 86% chance of 20+ cm, but no day's median reaches 3 cm.
        const karkonosze = opened({ storms: {} })[1]!;
        expect(karkonosze).toMatch(
          /^<div class="detail"><p class="grouphead"><b>Thu 3–Fri 4 total<\/b><span class="at muted"><svg class="ico ico-pin"[^>]*>.*?<\/svg>Śnieżnik<\/span><\/p><p class="groupsub muted">Plan ahead · 86% of 51 runs<\/p><svg class="bars"/,
        );
        expect(karkonosze).toMatch(/fill="url\(#plan\)"\/><text [^>]*class="fig">19<\/text><text [^>]*>low<\/text>.*class="fig">32<\/text><text [^>]*>likely<\/text>.*class="fig">45<\/text><text [^>]*>high<\/text>/);
        // Its strip draws no storm line for it.
        expect(cards({ snow, planAhead, storms: {} })[1]!.match(/<svg class="strip"[^]*?<\/svg>/)![0]).not.toContain('<line ');
        // A window that a storm covers is that storm's group, not one more.
        expect(opened()[1]!.match(/<p class="grouphead">/g)).toHaveLength(1);
        // Neither a storm nor a window: nothing to open on.
        expect(cards({ snow, storms: {} }).map(detailOf)[0]).toMatch(/^<div class="detail"><\/div><\/details>/);
      });

      it('adds the plan-ahead window as its own group, in date order, when no storm covers its days (#196 review)', () => {
        // Jeseníky: a storm in the forecast, Mon 30–Tue 1; plan ahead's window Sat 5–Sun 6, no storm there.
        const forecastOnly: Storm = { ...crossing, until: '2026-12-01', totalCm: 20 };
        delete forecastOnly.plan;
        const window = { range: 'Jeseníky', spotId: 'praded', from: '2026-12-05', until: '2026-12-06', chancePct: 45, lo: 8, hi: 30, runs: 51 };
        const [jeseniky] = opened({ planAhead: { at: planAhead.at, windows: [window] }, storms: { Jeseníky: [forecastOnly] } });
        expect([...jeseniky!.matchAll(/<p class="grouphead"><b>([^<]+)<\/b>/g)].map((m) => m[1])).toEqual(['Mon 30 Nov–Tue 1 total', 'Sat 5–Sun 6 total']);
        const second = jeseniky!.slice(jeseniky!.indexOf('Sat 5–Sun 6 total'));
        expect(second).toMatch(/^Sat 5–Sun 6 total<\/b><span class="at muted"><svg class="ico ico-pin"[^>]*>.*?<\/svg>Praděd &lt;top&gt;<\/span><\/p><p class="groupsub muted">Plan ahead · 45% of 51 runs<\/p><svg class="bars"/);
        expect(second).toMatch(/fill="url\(#plan\)"\/><text [^>]*class="fig">8<\/text><text [^>]*>low<\/text>.*class="fig">19<\/text><text [^>]*>likely<\/text>.*class="fig">30<\/text><text [^>]*>high<\/text>/);
      });

      it('draws a line under each storm on the strip, solid over the forecast, dashed over plan ahead, its total under it', () => {
        const d = (cm: number, hi: number, chancePct: number) => ({ cm, hi, chancePct });
        const v: Partial<LatestView> = {
          snow,
          storms,
          planAhead: { ...planAhead, days: { praded: { '2026-12-02': d(4, 14, 45), '2026-12-03': d(4, 10, 40), '2026-12-10': d(20, 30, 78), '2026-12-11': d(25, 40, 80) } } },
          forecastDays: { praded: { '2026-11-30': { cm: 6, lo: 4, hi: 8 }, '2026-12-01': { cm: 14, lo: 10, hi: 18 }, '2026-12-02': { cm: 0, lo: null, hi: null } } },
        };
        const s = cards(v)[0]!.match(/<svg class="strip"[^]*?<\/svg>/)![0];
        expect(s).toContain('viewBox="0 -28 300 110"'); // room for the lines under the dots
        expect(s).toContain(
          '<line x1="3.5" y1="64" x2="40" y2="64" stroke="var(--snow)" stroke-width="3" stroke-linecap="round"/><line x1="40" y1="64" x2="78" y2="64" stroke="var(--snow)" stroke-width="3" stroke-dasharray="4 3"/><text x="40" y="78" text-anchor="middle" class="fig">≈26 cm</text>',
        );
        // Two days: the figure alone, so it fits.
        expect(s).toContain('<line x1="202" y1="64" x2="238" y2="64" stroke="var(--snow)" stroke-width="3" stroke-dasharray="4 3"/><text x="220" y="78" text-anchor="middle" class="fig">≈45</text>');
        // And in words: each storm after its days.
        expect(cards(v)[0]).toContain('Mon 30 Nov–Thu 3: about 26 cm (models 24–28 with plan ahead’s likely); Thu 10–Fri 11: about 45 cm (plan ahead’s likely)</span>');
        // Best's teaser draws the same strip.
        expect(screen(renderPage(view(v), NOW), 'best')).toContain('class="fig">≈26 cm</text>');
        // No storm, no room for one.
        expect(cards({ ...v, storms: {} })[0]).toContain('viewBox="0 -28 300 88"');
      });

      it('says what a storm’s line is in the legend', () => {
        expect(screen(renderPage(view({ snow, planAhead, storms }), NOW), 'snow')).toMatch(
          /<svg width="24" height="16" viewBox="0 0 24 16"><line [^>]*stroke-linecap="round"\/><line [^>]*stroke-dasharray="4 3"\/><\/svg>A storm: opened, each total covers it<\/span>/,
        );
      });
    });

    describe('snow per day, the real shape of what’s coming (#178, design round 5 B)', () => {
      const d = (cm: number, hi: number, chancePct: number) => ({ cm, hi, chancePct });
      const perDay = (): Partial<LatestView> => ({
        snow,
        planAhead: { ...planAhead, days: { praded: { '2026-12-03': d(4, 14, 45), '2026-12-04': d(0, 0, 0), '2026-12-10': d(12, 30, 78) }, snieznik: { '2026-12-03': d(9, 22, 60) } } },
        forecastDays: { praded: { '2026-11-30': { cm: 6, lo: 4, hi: 8 }, '2026-12-01': { cm: 18, lo: 14, hi: 22 }, '2026-12-02': { cm: 0, lo: null, hi: null } } },
      });
      const jeseniky = () => cards(perDay())[0]!;
      const strip = (card: string) => card.match(/<svg class="strip"[^]*?<\/svg>/)![0];

      it('puts the short-range runs’ cap and chance on the forecast’s days, as plan ahead’s (#102)', () => {
        const shortRange = { days: { praded: { '2026-12-01': { hi: 26, chancePct: 75, runs: 60 } } }, twoDays: {} };
        const card = cards({ ...perDay(), shortRange })[0]!;
        const s = strip(card);
        // Tue 1: the cap up to 26 cm behind the 18 cm bar, and a dot three quarters full.
        expect(s).toMatch(/<rect x="22" y="[\d.]+" width="16" height="[\d.]+" rx="3" class="cap"\/><rect x="22" [^>]*fill="var\(--snow\)"\/>/);
        expect(s.match(/<circle cx="30" cy="54"/g)).toHaveLength(1);
        expect(card).toContain('Tue 1: 18 cm, up to 26, 75% chance of 10+');
        // Mon 30 has no runs: its bar alone, no dot.
        expect(s).not.toMatch(/<circle cx="10" /);
        // The note says where days 1–3's runs come from.
        expect(screen(renderPage(view({ ...perDay(), shortRange }), NOW), 'snow')).toContain('Days 1–3: ICON’s ensembles, read every run. Plan ahead:');
      });

      it('draws the forecast’s days as solid bars as tall as each day’s cm, the figure on top', () => {
        const s = strip(jeseniky());
        const solid = [...s.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="16" height="[\d.]+" rx="3" fill="var\(--snow\)"\/>/g)];
        expect(solid.map((m) => Number(m[1]))).toEqual([2, 22]); // Mon 30 and Tue 1; Wed 2 had none
        expect(Number(solid[1]![2])).toBeLessThan(Number(solid[0]![2])); // 18 cm taller than 6
        expect(s).toMatch(/class="fig">6<\/text>.*class="fig">18<\/text>/);
        expect(s).toContain('<rect x="42" y="41" width="16" height="3" rx="1.5" fill="var(--track)"/>'); // Wed 2: read, no snow
      });

      it('draws plan ahead’s days striped as tall as the likely cm, a cap to what the snowier runs bring, a dot filling with the chance', () => {
        const s = strip(jeseniky());
        // Thu 3: 4 cm likely, up to 14, 45% (a half-filled dot); Thu 10: 12 cm, up to 30, 78% (three quarters).
        expect(s).toMatch(/<rect x="62" y="[\d.]+" width="16" height="[\d.]+" rx="3" class="cap"\/><rect x="62" y="[\d.]+" width="16" height="[\d.]+" rx="3" fill="url\(#plan\)"\/>/);
        expect(s.match(/class="cap"/g)).toHaveLength(2); // Fri 4 has nothing to cap
        expect(s.match(/<circle [^>]*fill="none" stroke="var\(--snow\)"/g)).toHaveLength(3); // a dot under each plan-ahead day
        expect(s).toMatch(/<path d="M70 54L70 50A4 4 0 0 1 70 58Z" fill="var\(--snow\)"\/>/); // half
        expect(s).toMatch(/class="fig">12<\/text>/);
        expect(s).not.toContain('class="pct"'); // no pill: the dots carry the chance
      });

      it('tells screen readers each day with snow or a chance of it', () => {
        expect(jeseniky()).toContain(
          '<span class="sr">Mon 30: 6 cm; Tue 1: 18 cm; Thu 3: likely 4 cm, up to 14, 45% chance of 10+; Thu 10: likely 12 cm, up to 30, 78% chance of 10+; Thu 10–Fri 11: about 19 cm (plan ahead’s likely)</span>',
        );
      });

      it('keeps the window when plan ahead, carried from before the deploy, has no days, though the forecast has (#179 review)', () => {
        const carried = cards({ ...perDay(), planAhead })[0]!; // forecastDays, but plan ahead without days
        expect(strip(carried)).toContain('fill="url(#plan)"');
        expect(strip(carried)).toContain('class="pct">45%</text>');
        expect(carried).toContain('45% chance of 20+ cm, 8–30 cm, Thu 10–Fri 11 Dec');
      });

      it('draws a plan-ahead day without figures hollow, never as no snow (#179 review)', () => {
        // Jeseníky's plan-ahead days are the 3rd, 4th and 10th: from the 3rd on, every other day is unread.
        const marks = cells(jeseniky());
        expect(marks.slice(0, 3)).toEqual(['snow', 'snow', '·']); // Wed 2: the forecast read it, no snow
        expect(marks.slice(5, 10)).toEqual(['○', '○', '○', '○', '○']); // 5–9 Dec: no figures
        expect(marks[14]).toBe('○'); // day 15, never whole in the ensemble
        // A spot the ensemble had no data for at all: its days from plan ahead's first day are hollow too.
        const v = perDay();
        delete v.planAhead!.days!.praded;
        const unknown = cards(v).map(cells)[0]!;
        expect(unknown.slice(0, 3)).toEqual(['snow', 'snow', '·']);
        expect(unknown.slice(3).every((m) => m === '○' || m === 'plan')).toBe(true);
      });

      it('keeps the window bars for a run from before it, and draws the same on Best’s teaser', () => {
        expect(strip(cards({ snow, planAhead })[0]!)).toContain('class="pct">45%</text>'); // the window's pill
        const teaser = screen(renderPage(view(perDay()), NOW), 'best').match(/<a class="card snow"[^]*?<\/a>/)![0];
        expect(teaser).toContain('class="cap"');
      });

      it('puts what comes soonest and most first, on the Snow screen and in Best’s teaser (#183)', () => {
        // No big snowfall: two windows, Karkonosze the likelier, but only Jeseníky has snow in the next days.
        const v: Partial<LatestView> = {
          snow: [],
          planAhead: { ...planAhead, days: perDay().planAhead!.days! },
          forecastDays: { praded: { '2026-11-30': { cm: 6, lo: 4, hi: 8 } }, snieznik: { '2026-11-30': { cm: 0, lo: null, hi: null } } },
        };
        const names = (html: string) => [...html.matchAll(/<b(?: class="rname")?>(Jeseníky|Karkonosze)<\/b>/g)].map((m) => m[1]);
        expect(names(screen(renderPage(view(v), NOW), 'snow'))).toEqual(['Jeseníky', 'Karkonosze']);
        expect(names(screen(renderPage(view(v), NOW), 'best').match(/<a class="card snow"[^]*?<\/a>/)![0])).toEqual(['Jeseníky', 'Karkonosze']);
        // Without the forecast's days (a run before #178), the order it had: the likelier window first.
        expect(names(screen(renderPage(view({ ...v, forecastDays: {} }), NOW), 'snow'))).toEqual(['Karkonosze', 'Jeseníky']);
      });

      it('keeps the days in sight while the ranges scroll: the axis sticks under the tabs', () => {
        expect(screen(renderPage(view(perDay()), NOW), 'snow')).toContain('<div class="snowhead"><div class="strip axis"');
        expect(renderPage(view(), NOW)).toContain('.snowhead{position:sticky;top:0;');
      });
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

  describe('a screen per mode (#155)', () => {
    const out = score('snieznik', 0, 'lift', {
      excluded: true,
      scoreIfAllowed: 74,
      failedRules: 1,
      notes: 1,
      reasons: ['avalanche level 3: <too> risky', 'avalanche level 3 (considerable): check the bulletin', 'deep fresh snow'],
    });
    const lift = () => [
      { date: '2026-11-30', picks: [score('praded', 82, 'lift'), score('czarna', 61, 'lift', { confidence: 'medium' })], nearMisses: [out], best: 'praded' },
      day('2026-12-01', []),
    ];
    const modeView = (over: Partial<LatestView> = {}) => view({ modes: { ...view().modes, lift: lift() }, ...over });

    it('has its name (its meaning for screen readers, #268), then a card per day: where, the score and how sure, “Best” on the best pick of all', () => {
      const liftScreen = screen(renderPage(modeView(), NOW), 'lift');
      expect(liftScreen).toContain('id="lift" aria-label="Lift powder"><div class="content">\n<h2 class="title"><svg class="ico ico-lift" width="22"');
      expect(liftScreen).toContain('</svg>Lift</h2>');
      expect(screen(renderPage(modeView(), NOW), 'dog')).toContain('id="dog" aria-label="Splitboard with the dog"><div class="content">\n<h2 class="title"><svg class="ico ico-dog" width="22"');
      // The day's spot big, with its gauge; how sure as dots and a word (#174).
      expect(liftScreen).toContain(
        '<summary><span class="kicker"><span>Mon 30 Nov <b class="chip">Best</b></span><span class="dots3 high" role="img" aria-label="high confidence"><i class="on"></i><i class="on"></i><i class="on"></i></span></span>' +
          `<span class="headline"><span><span class="named"><a href="/app/spot/praded?from=lift#2026-11-30"><b class="spot">Praděd</b></a>${starButton('praded', false, 'Praděd')}</span></span><svg class="gauge" width="72" height="72" viewBox="0 0 84 84" role="img" aria-label="score 82 of 100">`,
      );
      // A day with nothing to open is a plain card.
      expect(liftScreen).toContain('<div class="card day"><span class="kicker"><span>Tue 1 Dec</span></span><span class="nothing muted">Nothing worth going for</span></div>');
      expect(screen(renderPage(modeView(), NOW), 'dog')).not.toContain('chip');
      // The best pick's tab is marked, here Lift.
      expect(renderPage(modeView(), NOW)).toContain('<a href="#lift" class="t3 win">Lift<span class="sr"> (best)</span></a>');
    });

    it('links a spot’s name to its page, back to this screen, with its star a separate button beside it (#375)', () => {
      const split = view({ modes: { ...view().modes, splitboard: lift().map((d) => ({ ...d, picks: d.picks.map((s) => ({ ...s, mode: 'splitboard' as const })) })) } });
      const splitScreen = screen(renderPage(split, NOW), 'splitboard');
      expect(splitScreen).toContain('<a href="/app/spot/praded?from=splitboard#2026-11-30"><b class="spot">Praděd</b></a>');
      expect(splitScreen).toContain('<a href="/app/spot/czarna?from=splitboard#2026-11-30">Czarna Góra</a>');
      // The star is a button after the link, never inside it.
      expect(splitScreen).toContain(`</a>${starButton('praded', false, 'Praděd')}</span>`);
      expect(splitScreen).not.toMatch(/<a [^>]*>[^<]*<button/);
    });

    it('opens a day in place: the reasons, the day’s other spots, the near misses with why they’re out', () => {
      const liftScreen = screen(renderPage(modeView(), NOW), 'lift');
      // The lead's reasons with an icon each, the avalanche line first (#174).
      expect(liftScreen).toContain('</summary><ul class="reasons icons"><li><svg class="ico ico-avalanche" width="18"');
      // Each group is a list of its own (#255): the safety line alone, the weather's after it.
      expect(liftScreen).toContain(`<span>avalanche level not available: check the bulletin before going${LINK}</span></li></ul><ul class="reasons icons"><li><svg class="ico ico-sun"`);
      // No reason's kind as a class on its line: a "snow" one drew as the Snow card (#174 review).
      expect(liftScreen).not.toMatch(/<li class="(snow|sun|avalanche|temp|car)/);
      // The other spots with the same gauge as every score (#175 feedback), how sure as dots, opening on their reasons.
      expect(liftScreen).toContain(
        `<div class="sub"><h3>Other spots</h3><details class="row scored"><summary><span class="sname"><span class="named"><a href="/app/spot/czarna?from=lift#2026-11-30">Czarna Góra</a>${starButton('czarna', false, 'Czarna Góra')}</span> <span class="dots3 medium" role="img" aria-label="medium confidence"><i class="on"></i><i class="on"></i><i></i></span></span>` +
          '<svg class="gauge" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="score 61 of 100">',
      );
      // A near miss: a pale gauge to the score it would have had, and why it's out.
      expect(liftScreen).toContain(
        `<div class="sub"><h3>Near misses</h3><details class="row scored out"><summary><span class="sname"><span class="named"><a href="/app/spot/snieznik?from=lift#2026-11-30">Śnieżnik</a>${starButton('snieznik', false, 'Śnieżnik')}</span><span class="muted outwhy">out: avalanche level 3: &lt;too&gt; risky</span></span>` +
          '<svg class="gauge out" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="would score 74">',
      );
      // Opened, as the lead (#225): its day as icons, then its reasons with an icon each, after the rule that put it out.
      expect(liftScreen).toContain(`<span>avalanche level 3 (considerable): check the bulletin${LINK}</span></li></ul><ul class="reasons icons"><li><svg class="ico ico-fresh"`);
      expect(liftScreen).toContain('<span>deep fresh snow</span></li></ul></details>');
      // Only spans in a day's summary, as everything inside a <summary> must be.
      for (const summary of liftScreen.match(/<details class="card day"><summary>.*?<\/summary>/g)!) expect(summary).not.toMatch(/<(ul|li|div|p|h\d)[ >]/);
    });

    it('lists the nearby spots between the other spots and the near misses, rows as the other spots (#248)', () => {
      const nearby = [score('nearhill', 58, 'lift', { confidence: 'medium' })];
      const withNearby = () => [{ ...lift()[0]!, nearby }, lift()[1]!];
      const page = renderPage(view({ spotNames: { ...view().spotNames, nearhill: 'Near Hill' }, modes: { ...view().modes, lift: withNearby() } }), NOW);
      const liftScreen = screen(page, 'lift');
      const other = liftScreen.indexOf('<h3>Other spots</h3>');
      const near = liftScreen.indexOf('<h3>Nearby</h3>');
      expect(other).toBeGreaterThan(-1);
      expect(near).toBeGreaterThan(other);
      expect(liftScreen.indexOf('<h3>Near misses</h3>')).toBeGreaterThan(near);
      expect(liftScreen).toContain(
        `<div class="sub"><h3>Nearby</h3><details class="row scored"><summary><span class="sname"><span class="named"><a href="/app/spot/nearhill?from=lift#2026-11-30">Near Hill</a>${starButton('nearhill', false, 'Near Hill')}</span> <span class="dots3 medium" role="img" aria-label="medium confidence"><i class="on"></i><i class="on"></i><i></i></span></span>` +
          '<svg class="gauge" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="score 58 of 100">',
      );
      // Without it, no section.
      expect(screen(renderPage(modeView(), NOW), 'lift')).not.toContain('<h3>Nearby</h3>');
    });

    it('marks a level whose bulletin has ended, though the run is fresh: grey, "bulletin for …, expired" (#186)', () => {
      const leveled = { avalancheLevel: 2 as const, reasons: ['avalanche danger 2', 'sunny <and> calm'] };
      const lift = [{ date: '2026-11-30', picks: [score('praded', 82, 'lift', leveled), score('czarna', 61, 'lift', leveled)], nearMisses: [], best: 'praded' }];
      const avalanche = {
        praded: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true } },
        czarna: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false } },
      };
      const page = renderPage(view({ modes: { ...view().modes, lift }, avalanche }), NOW);
      const liftScreen = screen(page, 'lift');
      // The lead's level: its triangle grey and said expired, its note marked; its score as computed (ADR 0012).
      expect(liftScreen).toMatch(/aria-label="avalanche danger 2, bulletin for Mon 30 Nov, expired"><svg class="ava" [^>]*><path d="M12 2.5 22 20.5H2Z" fill="none" stroke="var\(--muted\)"/);
      expect(liftScreen).toContain('<span>avalanche danger 2 <span class="muted">(bulletin for Mon 30 Nov, expired)</span></span></li>');
      expect(liftScreen).toContain('aria-label="score 82 of 100"');
      // The other spot's bulletin is still valid: its note as scoring put it.
      expect(liftScreen).toContain('<span>avalanche danger 2</span></li>');
      // On Best, the same under the hero.
      expect(screen(page, 'best')).toContain('<span>avalanche danger 2 <span class="muted">(bulletin for Mon 30 Nov, expired)</span></span>');
    });

    it('says a bulletin rated on part of the spot’s heights on the avalanche line, one link to read it; the bottom’s snow only opened (#231, #241)', () => {
      const rated = { level: 1 as const, lowerM: 1300, upperM: null };
      const base = { heightM: 800, depthCm: 0, snowFromM: 1200 };
      const facts = { praded: { '2026-11-30': { cloudPct: 90, sunFrom: null, sunTo: null, windKmh: 10, gustKmh: 20, tempMinC: -3, tempMaxC: 1, snowingCm: 0, rainMm: 0, snow: {}, base } } };
      const avalanche = { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, rated } } };
      const page = renderPage(modeView({ avalanche, facts }), NOW);
      const band =
        ' <span class="muted">(1 above 1300 m, not rated below: <a href="https://www.avalanches.org/" target="_blank" rel="noopener">read the bulletin ↗</a>)</span>';
      // In place of the plain link: one link on the line, never two.
      expect(screen(page, 'lift')).toContain(`<span>avalanche level not available: check the bulletin before going${band}</span></li>`);
      expect(screen(page, 'best')).toContain(`<span>avalanche level not available: check the bulletin before going${band}</span></span>`);
      for (const line of page.match(/<span>avalanche level not available[^]*?<\/span><\/(li|span)>/g)!) expect(line.match(/<a /g)!.length).toBe(1);
      // The bottom is no chip any more (#241): opened, a line; this score has no top line, so after its reasons (#242 review).
      expect(screen(page, 'lift')).not.toContain('class="fact" role="img" aria-label="about 0 cm');
      expect(screen(page, 'lift')).toContain('<span>~0 cm at the bottom, 800 m, snow down to ~1200 m</span></li>');
      // Our base reading no snow says nothing next to the band any more (ADR 0017).
      expect(page).not.toContain('no snow at the base');
      // Alongside an ended bulletin's mark, never in its place.
      const leveled = { avalancheLevel: 1 as const, reasons: ['avalanche danger 1', 'sunny <and> calm'] };
      const lift = [{ date: '2026-11-30', picks: [score('praded', 82, 'lift', leveled)], nearMisses: [], best: 'praded' }];
      const ended = { praded: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true, rated } } };
      expect(screen(renderPage(view({ modes: { ...view().modes, lift }, avalanche: ended, facts }), NOW), 'lift')).toContain(
        `<span>avalanche danger 1 <span class="muted">(bulletin for Mon 30 Nov, expired)</span>${band}</span></li>`,
      );
    });

    it('opened, lists the readings that don’t anchor, muted, with source and date; an anchoring one is in its own line (#234, #241)', () => {
      const n = { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 45, at: '2026-11-30T06:00:00.000Z', role: 'anchor', anchored: true } as const;
      const base = { ...n, source: 'chmi', stationId: '0-203-0-11733', name: 'Karlova Studánka', elevM: 795, depthCm: 60, anchored: false, far: true } as const;
      const lift = screen(renderPage(modeView({ stations: { praded: { top: n, base } } }), NOW), 'lift');
      // This score has no top line of its own, so its anchoring reading is listed, not muted (#242 review).
      expect(lift).toMatch(/<li><svg class="ico ico-stake"[^>]*>.*?<\/svg><span>measured 45 cm · Praděd 1490 m · Mon 30 Nov \(SYNOP\)<\/span><\/li>/);
      expect(lift).toMatch(/<li class="muted"><svg class="ico ico-stake"[^>]*>.*?<\/svg><span>measured 60 cm · Karlova Studánka 795 m · Mon 30 Nov \(ČHMÚ\) · far from our model<\/span><\/li>/);
      // On Best, the same under the hero's reasons.
      expect(screen(renderPage(modeView({ stations: { praded: { top: { ...n, role: 'check', anchored: false } } } }), NOW), 'best')).toContain(
        '<span>measured 45 cm · Praděd 1490 m · Mon 30 Nov (SYNOP) · check only</span></li>',
      );
      // Without readings, none.
      expect(screen(renderPage(modeView(), NOW), 'lift')).not.toContain('ico-stake');
    });

    it('opened, lists the snow at the top after the safety notes, the bottom’s right after it (#241)', () => {
      const leveled = { avalancheLevel: 2 as const, notes: 1, reasons: ['avalanche danger 2', '12 cm new in 24 h', 'snow 40 cm at the top', 'sunny'] };
      const lift = [{ date: '2026-11-30', picks: [score('praded', 82, 'lift', leveled)], nearMisses: [], best: 'praded' }];
      const f = { cloudPct: 10, sunFrom: 9, sunTo: 13, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: {}, base: { heightM: 800, depthCm: 6 } };
      const card = screen(renderPage(view({ modes: { ...view().modes, lift }, facts: { praded: { '2026-11-30': f } } }), NOW), 'lift');
      const lines = [...card.matchAll(/<li><svg class="ico ico-([\w-]+)"[^>]*>.*?<\/svg><span>([^<]*)/g)].map((m) => `${m[1]}: ${m[2]}`);
      expect(lines).toEqual(['avalanche: avalanche danger 2', 'top: snow 40 cm at the top', 'base: ~6 cm at the bottom, 800 m', 'fresh: 12 cm new in 24 h', 'sun: sunny']);
    });

    it('opened in piste, with no top line, still says the bottom and the anchoring readings, after the reasons (#242 review)', () => {
      const leveled = { avalancheLevel: 2 as const, notes: 1, reasons: ['avalanche danger 2', 'sunny', 'check which pistes and lifts are open'] };
      const piste = [{ date: '2026-11-30', picks: [score('praded', 60, 'piste', leveled)], nearMisses: [], best: 'praded' }];
      const f = { cloudPct: 10, sunFrom: 9, sunTo: 13, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: {}, base: { heightM: 800, depthCm: 20 } };
      const top = { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 45, at: '2026-11-30T06:00:00.000Z', role: 'anchor', anchored: true } as const;
      const base = { ...top, source: 'chmi', stationId: '0-203-0-11733', name: 'Karlova Studánka', elevM: 795, depthCm: 18, at: '2026-11-28T06:00:00.000Z' } as const;
      const card = screen(renderPage(view({ modes: { ...view().modes, piste }, facts: { praded: { '2026-11-30': f } }, stations: { praded: { top, base } } }), NOW), 'piste');
      const lines = [...card.matchAll(/<li><svg class="ico ico-([\w-]+)"[^>]*>.*?<\/svg><span>([^<]*)/g)].map((m) => `${m[1]}: ${m[2]}`);
      // In groups (#255): safety, then the snow (the bottom, the reading), the weather, the rest.
      expect(lines).toEqual([
        'avalanche: avalanche danger 2',
        'base: 20 cm at the bottom, 800 m: run forward from Karlova Studánka’s 18 cm, Sat 28 Nov (ČHMÚ)',
        'stake: measured 45 cm · Praděd 1490 m · Mon 30 Nov (SYNOP)',
        'sun: sunny',
        'dot: check which pistes and lifts are open',
      ]);
    });

    describe('what’s open at the resort (#252)', () => {
      const st: LiftStatus = {
        at: '2026-11-30T07:12:00.000Z',
        reportAt: '2026-11-30T07:12:00.000Z',
        status: 'open',
        lifts: { open: 1, total: 2, list: [{ name: 'Luxtorpeda', open: true, top: true }, { name: 'Żmija', open: false, top: true }] },
        routes: { open: 1, total: 2, openKm: 2.1, totalKm: 12, list: [{ name: 'Trasa A', open: false, difficulty: 'difficult' }, { name: 'Trasa B', open: true, difficulty: 'intermediate' }] },
      };
      const f = { cloudPct: 10, sunFrom: 9, sunTo: 13, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: { flat: { freshCm: 12, quality: 'light' as const, surface: 'powder' as const, crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false } } };
      const untracked = 'routes still closed under a running top lift: untracked';
      const open = (over: Partial<LatestView> = {}) =>
        view({
          spotNames: { czarna: 'Czarna Góra' },
          modes: {
            lift: [day('2026-11-30', [score('czarna', 80, 'lift', { reasons: ['avalanche level not available: check the bulletin before going', untracked] })])],
            splitboard: [day('2026-11-30', [score('czarna', 50, 'splitboard')])],
            dog: [day('2026-11-30', [])],
            piste: [day('2026-11-30', [score('czarna', 60, 'piste', { reasons: ['avalanche level not available: check the bulletin before going', '2.1 of 12 km open, 1 of 2 lifts'] })])],
          },
          facts: { czarna: { '2026-11-30': f } },
          liftStatus: { czarna: st },
          ...over,
        });

      it('piste: the lift and routes chips on the main row, where the snowpack mark would be, and no temperature', () => {
        const piste = screen(renderPage(open(), NOW), 'piste');
        const summary = piste.slice(piste.indexOf('<summary>'), piste.indexOf('</summary>'));
        expect(summary).toContain('aria-label="1 of 2 lifts open (LiftRadar)"><svg class="ico ico-lift"');
        expect(summary).toContain('<b>1/2</b></span>');
        expect(summary).toContain('aria-label="2.1 of 12 km of pistes open (LiftRadar)"><svg class="ico ico-piste"');
        expect(summary).toContain('<span class="num"><b>2.1</b><small>km</small></span>');
        expect(summary).not.toContain('°C');
        expect(summary).not.toContain('ico-temp');
      });

      it('lift powder: no untracked chip on the main row, and no lift chip', () => {
        const lift = screen(renderPage(open(), NOW), 'lift');
        const summary = lift.slice(lift.indexOf('<summary>'), lift.indexOf('</summary>'));
        expect(summary).not.toContain('ico-untracked');
        expect(summary).not.toContain('lifts open');
        // Its reason line has the icon instead, in the lifts group.
        expect(lift).toContain(`<li><svg class="ico ico-untracked" width="18"`);
        expect(lift).toContain(`<span>${untracked}</span>`);
      });

      it('every mode’s opened card, and Best’s, lists the lifts and routes with the source', () => {
        const page = renderPage(open(), NOW);
        for (const id of ['lift', 'splitboard', 'piste', 'best']) {
          const s = screen(page, id);
          expect(s, id).toContain('<span>Lifts 1/2 · routes 1/2</span>');
          expect(s, id).toContain('<a href="https://liftradar.eu" target="_blank" rel="noopener">LiftRadar 08:12 ↗</a>');
          // Open and closed told apart by their icons (#255).
          expect(s, id).toContain('<span>Luxtorpeda</span></li><li><svg class="ico ico-piste-open"');
          expect(s, id).toContain('<li class="muted"><svg class="ico ico-lift-closed"');
          expect(s, id).toContain('<li class="muted"><svg class="ico ico-piste-closed"');
        }
      });

      it('lists the opened card in groups, one under the other: safety, snow, weather, lifts, the rest (#255)', () => {
        const reasons = ['avalanche danger 2', 'sunny', '−8 °C: firm', 'no lift to the top running', 'about 2 h drive: a long day trip', '12 cm new in 24 h', 'a weekday'];
        const lift = [day('2026-11-30', [score('czarna', 80, 'lift', { avalancheLevel: 2, notes: 1, reasons, confidence: 'medium', confidenceWhy: 'models disagree' })])];
        const page = renderPage(open({ modes: { ...open().modes, lift } }), NOW);
        const kinds = (html: string) => [...html.matchAll(/<li(?: class="muted")?><svg class="ico ico-([\w-]+)" width="18"/g)].map((m) => m[1]);
        // The lifts group: the gate's reason, then the lift block (counts, open, closed, source); the rest: drive, weekday, confidence.
        const lifts = ['lift', 'lift', 'lift-open', 'piste-open', 'lift-closed', 'piste-closed', 'dot'];
        const card = screen(page, 'lift');
        // The mode card: safety, snow, weather, lifts, the rest, each group a list of its own.
        const opened = card.slice(card.indexOf('</summary>'), card.indexOf('<div class="sub">') === -1 ? undefined : card.indexOf('<div class="sub">'));
        expect(kinds(opened)).toEqual(['avalanche', 'fresh', 'sun', 'temp', ...lifts, 'car', 'dot', 'dot']);
        expect(opened.match(/<ul class="reasons icons( lifts)?">/g)).toHaveLength(6);
        // Best: the same, its avalanche line being in the summary already.
        const best = screen(page, 'best');
        expect(kinds(best.slice(best.indexOf('</summary>')))).toEqual(['fresh', 'sun', 'temp', ...lifts, 'car', 'dot', 'dot']);
      });

      it('keeps the rule that put a spot out at the top of its opened card, not in its group (#255 review)', () => {
        // A dog day out on the cold: "too cold for the dog" first, then the groups.
        const reasons = ['−14 °C: too cold for the dog', 'avalanche danger 2', '12 cm new in 24 h', 'sunny'];
        const dog = [day('2026-11-30', [score('czarna', 0, 'dog', { excluded: true, scoreIfAllowed: 74, failedRules: 1, avalancheLevel: 2, notes: 1, reasons })])];
        const card = screen(renderPage(open({ modes: { ...open().modes, dog } }), NOW), 'dog');
        const opened = card.slice(card.indexOf('</summary>'));
        const kinds = [...opened.matchAll(/<li(?: class="muted")?><svg class="ico ico-([\w-]+)" width="18"[^]*?<span>([^<]*)/g)].map((m) => m[2]);
        expect(kinds.slice(0, 4)).toEqual(['−14 °C: too cold for the dog', 'avalanche danger 2', '12 cm new in 24 h', 'sunny']);
      });

      it('draws none of it from a run without a status, and keeps the check line', () => {
        const { liftStatus: _dropped, ...before } = open();
        const page = renderPage(before, NOW);
        expect(page).not.toContain('Lifts 1/2');
        // Only More's data sources name it (#252 review): no card does.
        for (const mode of ['lift', 'splitboard', 'dog', 'piste']) expect(screen(page, mode)).not.toContain('liftradar.eu');
        expect(screen(page, 'piste')).not.toContain('lifts open');
      });
    });

    it('marks a near miss the level put out, in its row, when the bulletin has ended (#190 review)', () => {
      const miss = score('czarna', 0, 'dog', {
        excluded: true,
        scoreIfAllowed: 71,
        failedRules: 1,
        avalancheLevel: 4,
        reasons: ['avalanche danger 4: too high for the dog', 'avalanche danger 4', 'new snow on a crust: poor bonding, avalanche warning sign'],
      });
      const dog = [{ date: '2026-11-30', picks: [score('praded', 64, 'dog')], nearMisses: [miss], best: 'praded' }];
      const avalanche = { czarna: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true } } };
      const dogScreen = screen(renderPage(view({ modes: { ...view().modes, dog }, avalanche }), NOW), 'dog');
      const marked = '<span class="muted">(bulletin for Mon 30 Nov, expired)</span>';
      expect(dogScreen).toContain(`<span class="muted outwhy">out: avalanche danger 4: too high for the dog ${marked}</span>`);
      // Our own warning isn't the bulletin's: never marked.
      expect(dogScreen).toContain('<span>new snow on a crust: poor bonding, avalanche warning sign</span></li>');
    });

    it('opens an other spot and a near miss as the lead: its day as icons, its problems, its reasons with icons; closed, one line (#225)', () => {
      const problems = [{ type: 'wind_slab', aspects: ['E'], lower: 1200, upper: null }];
      const avalanche = {
        czarna: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } },
        snieznik: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } },
      };
      const liftScreen = screen(renderPage(modeView({ avalanche, driveHours: { czarna: 2.5, snieznik: 3 } } as Partial<LatestView>), NOW), 'lift');
      const rows = [...liftScreen.matchAll(/<details class="row scored( out)?"><summary>(.*?)<\/summary>(.*?)<\/details>/g)];
      expect(rows).toHaveLength(2);
      for (const [, , summary, body] of rows) {
        // Closed: name, how sure, gauge; nothing else.
        expect(summary).not.toContain('class="facts');
        // Opened: chips first, then the problems, then the reasons with icons.
        expect(body!.indexOf('<span class="facts cols">')).toBe(0);
        expect(body).toMatch(/aria-label="\d h \d\d min drive"/);
        expect(body!.indexOf('<div class="problems">')).toBeGreaterThan(0);
        expect(body!.indexOf('<div class="problems">')).toBeLessThan(body!.indexOf('<ul class="reasons icons">'));
        expect(body).toContain('aria-label="Wind slab, on east slopes, 1200 m and above"');
      }
    });

    it('shows the bulletin’s problems in the opened day card, before the reasons (#186)', () => {
      const problems = [{ type: 'persistent_weak_layers', aspects: ['N'], lower: 2400, upper: null }];
      const avalanche = { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } } };
      const liftScreen = screen(renderPage(modeView({ avalanche } as Partial<LatestView>), NOW), 'lift');
      const card = liftScreen.match(/<details class="card day"><summary>.*?<\/summary>(.*?)<\/details>/)![1]!;
      expect(card.indexOf('<div class="problems">')).toBeGreaterThan(-1);
      expect(card.indexOf('<div class="problems">')).toBeLessThan(card.indexOf('<ul class="reasons icons">'));
      expect(card).toContain('aria-label="Weak layer, on north slopes, 2400 m and above"');
      // Without problems, no row.
      expect(screen(renderPage(modeView(), NOW), 'lift')).not.toContain('class="problems"');
    });

    it('marks an out-of-date run as the menu bar does: a warning, no “Best”, the safety notes not current', () => {
      const old = renderPage(modeView({ outOfDate: true, ageHours: 9.2 }), NOW);
      const liftScreen = screen(old, 'lift');
      expect(liftScreen).toContain(`<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old.`);
      expect(liftScreen).not.toContain('chip');
      expect(old).not.toContain('class="t2 win"');
      expect(liftScreen).toContain(`<span>avalanche level not available: check the bulletin before going <span class="muted">(not current, run of Mon 11:17)</span>${LINK}</span></li>`);
      expect(liftScreen).toContain('<span>sunny &lt;and&gt; calm</span></li>');
      // A near miss's note comes after its failed rule (`isSafetyNote`, shared with the menu bar).
      expect(liftScreen).toContain(
        `<span>avalanche level 3 (considerable): check the bulletin <span class="muted">(not current, run of Mon 11:17)</span>${LINK}</span></li></ul><ul class="reasons icons"><li><svg class="ico ico-fresh"`,
      );
      // The avalanche icon isn't today's either (#175 review): grey and named "not current".
      expect(liftScreen).toContain('aria-label="avalanche level not available, not current"');
      // Never "go" on an old forecast (#175 review): no green gauge, tile or square anywhere.
      expect(liftScreen).toContain('aria-label="score 82 of 100, not current"');
      const best = screen(old, 'best');
      expect(best).not.toContain('class="cell worth');
      expect(best).toMatch(/<a class="tile" href="#lift">.*?aria-label="score 82 of 100, not current"/);
      for (const html of [liftScreen, best]) expect(html).not.toMatch(/stroke="var\(--high\)" stroke-width="8"/);
    });

    it('draws a day as a row of icons; opened, the same icons and the reasons below them in full, once (#175 feedback)', () => {
      const f = { cloudPct: 80, sunFrom: 12, sunTo: 16, windKmh: 45, gustKmh: 70, tempMinC: -12, tempMaxC: -8, snowingCm: 4, rainMm: 0, snow: { N: { freshCm: 18, quality: 'light' as const, surface: 'powder' as const, crust: false, newSnowOnCrust: true, rainOnSnow: false, windPacked: true } } };
      const v = modeView({ facts: { praded: { '2026-11-30': f } } });
      v.modes.lift[0]!.picks[0] = { ...v.modes.lift[0]!.picks[0]!, side: 'N' };
      const card = screen(renderPage(v, NOW), 'lift').match(/<details class="card day">[^]*?<\/details>\s*<\/details>|<details class="card day">[^]*?<div class="sub">/)![0];
      const summary = card.slice(0, card.indexOf('</summary>'));
      expect([...summary.matchAll(/class="fact" role="img" aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual([
        'avalanche level not available',
        'snowing, 4 cm in the day',
        '18 cm of new snow on a crust: poor bonding',
        'gusts 70 km/h',
        '-12 to -8 °C',
      ]);
      // Icons and numbers only, each with its unit (#234): no words under them.
      expect(summary.match(/<small>[^<]*<\/small>/g)).toEqual(['<small>cm</small>', '<small>cm</small>', '<small>km/h</small>']);
      // Opened: the icons stay in the summary as they were; below them the reasons in full, once, the
      // avalanche line first: the text explains the icons, so no second, bigger row.
      const opened = card.slice(card.indexOf('</summary>'));
      expect(opened).not.toContain('class="facts');
      expect(opened).toMatch(/^<\/summary><ul class="reasons icons"><li><svg class="ico ico-avalanche"[^>]*>.*?<\/svg><span>avalanche level not available: check the bulletin before going <a [^>]*>bulletins ↗<\/a><\/span><\/li><\/ul><ul class="reasons icons"><li>/);
      expect(opened).toContain('<span>sunny &lt;and&gt; calm</span>');
      expect(opened.match(/check the bulletin before going/g)).toHaveLength(1);
    });

    it('links the bulletins on the avalanche line of an unknown level only, the reasons escaped (#222)', () => {
      const noLevel = 'avalanche bulletin out, no level yet: read its text <now>';
      const thin = 'thin snow: the runs only, not off-piste';
      const at = (over: Partial<Score>) => {
        const lift = [{ date: '2026-11-30', picks: [score('praded', 82, 'lift', over)], nearMisses: [], best: 'praded' }];
        const page = renderPage(view({ modes: { ...view().modes, lift } }), NOW);
        return { mode: screen(page, 'lift'), best: screen(page, 'best') };
      };
      // Out with no level: the link after the escaped line, on the mode screen and on Best; once, not on a second note.
      const unknown = at({ notes: 2, reasons: [noLevel, thin, 'sunny <and> calm'] });
      const escaped = 'avalanche bulletin out, no level yet: read its text &lt;now&gt;';
      expect(unknown.mode).toContain(`<span>${escaped}${LINK}</span></li>`);
      expect(unknown.best).toContain(`<span>${escaped}${LINK}</span></span>`);
      expect(unknown.mode).toContain(`<span>${thin}</span></li>`);
      for (const html of [unknown.mode, unknown.best]) expect(html.split(LINK)).toHaveLength(2);
      expect(unknown.mode).toContain('<span>sunny &lt;and&gt; calm</span></li>');
      // A level or no bulletin at all: no link anywhere.
      for (const avalancheLevel of [2, null]) {
        const known = at({ avalancheLevel, reasons: [avalancheLevel === 2 ? 'avalanche danger 2' : 'no avalanche bulletin here: judge the snowpack yourself', 'sunny <and> calm'] });
        expect(known.mode).not.toContain('bulletins ↗');
        expect(known.best).not.toContain('bulletins ↗');
      }
    });

    it('says so when a mode has no days left', () => {
      expect(screen(renderPage(view({ modes: { ...view().modes, piste: [] } }), NOW), 'piste')).toContain('<p class="card muted">Nothing worth going for.</p>');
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

  it('says on More what’s stored about you, and signs out through Access (#224)', () => {
    const more = screen(renderPage(view(), NOW), 'more');
    expect(more).toContain(
      '<details class="row"><summary>What’s stored about you</summary><ul>' +
        '<li>Your email, from sign-in, and when you first signed in</li>' +
        '<li>Your home base, rounded to about 1 km (never shown)</li>' +
        '<li>Your notification topic, while notifications are on or connecting</li>' +
        '<li>Which alerts you were already sent, so none repeats</li>' +
        '<li>Whether you hid the welcome card</li>' +
        '<li>Your favourite spots</li>' +
        '<li>Until you’re let in: your email and when you asked, deleted once accepted or turned down</li>' +
        '<li>The spots you suggested: each one’s name, its request’s number and when you sent it (never the name you credit)</li>' +
        '<li>The tours loops you marked ridden or reported: the loop and its line, when, the month you rode it, a problem’s reason and note (others see only counts; the admin sees problems without your name), and how many marks you set each day</li></ul>' +
        '<p class="muted note">We never log your email, home base or topic. A failed alert logs only your account id. Cloudflare keeps its own sign-in and request logs.</p></details>',
    );
    expect(more).toContain('<span>powdog · <a href="https://github.com/adamchrabaszcz/powdog/blob/main/docs/app.md">How it works</a> · <a href="/cdn-cgi/access/logout">Sign out</a></span>');
  });

  it('links the access requests on More, with how many wait, only when given the admin’s count (#270)', () => {
    expect(renderPage(view(), NOW)).not.toContain('/app/requests');
    const more = screen(renderPage(view(), NOW, undefined, undefined, [], 3), 'more');
    expect(more).toContain('<div class="card list"><a class="row" href="/app/requests">Access requests (3)</a></div>');
    expect(screen(renderPage(view(), NOW, undefined, undefined, [], 0), 'more')).toContain('Access requests (0)');
  });

  it('lists every catalogue spot on More under “Check a spot”, grouped by range in catalogue order, each a link to its page (#230)', () => {
    const spots = [
      { id: 'praded', name: 'Praděd', range: 'Jeseníky' },
      { id: 'czarna', name: 'Czarna <Góra>', range: 'Masyw Śnieżnika' },
      { id: 'ramzova', name: 'Ramzová', range: 'Jeseníky' },
      { id: 'a b', name: 'Odd', range: 'Masyw Śnieżnika' },
    ];
    // Ramzová is a favourite (#268): its star filled; each star beside its link, never in it.
    const favourites = [{ spotId: 'ramzova', days: [] }];
    const more = screen(renderPage(view({ favourites }), NOW, undefined, undefined, spots), 'more');
    const item = (id: string, href: string, name: string, star: string) => `<li class="starred"><a href="/app/spot/${href}">${name}</a>${star}</li>`;
    expect(more).toContain(
      '<details class="row"><summary>Check a spot <span class="chev" aria-hidden="true">›</span></summary><div class="spots">' +
        `<h3>Jeseníky</h3><ul>${item('praded', 'praded', 'Praděd', starButton('praded', false, 'Praděd'))}${item('ramzova', 'ramzova', 'Ramzová', starButton('ramzova', true, 'Ramzová'))}</ul>` +
        `<h3>Masyw Śnieżnika</h3><ul>${item('czarna', 'czarna', 'Czarna &lt;Góra&gt;', starButton('czarna', false, 'Czarna <Góra>'))}${item('a b', 'a%20b', 'Odd', starButton('a b', false, 'Odd'))}</ul></div></details>`,
    );
    expect(more).toContain('data-fav="ramzova" aria-pressed="true" aria-label="Remove Ramzová from your spots"');
    // In More's list card, first; none without a list.
    expect(more.indexOf('<div class="card list"><details class="row"><summary>Check a spot')).toBeGreaterThan(-1);
    expect(screen(renderPage(view(), NOW), 'more')).not.toContain('Check a spot');
  });

  describe('suggesting a spot (#274)', () => {
    const spots = [{ id: 'praded', name: 'Praděd', range: 'Jeseníky' }];
    const mine = [
      { issue: 12, name: 'Newer <Hill>', createdAt: '2026-12-23T22:30:00.000Z', url: 'https://github.com/example-owner/powdog/issues/12' },
      { issue: 11, name: 'Older', createdAt: '2026-12-01T10:00:00.000Z', url: null },
    ];
    const more = (suggest?: Parameters<typeof renderPage>[6]) => screen(renderPage(view(), NOW, undefined, undefined, spots, undefined, suggest), 'more');

    it('puts "Suggest a spot" right under "Check a spot", opening in place on the form the home script runs', () => {
      const html = more({ open: true, mine: [] });
      const check = html.indexOf('<summary>Check a spot');
      const suggest = html.indexOf('<details class="row"><summary>Suggest a spot <span class="chev" aria-hidden="true">›</span></summary><div class="suggest" data-suggest>');
      expect(check).toBeGreaterThan(-1);
      expect(suggest).toBeGreaterThan(check);
      expect(html.slice(check, suggest)).toMatch(/<\/details>$/);
      // A name and a country with Search; the countries the form offers.
      expect(html).toContain('<input data-suggest-name maxlength="80" autocomplete="off" placeholder="Spot name" aria-label="Spot name">');
      expect(html).toContain('<select data-suggest-country aria-label="Country"><option>PL</option><option>CZ</option><option>SK</option><option>AT</option><option>CH</option><option>IT</option><option>FR</option><option>DE</option></select><button type="button" data-suggest-search>Search</button>');
      // The rest waits for a search: the places, None fits' map link or location, the note and the credit.
      expect(html).toContain('<div class="suggest" data-suggest-pick hidden><ul class="matches" data-suggest-matches></ul><p class="field" data-suggest-none hidden><input data-suggest-point');
      expect(html).toMatch(/<button type="button" data-suggest-here><svg class="ico ico-pin"[^]*?<\/svg>Use my location<\/button>/);
      expect(html).toContain('<textarea data-suggest-note maxlength="500" rows="3"');
      expect(html).toContain('<p class="muted note">Public on GitHub: no names, emails or homes.</p>');
      // The credit off by default; its name field with the public-history warning.
      expect(html).toContain('<label><input type="checkbox" data-suggest-credit> Credit me on the request</label><p class="credit-name"><input data-suggest-credit-name maxlength="30"');
      expect(html).not.toContain('data-suggest-credit checked');
      expect(html).toContain('<span class="muted note">Shown publicly on GitHub, and stays in the issue’s history.</span>');
      expect(html).toContain('<button type="button" data-suggest-send>Send</button>');
      expect(html).toContain('<p class="muted" data-suggest-status role="status" aria-live="polite"></p>');
      expect(renderPage(view(), NOW)).toContain('.suggest label:has([data-suggest-credit]:checked)+.credit-name{display:flex}');
    });

    it('says it isn’t open yet, without the form, unless the Worker says it is', () => {
      for (const html of [more(), more({ open: false, mine: [] })]) {
        expect(html).toContain('<p class="row">Suggesting a spot isn’t open yet.</p>');
        expect(html).not.toContain('<div class="suggest" data-suggest>');
        expect(html).not.toContain('<button type="button" data-suggest-search>');
      }
    });

    it('lists "Your suggestions" under it, each linked to its request with its day, none without any', () => {
      const html = more({ open: true, mine });
      expect(html).toContain(
        '</div></details><details class="row"><summary>Your suggestions <span class="muted">2</span></summary><ul>' +
          '<li><a href="https://github.com/example-owner/powdog/issues/12" target="_blank" rel="noopener">Newer &lt;Hill&gt;</a> <span class="muted">#12 · 23 Dec</span></li>' +
          '<li>Older <span class="muted">#11 · 1 Dec</span></li></ul></details>',
      );
      expect(more({ open: true, mine: [] })).not.toContain('Your suggestions');
      // Closed, the user's earlier requests are still theirs to see.
      expect(more({ open: false, mine })).toContain('<summary>Your suggestions');
    });
  });

  it('credits every data source on More, linked, LiftRadar and OpenStreetMap too (#252 review)', () => {
    const more = screen(renderPage(view(), NOW), 'more');
    expect(more).toContain('<details class="row"><summary>Data sources</summary><ul><li><a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a>');
    expect(more).toContain('<a href="https://liftradar.eu" target="_blank" rel="noopener">LiftRadar (liftradar.eu)</a> <span class="muted">lifts and routes open, CC BY 4.0, from the resorts and Intermaps</span>');
    expect(more).toContain('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>');
  });

  it('credits the tours’ data on More: Copernicus GLO-30 in the credit’s own words, and that the tours are modelled from terrain and OpenStreetMap (#337)', () => {
    const more = screen(renderPage(view(), NOW), 'more');
    expect(more).toContain('<a href="https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model" target="_blank" rel="noopener">Copernicus GLO-30</a>');
    expect(more).toContain('© DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA');
    expect(more).toContain('the terrain the tours are modelled from (not ridden tracks)');
    expect(more).toContain('the lifts, pistes, trails and parks the tours maps are modelled from, ODbL');
  });
});

describe('your spots (#268)', () => {
  const at = (spotId: string, date: string, mode: Mode, value: number, over: Partial<Score> = {}) => score(spotId, value, mode, { date, ...over });
  const out = { excluded: true, scoreIfAllowed: 50, failedRules: 1, notes: 1, reasons: ['too <windy>', 'avalanche level not available: check the bulletin before going'] };
  // As latestView serves them: the best upcoming first.
  const favourites = [
    { spotId: 'czarna', days: [{ date: '2026-11-30', score: at('czarna', '2026-11-30', 'dog', 68, { confidence: 'low' }) }, { date: '2026-12-01', score: at('czarna', '2026-12-01', 'lift', 75) }] },
    { spotId: 'praded', days: [{ date: '2026-11-30', score: at('praded', '2026-11-30', 'lift', 0, out) }] },
    { spotId: 'snieznik', days: [] },
  ];
  const fav = (over: Partial<LatestView> = {}) => screen(renderPage(view({ favourites, ...over }), NOW), 'fav');
  const cards = (html: string) => html.match(/<div class="card day spotcard">[^]*?<\/a>(?:<\/div>){1,2}(?=\n)/g) ?? [];
  const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

  it('has its title with the star, then a card per favourite, best upcoming first, its head a link to the spot’s page', () => {
    const html = fav();
    expect(html).toContain('id="fav" aria-label="Your spots"><div class="content">\n<h2 class="title"><svg class="ico ico-star" width="22"');
    expect(html).toContain('</svg>Your spots</h2>');
    expect(cards(html).map((c) => c.match(/<a class="cardlink" href="([^"]+)"/)![1])).toEqual([
      '/app/spot/czarna?from=fav#2026-12-01',
      '/app/spot/praded?from=fav#2026-11-30',
      '/app/spot/snieznik?from=fav',
    ]);
    expect(html).not.toContain('class="warn"');
  });

  it('is not one link: the head and each day row open the spot at that day, from Your spots (#276)', () => {
    const [czarna, praded, snieznik] = cards(fav());
    expect(czarna).not.toMatch(/^<a/);
    expect(hrefs(czarna!)).toEqual(['/app/spot/czarna?from=fav#2026-12-01', '/app/spot/czarna?from=fav#2026-11-30', '/app/spot/czarna?from=fav#2026-12-01']);
    expect(czarna).toContain('<a class="row scored" href="/app/spot/czarna?from=fav#2026-11-30">');
    expect(praded).toContain('<a class="row scored out" href="/app/spot/praded?from=fav#2026-11-30">');
    // No day scored: the head links to the spot without a day.
    expect(hrefs(snieznik!)).toEqual(['/app/spot/snieznik?from=fav']);
    // No link inside a link, no star in one.
    expect(czarna).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[^])*<a /);
  });

  it('leads with the best day, its mode by its icon and name, the spot big with its gauge and the day as icons; a row per day, the best marked', () => {
    const [czarna] = cards(fav());
    expect(czarna).toMatch(/^<div class="card day spotcard"><a class="cardlink" href="\/app\/spot\/czarna\?from=fav#2026-12-01"><span class="kicker"><span class="modeline">Tue 1 Dec · <svg class="ico ico-lift" width="16"[^]*?<\/svg>Lift<\/span><span class="dots3 high"/);
    expect(czarna).toContain('<span class="headline"><span><b class="spot">Czarna Góra</b></span><svg class="gauge" width="72" height="72" viewBox="0 0 84 84" role="img" aria-label="score 75 of 100">');
    expect(czarna).toContain('<span class="facts cols"><span class="fact" role="img" aria-label="avalanche level not available">');
    const rows = czarna!.match(/<a class="row scored( out)?" href="[^"]+">[^]*?<\/svg><\/a>/g)!;
    expect(rows).toHaveLength(2);
    // Each row: the day, its avalanche level, the mode's icon and name, how sure, the gauge.
    expect(rows[0]).toMatch(/^<a class="row scored" href="[^"]+"><span class="sname"><span class="modeline"><span class="when">Mon<\/span><span class="lvl" role="img" aria-label="avalanche level not available"><svg class="ava"[^]*?<svg class="ico ico-dog" width="18"[^]*?<\/svg>Dog <span class="dots3 low"/);
    expect(rows[0]).not.toContain('Best');
    expect(rows[1]).toMatch(/<span class="when">Tue<\/span>[^]*?<\/svg>Lift <span class="dots3 high"[^]*?<\/span> <b class="chip">Best<\/b><\/span><\/span><svg class="gauge" width="40"/);
    // No star on a card, nothing opening in place.
    expect(czarna).not.toContain('data-fav');
    expect(czarna).not.toContain('<details');
  });

  it('draws a day the spot is out of pale with “out”, and marks no day “Best” when every day is out', () => {
    const praded = cards(fav())[1]!;
    expect(praded).toContain('<a class="row scored out" href="/app/spot/praded?from=fav#2026-11-30">');
    expect(praded).toContain('</svg>Lift <span class="muted">out</span></span></span><svg class="gauge out" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="would score 50">');
    expect(praded).not.toContain('Best');
    expect(praded).not.toContain('outwhy');
  });

  it('says a spot with no day scored so', () => {
    expect(cards(fav())[2]).toBe('<div class="card day spotcard"><a class="cardlink" href="/app/spot/snieznik?from=fav"><span class="headline"><span><b class="spot">Śnieżnik</b></span></span><span class="nothing muted">Not scored in this run yet.</span></a></div>');
  });

  it('from an out-of-date run: the warning, stale gauges and levels, and no “Best”', () => {
    const html = fav({ outOfDate: true, ageHours: 9.2 });
    expect(html).toContain('<p class="warn">Out of date');
    const [czarna] = cards(html);
    expect(czarna).not.toContain('Best');
    expect(czarna).toContain('aria-label="score 75 of 100, not current"');
    expect(czarna).toContain('aria-label="avalanche level not available, not current"');
  });

  it('without favourites, one card saying how to add one, with a link to More', () => {
    const html = screen(renderPage(view(), NOW), 'fav');
    expect(cards(html)).toEqual([]);
    expect(html).toContain('<p class="card muted">No spots yet: tap ☆ on any spot to add it. <a href="#more">More ›</a></p>');
  });

  it('fills the stars of the favourites on the mode screens, the lead’s and the rows’, none on Best, none inside a link', () => {
    const lift = [{ date: '2026-11-30', picks: [score('praded', 82, 'lift'), score('czarna', 61, 'lift')], nearMisses: [], best: 'praded' }];
    const page = renderPage(view({ favourites, modes: { ...view().modes, lift } }), NOW);
    const liftScreen = screen(page, 'lift');
    expect(liftScreen).toContain(`<b class="spot">Praděd</b></a>${starButton('praded', true, 'Praděd')}`);
    expect(liftScreen).toContain(`Czarna Góra</a>${starButton('czarna', true, 'Czarna Góra')}`);
    expect(screen(page, 'piste')).toContain(starButton('snieznik', true, 'Śnieżnik'));
    expect(screen(renderPage(view({ modes: { ...view().modes, lift } }), NOW), 'lift')).toContain(starButton('praded', false, 'Praděd'));
    expect(screen(page, 'best')).not.toContain('data-fav');
    for (const [, inside] of page.matchAll(/<a [^>]*>([^]*?)<\/a>/g)) expect(inside).not.toContain('data-fav');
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
    // The home-screen icon opens the app itself (#259); the scope stays the whole host, the landing page in it.
    expect(manifest).toMatchObject({ start_url: '/app', scope: '/', display: 'standalone' });
    expect(manifest.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512']);
    for (const icon of manifest.icons) expect(read(icon.src).length).toBeGreaterThan(0);
  });

  it('are the only files served with MapLibre’s copy: docs/.assetsignore lets through docs/brand/ and docs/vendor/ alone (#338)', () => {
    // so /app/tours/… always reaches the Worker, which checks the sign-in and reads the tours files from R2 (#353)
    expect(read('/.assetsignore').split('\n').filter((l) => l && !l.startsWith('#'))).toEqual(['*', '!brand/', '!brand/**', '!vendor/', '!vendor/**']);
  });
});

describe('renderNoRun', () => {
  it('says the page fills after the first run, with no script', () => {
    expect(renderNoRun()).toContain('No run stored yet');
    expect(renderNoRun()).not.toContain('<script');
  });
});
