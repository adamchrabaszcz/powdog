// What the spot verifiers can be tuned by (#273, ADR 0022): distances, shares and angles, passed in with these
// defaults (ADR 0011). The calibration (`npm run spot-verify -- --calibrate`) runs them on every catalogue spot.

import type { VerifiedField } from './finding.ts';

export interface SpotVerifySettings {
  /** A touring base is the nearest trailhead, parking or village within this distance of the top, km. */
  baseWithinKm: number;
  /** …and at least this far below the top, m: a car park on the summit's own shoulder is no base. */
  baseMinDropM: number;
  /** At most this many base candidates, nearest first, get a height: one elevation call holds 100. */
  baseMaxCandidates: number;
  /** A lift spot's sides come from the pistes within this distance of the top, m. */
  pisteRadiusM: number;
  /** A side counts when this share of the pistes' length faces it, 0–1. */
  pisteMinShare: number;
  /** A touring spot's sides: the terrain at these distances from the top, on 8 bearings, m. */
  terrainDistancesM: number[];
  /** A side counts when its mean slope down from the top is at least this steep, degrees. */
  terrainMinSlopeDeg: number;
  /** The land cover read within this distance of the top, m… */
  groundRadiusM: number;
  /** …sampled on a grid of this spacing, m. */
  groundStepM: number;
  /** Glacier when at least this share of the circle is glacier, 0–1. */
  glacierMinShare: number;
  /** Rocky when at least this share is scree or bare rock. */
  rockyMinShare: number;
  /** Mixed when at least this share is scrub (dwarf pine). */
  mixedMinShare: number;
  /** Riding ground (a lift's top, the terrain around a touring point) more than this above the point warns that the point isn't the top, m. */
  topMarginM: number;
  /**
   * Fields the calibration found too often wrong (ADR 0022): their sourced value is set but they stay in `verify`,
   * so a weak source never opens a pull request by itself.
   */
  weakFields: VerifiedField[];
}

export const DEFAULT_SPOT_VERIFY: SpotVerifySettings = {
  baseWithinKm: 8,
  baseMinDropM: 100,
  baseMaxCandidates: 100,
  pisteRadiusM: 3000,
  pisteMinShare: 0.2,
  terrainDistancesM: [300, 600, 1000],
  terrainMinSlopeDeg: 15,
  groundRadiusM: 1000,
  groundStepM: 100,
  glacierMinShare: 0.1,
  rockyMinShare: 0.15,
  mixedMinShare: 0.15,
  topMarginM: 100,
  // The calibration of 23 Dec 2026 (ADR 0022) against the owner's bar of 80%: base 76%, ground 70%, lift count 69%,
  // exposure 56% (touring tops read as flat), piste km 50%. Their values are set and shown with the source, but
  // the owner confirms them (`/spot accept`) until a better verifier passes the bar.
  weakFields: ['baseElevationM', 'pisteKm', 'liftCount', 'exposure', 'ground'],
};
