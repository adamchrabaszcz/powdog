import { describe, expect, it } from 'vitest';
import type { Mode, Score } from '../core/scoring/index.ts';
import { OUT_OF_DATE_HOURS } from '../core/serve.ts';
import type { SpotView } from '../core/spot-view.ts';
import { HOME_SCRIPT, starButton } from './home-script.ts';
import { logo } from './html.ts';
import { renderSpotNotFound, renderSpotPage } from './spot-page.ts';
import { CSS, SPOT_CSS } from './style.ts';
import { toursMapConfig } from './tours-layers.ts';

// A spot's page (#230): made-up scores for one spot, the page read back as text.

const NOW = Date.parse('2026-11-30T12:00:00Z');

/** The bar's first row, as the main screens' top bar has it: the logo and name, home to the app (#387). */
const HOME = `<a class="home" href="/app">${logo(30)}<span class="name">powdog</span></a>`;
const score = (mode: Mode, value: number, over: Partial<Score> = {}): Score => ({
  spotId: 'praded',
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
  avalancheLevel: 2,
  reasons: ['avalanche danger 2', 'sunny <and> calm'],
  ...over,
});
const outInPiste = score('piste', 0, { excluded: true, scoreIfAllowed: 74, failedRules: 1, reasons: ['gusts 60 km/h: lifts may close', 'avalanche danger 2', 'firm snow'] });
const view = (over: Partial<SpotView> = {}): SpotView => ({
  spot: { id: 'praded', name: 'Praděd <top>', range: 'Jeseníky', exposure: ['N'] },
  days: [
    { date: '2026-11-29', scores: [score('lift', 91, { date: '2026-11-29' })] },
    { date: '2026-11-30', scores: [score('lift', 62), score('dog', 48, { confidence: 'low' }), outInPiste] },
    { date: '2026-12-01', scores: [score('dog', 55, { date: '2026-12-01' })] },
  ],
  runAt: '2026-11-30T10:17:00.000Z',
  ageHours: 1.7,
  outOfDate: false,
  homeBase: false,
  spotNames: { praded: 'Praděd <top>' },
  facts: {},
  avalanche: {},
  stations: {},
  liftStatus: {},
  snow: [],
  planAhead: null,
  forecastDays: {},
  shortRange: { days: {}, twoDays: {} },
  storms: {},
  ...over,
});
/** One day's card. */
const card = (page: string, label: string) => page.slice(page.indexOf(`<span>${label}`)).split('</section>')[0]!;
/** The aria-labels of a card's chip row, in order. */
const chips = (html: string) =>
  [...html.slice(html.indexOf('<span class="facts cols">'), html.indexOf('<div class="')).matchAll(/class="fact( muted)?" role="img" aria-label="([^"]+)"/g)].map((m) => m[2]);

