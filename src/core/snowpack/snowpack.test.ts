import { describe, expect, it } from 'vitest';
import { type Slope, type WeatherHour, buildSnowpack, freshDensity } from './index.ts';

/** Fixed-weather builder: `n` hours of the same weather. */
function hours(n: number, w: Partial<Omit<WeatherHour, 'time'>>): WeatherHour[] {
  return Array.from({ length: n }, () => ({ time: '', temperatureC: -5, snowWaterMm: 0, rainMm: 0, windKmh: 5, ...w }));
}
const timed = (hs: WeatherHour[]) => hs.map((h, i) => ({ ...h, time: new Date(Date.UTC(2026, 0, 1, i)).toISOString() }));
// An old base laid a week earlier, so the scenarios below happen on top of real snow.
const base = () => [...hours(24, { temperatureC: -6, snowWaterMm: 2 }), ...hours(24 * 5, { temperatureC: -6 })];

describe('freshDensity', () => {
  it('makes colder snow lighter', () => {
    expect(freshDensity(-12)).toBeLessThan(freshDensity(-3));
    expect(freshDensity(-3)).toBeLessThan(freshDensity(1));
  });
});

describe('buildSnowpack', () => {
  it('a cold dump with little wind is light powder', () => {
    const p = buildSnowpack(timed([...base(), ...hours(24, { temperatureC: -8, snowWaterMm: 1, windKmh: 10 })]));
    expect(p.newSnow24hCm).toBe(30); // 24 mm of water at 80 kg/m³
    expect(p.newSnowQuality).toBe('light');
    expect(p.surface).toBe('powder');
    expect(p.flags).toEqual({ crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false });
  });

  it('a thaw then a freeze leaves a crust, and new snow on it is flagged', () => {
    const p = buildSnowpack(
      timed([
        ...base(),
        ...hours(12, { temperatureC: 3 }),
        ...hours(12, { temperatureC: -5 }),
        ...hours(10, { temperatureC: -6, snowWaterMm: 0.8 }),
        ...hours(14, { temperatureC: -6 }),
      ]),
    );
    expect(p.flags.crust).toBe(true);
    expect(p.flags.newSnowOnCrust).toBe(true);
    expect(p.newSnow72hCm).toBe(10); // 8 mm of water at 80 kg/m³
  });

  it('10 mm of snow water at −10 °C falls as about 17 cm of powder, not 7 (#46)', () => {
    // Open-Meteo reports this as 7 cm (a fixed 0.7 cm per mm); at 60 kg/m³ it is 16.7 cm.
    const p = buildSnowpack(timed(hours(10, { temperatureC: -10, snowWaterMm: 1 })));
    expect(p.newSnow24hCm).toBe(16.7);
    expect(p.newSnowQuality).toBe('light');
  });

  it('a thaw without new snow leaves a crust at the surface', () => {
    const p = buildSnowpack(timed([...base(), ...hours(10, { temperatureC: 4 }), ...hours(24, { temperatureC: -4 })]));
    expect(p.surface).toBe('crust');
    expect(p.flags.newSnowOnCrust).toBe(false);
  });

  it('a thaw on bare ground makes no crust, so the first snowfall is not flagged', () => {
    const p = buildSnowpack(timed([...hours(24, { temperatureC: 6 }), ...hours(20, { temperatureC: -6, snowWaterMm: 1 })]));
    expect(p.flags.crust).toBe(false);
    expect(p.flags.newSnowOnCrust).toBe(false);
  });

  it('a crust that melted out with the snow is gone when new snow falls', () => {
    const p = buildSnowpack(
      timed([
        ...hours(10, { temperatureC: -5, snowWaterMm: 1 }),
        ...hours(6, { temperatureC: 3 }),
        ...hours(6, { temperatureC: -4 }), // crust forms
        ...hours(72, { temperatureC: 8 }), // and melts out with everything else
        ...hours(20, { temperatureC: -6, snowWaterMm: 1 }),
      ]),
    );
    expect(p.flags.crust).toBe(false);
    expect(p.flags.newSnowOnCrust).toBe(false);
  });

  it('a cold dump settles gradually and still makes a base four days later', () => {
    const p = buildSnowpack(timed([...hours(20, { temperatureC: -12, snowWaterMm: 1 }), ...hours(96, { temperatureC: -12 })]));
    expect(p.depthCm).toBeGreaterThan(6); // clear of the 5 cm "none" line, without pinning the settling rate
    expect(p.surface).toBe('old');
  });

  it('reports new snow as it fell and depth as settled, so depth can be the smaller number', () => {
    const p = buildSnowpack(timed([...hours(24, { temperatureC: -12, snowWaterMm: 0.75 }), ...hours(40, { temperatureC: -12 })]));
    expect(p.newSnow72hCm).toBe(30); // as fallen: 18 mm of water at 60 kg/m³
    expect(p.depthCm).toBeLessThan(p.newSnow72hCm); // settled
    expect(p.depthCm).toBeGreaterThan(10);
  });

  it('settling has no jump at 72 hours', () => {
    const at = (h: number) =>
      buildSnowpack(timed([...hours(10, { temperatureC: -8, snowWaterMm: 2 }), ...hours(h, { temperatureC: -8 })])).depthCm;
    expect(at(61) - at(63)).toBeLessThan(0.5);
  });

  it('rain on the snow is flagged and the surface is wet', () => {
    const p = buildSnowpack(timed([...base(), ...hours(6, { temperatureC: 2, rainMm: 1 })]));
    expect(p.flags.rainOnSnow).toBe(true);
    expect(p.surface).toBe('wet');
  });

  it('a trace of rain under the minimum doesn’t flag the snow; drizzle does (#122)', () => {
    const after = (rainMm: number) => buildSnowpack(timed([...base(), ...hours(3, { temperatureC: -1, rainMm })])).flags.rainOnSnow;
    expect(after(0.05)).toBe(false); // one model's drizzle, blended
    expect(after(0.17)).toBe(true); // Szrenica, 3 Dec 2026, 09:00 UTC
  });

  it('a windy storm packs the new snow', () => {
    const p = buildSnowpack(timed([...base(), ...hours(20, { temperatureC: -7, snowWaterMm: 1, windKmh: 45 })]));
    expect(p.newSnow24hCm).toBe(25); // 20 mm of water at 80 kg/m³
    expect(p.flags.windPacked).toBe(true);
    expect(p.surface).toBe('wind-packed');
  });

  it('warm days melt the snow away', () => {
    const p = buildSnowpack(timed([...hours(10, { temperatureC: -5, snowWaterMm: 1 }), ...hours(72, { temperatureC: 8 })]));
    expect(p.depthCm).toBe(0);
    expect(p.surface).toBe('none');
  });

  it('wet snow near zero is heavy', () => {
    const p = buildSnowpack(timed([...base(), ...hours(10, { temperatureC: -0.5, snowWaterMm: 2 })]));
    expect(p.newSnowQuality).toBe('heavy');
  });

  it('skips hours without a temperature and counts them, instead of guessing', () => {
    const p = buildSnowpack(timed([...base(), ...hours(5, { temperatureC: null, snowWaterMm: 10 })]));
    expect(p.gaps.temperature).toBe(5);
    expect(p.newSnow72hCm).toBe(0);
  });

  it('counts hours without a snowfall value, so a gap is not read as a dry spell', () => {
    const p = buildSnowpack(timed([...base(), ...hours(6, { temperatureC: -5, snowWaterMm: null })]));
    expect(p.gaps).toEqual({ temperature: 0, snowfall: 6, rain: 0, wind: 0, cloud: 0 });
  });

  it('counts an all-null hour (an outage) once, under temperature', () => {
    const outage = { temperatureC: null, snowWaterMm: null, rainMm: null, windKmh: null };
    const p = buildSnowpack(timed([...base(), ...hours(4, outage)]));
    expect(p.gaps).toEqual({ temperature: 4, snowfall: 0, rain: 0, wind: 0, cloud: 0 });
  });

  it('counts rain and wind gaps too, so a missing value is not read as dry or calm', () => {
    const p = buildSnowpack(timed([...base(), ...hours(6, { temperatureC: 2, rainMm: null, windKmh: null })]));
    expect(p.gaps.rain).toBe(6);
    expect(p.gaps.wind).toBe(6);
  });

  it('takes settings, so a rule can be tuned without editing the code', () => {
    const storm = timed([...base(), ...hours(20, { temperatureC: -7, snowWaterMm: 1.25, windKmh: 45 })]);
    expect(buildSnowpack(storm).flags.windPacked).toBe(true);
    expect(buildSnowpack(storm, { windPackingKmh: 60 }).flags.windPacked).toBe(false);
  });

  it('snow older than 72 hours counts as base, not new snow', () => {
    const p = buildSnowpack(timed([...hours(10, { temperatureC: -8, snowWaterMm: 2 }), ...hours(80, { temperatureC: -8 })]));
    expect(p.newSnow72hCm).toBe(0);
    expect(p.depthCm).toBeGreaterThan(0);
    expect(p.depthCm).toBeLessThan(20); // 20 cm of light snow settles to well under 20 cm
    expect(p.surface).toBe('old');
  });
});

