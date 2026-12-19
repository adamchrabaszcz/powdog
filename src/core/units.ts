// Unit conversions for weather data. Open-Meteo reports snow depth in metres and snowfall in
// centimetres; powdog shows depths in centimetres (AGENTS.md) and keeps snow water in mm.

/**
 * Open-Meteo's snowfall cm per mm of water: a fixed ratio, whatever the temperature ("7 cm snow =
 * 10 mm precipitation water equivalent"). Only for undoing it; real fresh depth depends on density.
 */
export const OPEN_METEO_SNOW_CM_PER_MM = 0.7;

/** Open-Meteo snowfall (cm) back to the model's snow water (mm). */
export const snowfallCmToWaterMm = (cm: number): number => cm / OPEN_METEO_SNOW_CM_PER_MM;

/** Metres to centimetres, rounded to one decimal place. */
export function metresToCm(metres: number): number {
  return Math.round(metres * 1000) / 10;
}

/** Seconds of sun in an hour (Open-Meteo's `sunshine_duration`) as the share of that hour in sun, %, 0–100 (#264). */
export const sunSharePct = (seconds: number): number => Math.max(0, Math.min(100, (seconds / 3600) * 100));