describe('renderSpotPage', () => {
  it('is a whole page in the app’s look: back to More, the spot’s name with its star and range, escaped, the home script last (#268)', () => {
    const page = renderSpotPage(view(), NOW);
    expect(page).toMatch(/^<!doctype html>/);
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(page).toContain(`</main>\n<script>${HOME_SCRIPT}</script>\n</body>`);
    // One status line for the page (#268), at the foot of its content.
    expect(page.match(/<[a-z]+ [^>]*data-page-status role="status"/g)).toHaveLength(1);
    expect(page).toContain('<p class="pagestatus" data-page-status role="status" aria-live="polite"></p>\n</main>');
    expect(page).toContain('<link rel="manifest" href="/brand/manifest.webmanifest">');
    expect(page).toContain(`<main class="spot">\n<header class="spotbar">${HOME}<div class="barrow"><a class="back" href="/app#more">‹ More</a>`);
    expect(page).toContain(`<header class="spothead"><div class="named"><h1>Praděd &lt;top&gt;</h1>${starButton('praded', false, 'Praděd <top>')}</div><p class="muted">Jeseníky</p></header>`);
    expect(page).not.toContain('class="warn"');
  });

  it('gives each day’s card its date as an id, for a link to that day (#276)', () => {
    const days = [
      { date: '2026-11-30', scores: [score('lift', 82)] },
      { date: '2026-12-01', scores: [score('lift', 70, { date: '2026-12-01' })] },
    ];
    const page = renderSpotPage(view({ days }), NOW);
    expect(page).toContain('<section class="card day" id="2026-11-30">');
    expect(page).toContain('<section class="card day" id="2026-12-01">');
  });

  it('pins a bar to the top as the main screens’ top bar: the logo and name home, then the way back and the spot’s name small and escaped (it fades in by CSS) (#387)', () => {
    const page = renderSpotPage(view(), NOW);
    expect(page).toContain(
      `<header class="spotbar">${HOME}<div class="barrow"><a class="back" href="/app#more">‹ More</a><span class="barname" aria-hidden="true">Praděd &lt;top&gt;</span></div></header>`,
    );
    // the bar comes first in the page's column, so it sticks above everything else
    expect(page.indexOf('<header class="spotbar">')).toBeLessThan(page.indexOf('<header class="spothead">'));
    expect(SPOT_CSS).toMatch(/\.spotbar\{position:sticky;top:0;/);
  });

  it('goes back to More by default and to Your spots when opened from there (#276)', () => {
    const more = `<main class="spot">\n<header class="spotbar">${HOME}<div class="barrow"><a class="back" href="/app#more">‹ More</a>`;
    const fav = `<main class="spot">\n<header class="spotbar">${HOME}<div class="barrow"><a class="back" href="/app#fav">‹ Your spots</a>`;
    expect(renderSpotPage(view(), NOW)).toContain(more);
    expect(renderSpotPage(view(), NOW, new Set(), 'more')).toContain(more);
    const page = renderSpotPage(view(), NOW, new Set(), 'fav');
    expect(page).toContain(fav);
    expect(page).not.toContain('‹ More');
  });

  it('goes back to the mode screen or Best it was opened from (#375)', () => {
    const bar = (hash: string, label: string) => `<div class="barrow"><a class="back" href="/app#${hash}">‹ ${label}</a>`;
    for (const [back, label] of [['lift', 'Lift'], ['splitboard', 'Split'], ['dog', 'Dog'], ['piste', 'Piste'], ['best', 'Best']] as const) {
      const page = renderSpotPage(view(), NOW, new Set(), back);
      expect(page, back).toContain(bar(back, label));
      expect(page, back).not.toContain('‹ More');
    }
  });

  it('keeps the status line in the accessibility tree while empty, so it is announced when it fills (#276)', () => {
    expect(CSS).not.toMatch(/\.pagestatus:empty\{[^}]*display:none/);
    expect(CSS).toMatch(/\.pagestatus:empty\{[^}]*height:0/);
  });

  it('fills the star of a favourite (#268)', () => {
    expect(renderSpotPage(view(), NOW, new Set(['praded']))).toContain(starButton('praded', true, 'Praděd <top>'));
    expect(renderSpotPage(view(), NOW, new Set(['other']))).toContain(starButton('praded', false, 'Praděd <top>'));
  });

  it('has a card per day from today, its day as icons and the bulletin’s problems once, then a row per mode with its gauge', () => {
    const problems = [{ type: 'wind_slab', aspects: ['E'], lower: 1200, upper: null }];
    const page = renderSpotPage(view({ avalanche: { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } } } } as Partial<SpotView>), NOW);
    expect(page).not.toContain('Sun 29 Nov'); // yesterday's left out
    expect(page.indexOf('Mon 30 Nov')).toBeLessThan(page.indexOf('Tue 1 Dec'));
    const today = card(page, 'Mon 30 Nov');
    expect(today).toMatch(/^<span>Mon 30 Nov<\/span><\/h2><details class="dayinfo"><summary><span class="facts cols">/);
    expect(today.match(/class="facts cols"/g)).toHaveLength(1);
    expect(today.match(/<div class="problems">/g)).toHaveLength(1);
    expect(today).toContain('aria-label="Wind slab, on east slopes, 1200 m and above"');
    // A row per mode, best first as spotView orders them, its icon and title, how sure, its gauge; opened, its own reasons.
    const rows = [...today.matchAll(/<details class="row scored( out)?"><summary>(.*?)<\/summary>(.*?)<\/details>/g)];
    expect(rows.map((r) => r[2]!.match(/<\/svg>([^<]+)/)![1]!.trim())).toEqual(['Lift', 'Dog', 'Piste']);
    expect(rows[0]![2]).toContain('<span class="modeline"><svg class="ico ico-lift" width="18"');
    expect(rows[0]![2]).toContain('aria-label="high confidence"');
    expect(rows[0]![2]).toContain('<svg class="gauge" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="score 62 of 100">');
    expect(rows[1]![2]).toContain('aria-label="score 48 of 100"');
    // The avalanche line every mode lists is the day's (below); sunny is lift's and dog's, not piste's.
    expect(rows[0]![3]).toMatch(/^<ul class="reasons icons"><li><svg class="ico ico-sun"[^>]*>.*?<\/svg><span>sunny &lt;and&gt; calm<\/span><\/li><\/ul>$/);
    expect(rows[1]![3]).toContain('<span>sunny &lt;and&gt; calm</span>');
    expect(card(page, 'Tue 1 Dec')).toContain('aria-label="score 55 of 100"');
  });

  it('draws the day’s chips from its best mode: piste’s lift and routes chips and no temperature when piste leads', () => {
    const f = { cloudPct: 10, sunFrom: 9, sunTo: 13, windKmh: 12, gustKmh: 20, tempMinC: -8, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: {} };
    const status = {
      at: '2026-11-30T07:12:00.000Z',
      reportAt: '2026-11-30T07:12:00.000Z',
      status: 'open' as const,
      lifts: { open: 4, total: 9, list: [] },
      routes: { open: 3, total: 17, openKm: 2.1, totalKm: 12, list: [] },
    };
    const days = [{ date: '2026-11-30', scores: [score('piste', 80), score('lift', 62)] }];
    const today = card(renderSpotPage(view({ days, facts: { praded: { '2026-11-30': f } }, liftStatus: { praded: status } }), NOW), 'Mon 30 Nov');
    expect(chips(today)).toEqual(['avalanche danger 2', 'sunny, sunniest 9:00–13:00', 'wind 12 km/h', '4 of 9 lifts open (LiftRadar)', '2.1 of 12 km of pistes open (LiftRadar)']);
    // Lift leading the same day: its temperature, no lift chips.
    const lift = card(renderSpotPage(view({ days: [{ date: '2026-11-30', scores: [score('lift', 82), score('piste', 80)] }], facts: { praded: { '2026-11-30': f } }, liftStatus: { praded: status } }), NOW), 'Mon 30 Nov');
    expect(chips(lift)).toContain('-8 to -3 °C');
    expect(chips(lift)).not.toContain('4 of 9 lifts open (LiftRadar)');
  });

  it('names the side the chips are for at a spot ridden on more than one side, from the best mode’s score; none at a one-sided spot', () => {
    const two = { id: 'praded', name: 'Praděd', range: 'Jeseníky', exposure: ['N', 'SE', 'flat'] } as SpotView['spot'];
    const at = (side: Score['side'], spot = two) =>
      card(renderSpotPage(view({ spot, days: [{ date: '2026-11-30', scores: [score('dog', 70, side ? { side } : {}), score('lift', 60, { side: 'N' })] }] }), NOW), 'Mon 30 Nov');
    expect(at('SE')).toMatch(/^<span>Mon 30 Nov <span class="muted side">SE side<\/span><\/span><\/h2>/);
    expect(at('flat')).toContain('<span class="muted side">open slopes</span>');
    expect(at(undefined)).not.toContain('class="muted side"');
    expect(at('SE', { ...two, exposure: ['SE'] })).not.toContain('class="muted side"');
  });

  it('shows a mode the spot is out of pale, with why, its would-be score, and opened the rest of its own reasons', () => {
    const today = card(renderSpotPage(view(), NOW), 'Mon 30 Nov');
    const out = today.match(/<details class="row scored out"><summary>(.*?)<\/summary>(.*?)<\/details>/)!;
    expect(out[1]).toContain('<span class="muted outwhy">out: gusts 60 km/h: lifts may close</span>');
    expect(out[1]).toContain('<svg class="gauge out" width="40" height="40" viewBox="0 0 84 84" role="img" aria-label="would score 74">');
    expect(out[1]).not.toContain('confidence');
    expect(out[2]).not.toContain('gusts 60 km/h');
    expect(out[2]).not.toContain('avalanche danger 2'); // the day's, in its conditions
    expect(out[2]).toContain('<span>firm snow</span>');
    // A fact put it out: no gauge; alone that day, every line is the day's, so the row doesn't open.
    const banned = score('dog', 0, { excluded: true, failedRules: 1, facts: 1, reasons: ['dogs are not allowed here', 'avalanche danger 2'] });
    const page = renderSpotPage(view({ days: [{ date: '2026-11-30', scores: [banned] }] }), NOW);
    expect(page).toContain('out: dogs are not allowed here</span></span></div>');
  });

  describe('the day’s conditions once, each mode on its own lines', () => {
    const status = {
      at: '2026-11-30T07:12:00.000Z',
      reportAt: '2026-11-30T07:12:00.000Z',
      status: 'open' as const,
      lifts: { open: 1, total: 2, list: [{ name: 'Top chair', open: true, top: true }] },
      routes: { open: 0, total: 1, openKm: null, totalKm: null, list: [{ name: 'Top run', open: false, difficulty: 'difficult' as const }] },
    };
    const crust = 'new snow on a crust: poor bonding, avalanche warning sign';
    const days = [
      {
        date: '2026-11-30',
        scores: [score('lift', 62), score('splitboard', 58, { notes: 2, reasons: ['avalanche danger 2', crust, 'sunny <and> calm'] }), score('dog', 48, { reasons: ['avalanche danger 2', 'sunny <and> calm', 'dog-friendly ridge'] })],
      },
    ];
    const today = (over: Partial<SpotView> = {}) => card(renderSpotPage(view({ days, liftStatus: { praded: status }, ...over } as Partial<SpotView>), NOW), 'Mon 30 Nov');
    const dayinfo = (html: string) => html.match(/<details class="dayinfo">.*?<\/details>/)![0];
    const rows = (html: string) => [...html.matchAll(/<(details|div) class="row scored( out)?">(.*?)<\/\1>/g)].map((m) => m[0]);

    it('lists what’s open once per day, in the day’s conditions, with three modes scored', () => {
      const html = today();
      expect(html.match(/<ul class="reasons icons lifts">/g)).toHaveLength(1);
      expect(dayinfo(html)).toContain('<ul class="reasons icons lifts">');
      // The icons alone open it, as a mode screen's day card: no opener taking their width.
      expect(dayinfo(html)).not.toContain('class="chev"');
    });

    it('puts a line every mode lists in the day’s conditions and in no row; a mode’s own line, a safety note too, in its row only', () => {
      const html = today();
      const [info, [lift, split, dog]] = [dayinfo(html), rows(html)];
      for (const line of ['<span>avalanche danger 2</span>', '<span>sunny &lt;and&gt; calm</span>']) {
        expect(info).toContain(line);
        for (const row of [lift, split, dog]) expect(row).not.toContain(line);
      }
      expect(split).toContain(`<span>${crust}</span>`);
      expect(info).not.toContain(crust);
      expect(dog).toContain('<span>dog-friendly ridge</span>');
      expect(info).not.toContain('dog-friendly ridge');
      // Lift has nothing of its own: the same row, not opening.
      expect(lift).toMatch(/^<div class="row scored"><span class="sname"><span class="modeline"><svg class="ico ico-lift"[^]*aria-label="score 62 of 100"/);
      expect(split).toMatch(/^<details class="row scored"><summary>/);
    });

    it('opens the day’s conditions on the bulletin’s problems first, as an opened mode card does; the level stays on the icons', () => {
      const problems = [{ type: 'wind_slab', aspects: ['E'], lower: 1200, upper: null }];
      const html = today({ avalanche: { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } } } } as Partial<SpotView>);
      expect(dayinfo(html)).toContain('</summary><div class="problems">');
      expect(html.match(/<div class="problems">/g)).toHaveLength(1);
    });

    it('still opens on the problems when the day has nothing else to list', () => {
      const problems = [{ type: 'wind_slab', aspects: ['E'], lower: 1200, upper: null }];
      const alone = [{ date: '2026-11-30', scores: [score('lift', 62, { reasons: [] })] }];
      const html = today({ days: alone, liftStatus: {}, avalanche: { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, problems } } } } as Partial<SpotView>);
      expect(dayinfo(html)).toContain('</summary><div class="problems">');
    });
  });

  it('marks a level whose bulletin has ended, on the chip and the avalanche line in the day’s conditions (#186)', () => {
    const avalanche = { praded: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true } } };
    const today = card(renderSpotPage(view({ avalanche }), NOW), 'Mon 30 Nov');
    const marked = /<span>avalanche danger 2 <span class="muted">\(bulletin for Mon 30 Nov, expired\)<\/span><\/span>/g;
    expect(today).toContain('aria-label="avalanche danger 2, bulletin for Mon 30 Nov, expired"');
    expect(today.match(marked)).toHaveLength(1);
    expect(today.match(/<details class="dayinfo">.*?<\/details>/)![0]).toMatch(marked);
  });

  it('marks an out-of-date run as the mode screens do: the warning, the safety notes not current, no green gauge', () => {
    const page = renderSpotPage(view({ outOfDate: true, ageHours: 9.2 }), NOW);
    expect(page).toContain(`</header><p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best, and the safety notes aren’t current.</p>`);
    expect(page).toContain('<span>avalanche danger 2 <span class="muted">(not current, run of Mon 11:17)</span></span>');
    expect(page).toContain('aria-label="avalanche danger 2, not current"');
    expect(page).toContain('aria-label="score 62 of 100, not current"');
    expect(page).not.toMatch(/stroke="var\(--high\)" stroke-width="8"/);
  });

  it('shows the range’s card from Snow, with the day axis and the legend, when the range has one', () => {
    const snow = [{ range: 'Jeseníky', spotId: 'praded', from: '2026-11-30', until: '2026-12-01', cm: 20, lo: 16, hi: 24, byModel: { icon_d2: 22, ecmwf_ifs: 18 } }];
    const page = renderSpotPage(view({ snow }), NOW);
    expect(page).toContain('<div class="spotsnow"><div class="strip axis" aria-hidden="true"><i>M<b>30</b></i>');
    expect(page).toContain('<details class="card range"><summary><span class="head"><b>Jeseníky</b>');
    expect(page).toContain('<span class="sr">16–24 cm, Mon 30 Nov–Tue 1 Dec</span><svg class="strip"');
    expect(page).toContain('<p class="snowkey muted"');
    expect(page).toContain('<pattern id="plan"');
    expect(page).not.toContain('No big snowfall');
    // Another range's snowfall isn't this spot's.
    expect(renderSpotPage(view({ snow: [{ ...snow[0]!, range: 'Karkonosze' }] }), NOW)).toContain('<p class="card">No big snowfall coming in Jeseníky.</p>');
  });

  it('says no big snowfall is coming to the range, or, from an out-of-date run, that the forecast’s snowfalls aren’t shown', () => {
    expect(renderSpotPage(view(), NOW)).toContain('<p class="card">No big snowfall coming in Jeseníky.</p>');
    const old = renderSpotPage(view({ outOfDate: true, ageHours: 9.2 }), NOW);
    expect(old).toContain('<p class="card">The forecast’s snowfalls aren’t shown.</p>');
    expect(old).not.toContain('No big snowfall');
  });

  it('says so for a spot the run didn’t score, or scored only before today', () => {
    for (const days of [[], [view().days[0]!]]) {
      const page = renderSpotPage(view({ days }), NOW);
      expect(page).toContain('<p class="card">Not scored in this run yet.</p>');
      expect(page).not.toContain('class="row scored');
    }
  });
});