describe('buildSnowpack on a slope (#68)', () => {
  // Same weather everywhere: a cold dump, then a clear, frosty day. Only the slope differs.
  const at = (exposure: Slope['exposure']): Slope => ({ lat: 50.25, lon: 16.8, exposure });
  const week = (cloudPct: number) =>
    timed([
      ...base(),
      ...hours(12, { temperatureC: -8, snowWaterMm: 1, cloudPct: 100 }),
      ...hours(36, { temperatureC: -2, cloudPct }),
    ]).map((h) => ({ cloudPct: 100, ...h }));

  it('facing north the powder keeps; facing south the sun turns it to a crust', () => {
    const north = buildSnowpack(week(0), {}, at('N'));
    const south = buildSnowpack(week(0), {}, at('S'));
    expect(north.surface).toBe('powder');
    expect(north.flags.crust).toBe(false);
    expect(south.surface).not.toBe('powder');
    expect(south.flags.crust).toBe(true);
    // The sun also settles it: less depth facing south.
    expect(south.depthCm).toBeLessThan(north.depthCm);
  });

  it('under cloud the side makes no difference, and matches the snowpack without a slope', () => {
    const plain = buildSnowpack(week(100));
    for (const side of ['N', 'S', 'flat'] as const) expect(buildSnowpack(week(100), {}, at(side))).toEqual(plain);
  });

  it('never guesses sun: daylight hours without cloud cover add none and are counted', () => {
    const noCloud = week(0).map((h) => ({ ...h, cloudPct: null }));
    const south = buildSnowpack(noCloud, {}, at('S'));
    expect(south.surface).toBe('powder');
    expect(south.gaps.cloud).toBeGreaterThan(0);
    expect(buildSnowpack(noCloud).gaps.cloud).toBe(0); // no slope, no sun to miss
  });
});

