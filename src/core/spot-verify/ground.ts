// A new spot's ground (#273, ADR 0022): OpenStreetMap's land cover around the top, by the share of a circle each
// kind covers, sampled on a grid. Glacier, then rocky (scree, bare rock), then mixed (scrub: dwarf pine), else
// grassy. No I/O.

import { inPolygon } from '../avalanche-region.ts';
import type { Ground } from '../spots.ts';
import { type Finding, sourced, unsourced } from './finding.ts';
import { type Point, metres } from './geo.ts';
import { COVERS, type Cover, type CoverShape, OVERPASS_URL } from './overpass.ts';
import type { SpotVerifySettings } from './settings.ts';

type GroundSettings = Pick<SpotVerifySettings, 'groundRadiusM' | 'groundStepM' | 'glacierMinShare' | 'rockyMinShare' | 'mixedMinShare'>;

/** The grid's points inside the circle, `groundStepM` apart. */
export function groundSamples(top: Point, s: Pick<SpotVerifySettings, 'groundRadiusM' | 'groundStepM'>): Point[] {
  const dLat = s.groundStepM / 111_320;
  const dLon = dLat / Math.cos((top.lat * Math.PI) / 180);
  const n = Math.floor(s.groundRadiusM / s.groundStepM);
  const out: Point[] = [];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const p = { lat: top.lat + i * dLat, lon: top.lon + j * dLon };
      if (metres(top, p) <= s.groundRadiusM) out.push(p);
    }
  }
  return out;
}

/** The share of the samples each kind of cover holds; a point under two counts once, for the first in `COVERS`' order. */
export function coverShares(shapes: CoverShape[], samples: Point[]): Record<Cover, number> {
  const counts = Object.fromEntries(COVERS.map((c) => [c, 0])) as Record<Cover, number>;
  const ordered = [...shapes].sort((a, b) => COVERS.indexOf(a.cover) - COVERS.indexOf(b.cover));
  for (const p of samples) {
    const hit = ordered.find((shape) => shape.polygons.some((polygon) => inPolygon(p.lon, p.lat, polygon)));
    if (hit) counts[hit.cover]++;
  }
  return Object.fromEntries(COVERS.map((c) => [c, samples.length ? counts[c] / samples.length : 0])) as Record<Cover, number>;
}

/** The ground from the shares; null when no land cover holds any sample: nothing to read it from. */
export function groundFrom(shares: Record<Cover, number>, s: GroundSettings): Ground | null {
  if (COVERS.every((c) => shares[c] === 0)) return null;
  if (shares.glacier >= s.glacierMinShare) return 'glacier';
  if (shares.rock >= s.rockyMinShare) return 'rocky';
  if (shares.scrub >= s.mixedMinShare) return 'mixed';
  return 'grassy';
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function verifyGround(shapes: CoverShape[], top: Point, s: GroundSettings): Finding {
  const shares = coverShares(shapes, groundSamples(top, s));
  const ground = groundFrom(shares, s);
  const within = `within ${s.groundRadiusM / 1000} km`;
  if (!ground) return unsourced('ground', `no land cover on OpenStreetMap ${within} of the top`);
  const words = COVERS.filter((c) => shares[c] > 0).map((c) => `${c} ${pct(shares[c])}`).join(', ');
  return sourced('ground', ground, OVERPASS_URL, `land cover ${within}: ${words}`, true);
}