describe('the tours map’s card (#338)', () => {
  const region = { feed: 'CZ', region: 'CZ-06' };
  const tours = (loops: number | null = 9) => ({ loops, avalanche: region });
  const cardOf = (page: string) => page.slice(page.indexOf('<section class="card tours"'), page.indexOf('</section>', page.indexOf('<section class="card tours"')) + 10);
  /** The scripts the browser runs inline: none but the home script (JSON data and the module from our address aren't). */
  const inline = (page: string) => [...page.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]);

  it('comes after the day cards and before the range’s snow', () => {
    const page = renderSpotPage(view(), NOW, new Set(), 'more', tours());
    expect(page.indexOf('Tue 1 Dec')).toBeLessThan(page.indexOf('<section class="card tours"'));
    expect(page.indexOf('<section class="card tours"')).toBeLessThan(page.indexOf('No big snowfall coming'));
  });

  it('says so for a spot without a live build: no button, no map, nothing loaded', () => {
    for (const page of [renderSpotPage(view(), NOW), renderSpotPage(view(), NOW, new Set(), 'more', tours(null))]) {
      expect(cardOf(page)).toBe('<section class="card tours"><h2 class="kicker"><span>Tours map</span></h2><p class="muted">No tours map for this spot yet.</p></section>');
      expect(page.match(/<script/g)).toHaveLength(1);
      expect(page).not.toContain('/vendor/');
    }
  });

  it('shows the loop count and a button; the map, its views, the layers button, the legend and the list wait hidden for the tap', () => {
    const html = cardOf(renderSpotPage(view(), NOW, new Set(), 'more', tours()));
    expect(html).toContain('<h2 class="kicker"><span>Tours map</span><span>9 loops</span></h2>');
    expect(cardOf(renderSpotPage(view(), NOW, new Set(), 'more', tours(1)))).toContain('<span>1 loop</span>');
    expect(html).toContain('<button type="button" data-tours-open>Show the tours map</button>');
    expect(html).toContain('<div class="tbox" data-tours-box hidden>');
    expect(html).toContain(
      '<span class="views" role="group" aria-label="View" data-tours-views><button type="button" data-base="simple" aria-pressed="true">Simple</button><button type="button" data-base="topo" aria-pressed="false">Topo</button></span><button type="button" class="t3d" data-tours-3d aria-pressed="false">3D</button><button type="button" class="tlayers" data-tours-layers aria-expanded="false">Layers</button>',
    );
    for (const part of ['data-tours-map', 'data-tours-sheet hidden', 'data-tours-details hidden', 'data-tours-list', 'data-tours-status role="status"', 'class="tlegend"']) expect(html, part).toContain(part);
    // The legend in the map's own colours: the descent's ramp, the safety colours of the steep slopes, 30° an outline as the map draws it (#346).
    expect(html).toContain('aria-label="descent, darker where steeper" style="background:linear-gradient(90deg,#45a87c,#1f9467,#00804f,#00613d,#003f28)"');
    expect(html).toContain('aria-label="slopes over 30° (outlined), 35° and 40°"><span class="tsteep line" style="border-color:#e8c51a">30°</span><span class="tsteep" style="background:#f97316">35°</span><span class="tsteep" style="background:#d13a2a">40°</span>');
    expect(html).toContain('<template data-tours-icon="lift"><svg class="ico ico-lift"');
    expect(html).toContain('<template data-tours-icon="split"><svg class="ico ico-splitboard"');
    // the loop row's line icons (#365): GPX, watch, ridden, report
    for (const k of ['download', 'watch', 'tick', 'flag']) expect(html).toContain(`<template data-tours-icon="${k}"><svg class="ico ico-${k}"`);
  });

  it('embeds the layers as JSON and loads the map’s module from our own address: no other inline script', () => {
    const page = renderSpotPage(view(), NOW, new Set(), 'more', tours());
    const json = page.match(/<script type="application\/json" id="pd-tours">([^]*?)<\/script>/)![1]!;
    expect(JSON.parse(json)).toEqual(toursMapConfig('praded', region));
    expect(json).not.toContain('<');
    expect(page).toContain('<script type="module" src="/app/tours-map.js"></script>');
    expect(inline(page)).toEqual([HOME_SCRIPT]);
    expect(page.match(/<script/g)).toHaveLength(3);
  });

  it('carries today’s avalanche level as the day’s chips say it, and an ended bulletin grey and labelled, never as current', () => {
    const level = (over: Partial<SpotView>) => cardOf(renderSpotPage(view(over), NOW, new Set(), 'more', tours())).match(/<template data-tours-level>([^]*?)<\/template>/)![1]!;
    expect(level({})).toMatch(/^<span class="lvl" role="img" aria-label="avalanche danger 2">.*<\/span> <span>avalanche danger 2<\/span>$/);
    const ended = level({ avalanche: { praded: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true } } } } as Partial<SpotView>);
    expect(ended).toContain('<span class="muted">avalanche danger 2, bulletin for Mon 30 Nov, expired</span>');
    expect(level({ outOfDate: true, ageHours: 9.2 })).toContain('<span class="muted">avalanche danger 2, not current</span>');
    expect(level({ days: [] })).toBe('<span class="muted">avalanche level not available</span>');
    // In the evening the scores start tomorrow (#436): tomorrow's level, with its day, never "not available".
    const evening = level({ days: [{ date: '2026-12-01', scores: [score('lift', 70, { date: '2026-12-01' })] }] });
    expect(evening).toMatch(/^<span class="lvl" role="img" aria-label="avalanche danger 2">.*<\/span> <span>Tue 1 Dec: avalanche danger 2<\/span>$/);
    expect(level({ days: [{ date: '2026-11-29', scores: [score('lift', 70, { date: '2026-11-29' })] }] })).toBe('<span class="muted">avalanche level not available</span>');
    // The legend shows the same level beside the steep slopes.
    const html = cardOf(renderSpotPage(view({ outOfDate: true, ageHours: 9.2 }), NOW, new Set(), 'more', tours()));
    expect(html).toContain('<span class="tlevel"><span class="lvl" role="img" aria-label="avalanche danger 2, not current">');
  });
});

describe('renderSpotNotFound', () => {
  it('is a page in the same look with the way back, no script', () => {
    const page = renderSpotNotFound();
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).toContain(`<header class="spotbar">${HOME}<div class="barrow"><a class="back" href="/app#more">‹ More</a></div></header>`);
    expect(page).toContain('No such spot');
    expect(page).not.toContain('<script');
  });
});