describe('buildSnowpack from a measured depth (#234, ADR 0017)', () => {
  // The week-old base (about 16 cm by our model), dry and cold since.
  const week = timed(base());
  const anchorHour = 100;

  it('starts again from the reading at its hour: old snow that no longer settles', () => {
    const ours = buildSnowpack(week);
    const measured = buildSnowpack(week, {}, undefined, { hour: anchorHour, depthCm: 60 });
    expect(ours.depthCm).toBeLessThan(30);
    expect(measured.depthCm).toBe(60);
    // Old snow: nothing new about it.
    expect(measured.newSnow72hCm).toBe(0);
    expect(measured.surface).toBe('old');
  });

  it('runs forward from it on the weather after: new snow adds, a thaw melts', () => {
    const snowing = timed([...base(), ...hours(10, { temperatureC: -8, snowWaterMm: 1 })]);
    const measured = buildSnowpack(snowing, {}, undefined, { hour: anchorHour, depthCm: 60 });
    expect(measured.newSnow24hCm).toBe(12.5); // 10 mm at 80 kg/m³, after the reading
    expect(measured.depthCm).toBeGreaterThan(60);
    const thawing = timed([...base(), ...hours(10, { temperatureC: 4 })]);
    expect(buildSnowpack(thawing, {}, undefined, { hour: anchorHour, depthCm: 60 }).depthCm).toBeLessThan(60);
  });

  it('keeps the new snow that fell before the reading as new snow (#234: the reading already holds it)', () => {
    // 10 mm at −8 °C in the 10 hours before the reading at hour 144, then two dry hours.
    const hs = timed([...base(), ...hours(10, { temperatureC: -8, snowWaterMm: 1 }), ...hours(2, { temperatureC: -8 })]);
    const ours = buildSnowpack(hs);
    const measured = buildSnowpack(hs, {}, undefined, { hour: 154, depthCm: 50 });
    expect(measured.newSnow24hCm).toBe(ours.newSnow24hCm);
    expect(measured.newSnowQuality).toBe(ours.newSnowQuality);
    expect(measured.surface).toBe('powder');
    // The reading is the whole depth: the old layer is what's under the new snow. Two hours on it has settled a little.
    expect(measured.depthCm).toBeGreaterThan(49);
    expect(measured.depthCm).toBeLessThanOrEqual(50);
    // A reading below the new snow leaves no old layer, never a negative one.
    const below = buildSnowpack(hs, {}, undefined, { hour: 154, depthCm: 0 }).depthCm;
    expect(below).toBeGreaterThan(10); // the 12.5 cm of new snow, a little settled
    expect(below).toBeLessThan(12.5);
  });

  it('keeps the crust the walk had: a reading changes the depth, not what happened to the snow', () => {
    const crusted = timed([...base(), ...hours(12, { temperatureC: 3 }), ...hours(12, { temperatureC: -5 })]);
    const ours = buildSnowpack(crusted);
    expect(ours.flags.crust).toBe(true);
    const measured = buildSnowpack(crusted, {}, undefined, { hour: crusted.length - 2, depthCm: 40 });
    expect(measured.flags.crust).toBe(true);
    expect(measured.surface).toBe('crust');
  });

  it('ignores a reading outside the hours', () => {
    const ours = buildSnowpack(week);
    expect(buildSnowpack(week, {}, undefined, { hour: week.length, depthCm: 60 })).toEqual(ours);
    expect(buildSnowpack(week, {}, undefined, { hour: -1, depthCm: 60 })).toEqual(ours);
  });
});
