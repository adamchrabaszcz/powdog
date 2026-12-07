import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Rules the code keeps across files, checked on the source itself. Here, not in src/core: the core's
// tests run without Node's file APIs (ADR 0010).

const SRC = new URL('../', import.meta.url);
const sources = () => readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();
const using = (pattern: RegExp) => sources().filter((f) => pattern.test(readFileSync(new URL(f, SRC), 'utf8')));

describe('conventions', () => {
  it('turns snow water into cm in one place only (#193): no file but snow-cm.ts uses the density table', () => {
    // Adjust the conversion there, and every number in the app follows: the snowpack, scores, the snowfall
    // summary, the day icons, plan ahead and the short-range runs with their agreement check. Any mention counts,
    // a call or a reference. The table sits in the snowpack's settings; its index re-exports it for its tests.
    expect(using(/\bfreshDensity\b/)).toEqual(['core/snow-cm.ts', 'core/snowpack/index.ts', 'core/snowpack/settings.ts']);
  });

  it('keeps Open-Meteo’s fixed 0.7 cm per mm to turning its own snowfall back into water, never into our depth', () => {
    expect(using(/\bOPEN_METEO_SNOW_CM_PER_MM\b/)).toEqual(['core/picks/days.ts', 'core/units.ts']);
  });
});
