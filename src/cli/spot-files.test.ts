import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { Spot } from '../core/spots.ts';
import { checkReport } from './spot-files.ts';

// spot-check's report (#272) on entries in the feeds #287 opened: Swiss and Bavarian. Here, not in src/core, as it
// reads region files from a folder. The region files are made up (a square around each point), with the real ids of
// gitlab.com/eaws/eaws-regions; the entries are made-up hills, far from every catalogue spot.

/** A region file of one square region, 0.1° around the point. */
function regionFile(dir: string, feed: string, region: string, lat: number, lon: number): void {
  const d = 0.1;
  const ring = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]];
  const features = [{ properties: { id: region, start_date: null, end_date: null }, geometry: { type: 'Polygon', coordinates: [ring] } }];
  writeFileSync(`${dir}/${feed}_micro-regions.geojson.json`, JSON.stringify({ type: 'FeatureCollection', features }));
}

const hill = (over: Partial<Spot>): Spot => ({
  id: 'example-hill',
  name: 'Example Hill',
  country: 'CH',
  range: 'Example Range',
  lat: 46.5,
  lon: 8.0,
  topElevationM: 2400,
  baseElevationM: 1500,
  lifts: false,
  avalanche: null,
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
  ...over,
});

describe('checkReport on the feeds #287 opened', () => {
  const dir = mkdtempSync(`${tmpdir()}/spot-files-`);
  regionFile(dir, 'CH', 'CH-4213', 46.5, 8.0);
  regionFile(dir, 'DE-BY', 'DE-BY-11', 47.6, 12.95);

  it('passes a Swiss entry with its real region, the one at its point', () => {
    const report = checkReport(hill({ avalanche: { feed: 'CH', region: 'CH-4213' } }), dir, '2026-12-23');
    expect(report.result).toBe('ok');
    expect(report.lines).toContain('- feed CH, region CH-4213 (EAWS region files, 2026-12-23)');
    expect(report.lines.join('\n')).not.toContain('warning:');
  });

  it('passes a Bavarian entry with its real region, the one at its point', () => {
    const entry = hill({ id: 'example-alm', name: 'Example Alm', country: 'DE', lat: 47.6, lon: 12.95, topElevationM: 1800, baseElevationM: 900, avalanche: { feed: 'DE-BY', region: 'DE-BY-11' } });
    const report = checkReport(entry, dir, '2026-12-23');
    expect(report.result).toBe('ok');
    expect(report.lines).toContain('- feed DE-BY, region DE-BY-11 (EAWS region files, 2026-12-23)');
    expect(report.lines.join('\n')).not.toContain('warning:');
  });

  it('still refuses a Swiss region written wrong', () => {
    const report = checkReport(hill({ avalanche: { feed: 'CH', region: 'CH 4213' } }), dir, '2026-12-23');
    expect(report.result).toBe('invalid');
    expect(report.why.join(' ')).toContain('/avalanche/region');
  });
});
