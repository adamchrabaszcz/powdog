// Whether ICON-D2 covers a new spot (#273, ADR 0022): one small forecast call at the point. Outside its area
// Open-Meteo answers HTTP 400 "No data is available for this location" (23 Dec 2026), or nulls, and the spot goes
// into `notAt` of icon_d2 and icon_d2_eps in config/models.json (#98). No I/O.

import { FORECAST_URL } from '../open-meteo.ts';
import type { Fetched } from './finding.ts';
import type { Point } from './geo.ts';

/** One day of one small variable from ICON-D2 alone. */
export const iconD2Url = (p: Point) => `${FORECAST_URL}?latitude=${p.lat}&longitude=${p.lon}&models=icon_d2&hourly=temperature_2m&forecast_days=1`;

/** ICON-D2's coverage at the point: `covered` null when the answer couldn't be read, so it's left to the owner. */
export interface IconD2Finding {
  covered: boolean | null;
  source: string;
  note: string;
}

/** Open-Meteo's reason for a model with no data at a point. */
export const NO_DATA_REASON = 'No data is available for this location';

const outside = { covered: false, note: 'ICON-D2 has no data at the point: the spot goes into notAt of icon_d2 and icon_d2_eps' };

export function iconD2Coverage(answer: Fetched, p: Point): IconD2Finding {
  const source = iconD2Url(p);
  if (answer.kind === 'failed' && (answer.json as { reason?: unknown } | undefined)?.reason === NO_DATA_REASON) return { ...outside, source };
  if (answer.kind !== 'json') return { covered: null, source, note: answer.kind === 'failed' ? answer.reason : 'no answer' };
  const json = answer.json as { hourly?: { temperature_2m?: unknown } } | null;
  const values = json?.hourly?.temperature_2m;
  if (!Array.isArray(values) || !values.length) return { covered: null, source, note: 'the answer has no hourly values' };
  return values.some((v) => typeof v === 'number') ? { covered: true, source, note: 'ICON-D2 has data at the point' } : { ...outside, source };
}
