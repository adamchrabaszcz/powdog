import { describe, expect, it } from 'vitest';
import { applyFindings } from '../spot-verify.ts';
import type { Spot } from '../spots.ts';
import { verifyBase } from './base.ts';
import { checkLinks, overpassTurboUrl } from './check-links.ts';
import { VERIFIED_FIELDS } from './finding.ts';

// Made-up spots: a touring hill and a resort on LiftRadar.
const touring: Spot = {
  id: 'example-hill',
  name: 'Example Hill',
  country: 'PL',
  range: 'Example Range',
  lat: 49.123456,
  lon: 19.654321,
  topElevationM: 1300,
  baseElevationM: 700,
  lifts: false,
  avalanche: null,
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
};
const resort: Spot = { ...touring, id: 'example-resort', lifts: true, liftradar: 'pl/example-resort', pisteKm: 10, liftCount: 4 };
const urls = (links: { url: string }[]) => links.map((l) => l.url);

describe('checkLinks (#301)', () => {
  it('links every field to a page at the spot’s own coordinates, rounded to 5 decimals', () => {
    expect(urls(checkLinks('exposure', touring))).toEqual([
      'https://mapy.com/en/turisticka?source=coor&id=19.65432%2C49.12346&x=19.65432&y=49.12346&z=15',
      'https://api.open-meteo.com/v1/elevation?latitude=49.12346&longitude=19.65432',
    ]);
    expect(urls(checkLinks('dogs', touring))).toEqual(['https://www.openstreetmap.org/?mlat=49.12346&mlon=19.65432#map=15/49.12346/19.65432']);
    for (const field of VERIFIED_FIELDS) expect(checkLinks(field, touring).length).toBeGreaterThan(0);
  });

  it('links the top’s height to the topo map and Open-Meteo’s height at the point (#412)', () => {
    expect(checkLinks('topElevationM', resort).map((l) => l.label)).toEqual(['topo map', 'Open-Meteo height']);
    expect(urls(checkLinks('topElevationM', touring))).toEqual(urls(checkLinks('exposure', touring)));
  });

  it('sends a resort’s base, lifts and piste km to LiftRadar, a touring base to the maps', () => {
    for (const field of ['baseElevationM', 'pisteKm', 'liftCount'] as const) {
      // its page and its map, for people; the JSON stays in the source column (#407)
      expect(urls(checkLinks(field, resort))).toEqual(['https://liftradar.eu/resort/pl/example-resort', 'https://liftradar.eu/map?r=pl/example-resort']);
    }
    expect(checkLinks('baseElevationM', touring).map((l) => l.label)).toEqual(['OSM map', 'topo map']);
  });

  it('opens the ground’s query on overpass-turbo only when the run gives it, never the bare API', () => {
    expect(checkLinks('ground', touring).map((l) => l.label)).toEqual(['OSM map']);
    const query = 'way(around:500,49.1,19.6)["natural"~"^(scree)$"];\nout geom;';
    const turbo = checkLinks('ground', touring, { overpassQuery: query })[1]!.url;
    expect(turbo).toBe(overpassTurboUrl(query));
    expect(decodeURIComponent(turbo.slice('https://overpass-turbo.eu/?Q='.length, -'&R'.length))).toBe(query);
    // No bracket left raw, so the markdown link around it holds.
    expect(turbo).not.toMatch(/[()]/);
    const all = VERIFIED_FIELDS.flatMap((f) => urls(checkLinks(f, resort, { overpassQuery: query })));
    expect(all.some((u) => u.startsWith('https://overpass-api.de'))).toBe(false);
  });

  it('puts a touring base’s own height first, before the field’s maps', () => {
    const base = verifyBase([{ ref: 'node/1', kind: 'parking', name: null, lat: 49.1, lon: 19.6 }], [690], touring, 1300, { baseWithinKm: 8, baseMinDropM: 200 });
    const row = applyFindings(touring, [base], { weakFields: [] }).rows[0]!;
    expect(row.check.map((l) => l.label)).toEqual(['its Open-Meteo height', 'OSM map', 'topo map']);
    expect(row.check[0]!.url).toBe('https://api.open-meteo.com/v1/elevation?latitude=49.1&longitude=19.6');
  });
});
