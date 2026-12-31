import { describe, expect, it } from 'vitest';
import scoringJson from '../../../config/scoring.json' with { type: 'json' };
import { PICKS_DEPTH_MODELS, PICKS_MODELS, PICKS_VARIABLES } from '../picks/index.ts';
import { DEFAULT_SCORING } from './settings.ts';
import { SURFACES } from '../snowpack/index.ts';
import { GROUNDS } from '../spots.ts';

// The settings type catches a missing key at compile time; these catch the other direction,
// a misspelt key that would be silently ignored.

describe('config/scoring.json', () => {
  it('trusts only models the picks fetch for snow on the ground, and ones that have a snow depth (#99, #119)', () => {
    for (const model of scoringJson.confidence.depthTrusted) {
      expect([...PICKS_MODELS, ...PICKS_DEPTH_MODELS]).toContain(model);
      expect(model).not.toBe('dmi_harmonie_arome_europe'); // DMI has no snow depth (#104)
    }
    expect(scoringJson.confidence.depthOthersCapFromCm).toBeGreaterThan(0);
  });

  it('leaves depths out only for fetched models, on real grounds (#119)', () => {
    const ignoreOn: Record<string, string[]> = scoringJson.depth.ignoreOn;
    for (const [model, grounds] of Object.entries(ignoreOn)) {
      expect([...PICKS_MODELS, ...PICKS_DEPTH_MODELS]).toContain(model);
      for (const g of grounds) expect(GROUNDS).toContain(g);
    }
  });

  it('gives each stand-in the role of the model it stands in for, both fetched (#114)', () => {
    const weights: Record<string, Record<string, number>> = scoringJson.modelWeights;
    const lift: Record<string, boolean> = scoringJson.depth.liftFrom;
    for (const [standIn, main] of Object.entries(scoringJson.standIns)) {
      expect(PICKS_MODELS).toContain(standIn);
      expect(PICKS_MODELS).toContain(main);
      for (const models of Object.values(weights)) expect(models[standIn]).toBe(models[main]);
      expect(lift[standIn]).toBe(lift[main]);
      expect(scoringJson.confidence.depthTrusted.includes(standIn)).toBe(scoringJson.confidence.depthTrusted.includes(main));
    }
  });

  it('names only real surfaces in the surface penalties', () => {
    for (const key of Object.keys(scoringJson.splitboard.surfacePenalty)) {
      expect(SURFACES).toContain(key);
    }
  });

  it('weights only models and variables the picks fetch, each above zero', () => {
    // Read as plain records: with the default `{}` the JSON's own type has no keys to iterate.
    const weights: Record<string, Record<string, number>> = scoringJson.modelWeights;
    for (const [variable, models] of Object.entries(weights)) {
      expect(PICKS_VARIABLES).toContain(variable);
      for (const [model, weight] of Object.entries(models)) {
        expect(PICKS_MODELS).toContain(model);
        expect(weight).toBeGreaterThan(0);
      }
    }
  });

  it('has the confidence thresholds in order: low starts above medium', () => {
    const c = scoringJson.confidence;
    expect(c.lowFromSpreadMm).toBeGreaterThan(c.highBelowSpreadMm);
    expect(c.depthLowFromSpreadCm).toBeGreaterThan(c.depthMediumFromSpreadCm);
  });

  it('has the best days after a storm as a real range', () => {
    const { from, until } = scoringJson.dog.bestDaysAfterStorm;
    expect(until).toBeGreaterThan(from);
  });

  it('lifts the depth only with models the picks fetch (#55)', () => {
    for (const model of Object.keys(scoringJson.depth.liftFrom)) expect(PICKS_MODELS).toContain(model);
  });

  it('moves the top’s temperature down to the base at a real lapse rate (#231)', () => {
    expect(DEFAULT_SCORING.base.lapseRateCPer100m).toBe(scoringJson.base.lapseRateCPer100m);
    expect(scoringJson.base.lapseRateCPer100m).toBeGreaterThan(0);
    expect(scoringJson.base.lapseRateCPer100m).toBeLessThan(1); // dry air cools 0.98 °C per 100 m at most
  });

  it('uses a station’s reading for a few days at most, and only near our own depth (#234)', () => {
    expect(DEFAULT_SCORING.stations).toEqual(scoringJson.stations);
    // ČHMÚ's daily readings are 2 days behind: a shorter window would drop all of them.
    expect(scoringJson.stations.maxReadingAgeDays).toBeGreaterThanOrEqual(2);
    expect(scoringJson.stations.maxAnchorGapCm).toBeGreaterThan(0);
  });

  it('uses a resort’s open status for a day or so, carries it a few days, and finds the top lifts near the top (#252)', () => {
    expect(DEFAULT_SCORING.openStatus).toEqual(scoringJson.openStatus);
    expect(scoringJson.openStatus.maxAgeHours).toBeGreaterThan(0);
    expect(scoringJson.openStatus.carryDays).toBeGreaterThanOrEqual(0);
    expect(scoringJson.openStatus.topLiftWithinM).toBeGreaterThan(0);
    expect(scoringJson.lift.untrackedBonus).toBeGreaterThan(0);
    expect(scoringJson.lift.untrackedFromCm).toBeGreaterThan(0);
  });

  it('scores the modelled loops with its own angle and points, each above zero (#340)', () => {
    expect(DEFAULT_SCORING.splitboard.tours).toEqual(scoringJson.splitboard.tours);
    expect(DEFAULT_SCORING.dog.tours).toEqual(scoringJson.dog.tours);
    expect(Object.keys(scoringJson.splitboard.tours).sort()).toEqual(['allSteepPenalty', 'sideBonus', 'steepDeg', 'thinStartPenalty', 'thinTopPenalty']);
    expect(Object.keys(scoringJson.dog.tours).sort()).toEqual(['banPenalty', 'gentleBonus', 'steepDeg', 'thinStartPenalty', 'thinTopPenalty']);
    for (const value of [...Object.values(scoringJson.splitboard.tours), ...Object.values(scoringJson.dog.tours)]) expect(value).toBeGreaterThan(0);
  });

  it('has a minimum depth for every kind of ground, and only those (#41)', () => {
    expect(Object.keys(scoringJson.ground.minDepthCm).sort()).toEqual([...GROUNDS].sort());
  });
});
