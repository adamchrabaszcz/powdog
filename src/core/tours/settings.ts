// What the tours model can be tuned by (#337, ADR 0024, ADR 0011). The values live in config/tours.json; the type
// below is checked against that file at compile time, and its schema in the tests, so the three can't drift apart.

import toursJson from '../../../config/tours.json' with { type: 'json' };
import type { ZoneClasses } from './osm.ts';

/** How a run may end: a mapped line or village this close and no higher, and from there out to a road. */
export interface WayOutSettings {
  /** A trail, road or village within this many cells of where the run stops. */
  radiusCells: number;
  /** …at most this much higher than the run's end, m. */
  maxClimbM: number;
  /** …and from it out to a road, village or piste with at most this much climbing or flat walking, m; null: no limit. */
  maxEffortOutM: number | null;
}

export interface ToursSettings {
  /** The model's version, in every file's header: a change that moves the lines gets a new one. */
  method: string;
  /** A spot's area reaches this far out from its point, each way, km. */
  areaKm: number;
  /** The runs' random seed: the same data and settings draw the same lines. */
  seed: number;
  /** Snow depth for the dwarf pine, cm: buried once deeper than `friction.scrubHeightCm`. */
  snowCm: number;
  /** Where runs start, and how many from each. */
  starts: {
    perPeak: number;
    perLiftTop: number;
    perHut: number;
    perShelter: number;
    /** A named start's runs set off up to this many cells from it, each way. */
    jitterCells: number;
    /** Every this-many-th cell, each way, at or above `gridMinElevM`, starts `perGridCell` runs. */
    gridStride: number;
    perGridCell: number;
    gridMinElevM: number;
    /** A ridge cell is at least `ridgeMinRiseM` higher than the cells this many cells away on both sides. */
    ridgeRadiusCells: number;
    ridgeMinRiseM: number;
    ridgeMinElevM: number;
    ridgeStride: number;
    perRidgeCell: number;
    /** Marked trails in this top share of the area's heights start runs either side of them. */
    trailTopShare: number;
    trailStride: number;
    perTrailCell: number;
  };
  /** How much a run likes a cell by what's on it: 1 is open snow. */
  cover: {
    forest: number;
    forestOnTrail: number;
    scrubOnTrail: number;
    /** Dwarf pine off a trail: 1 − this × the share of it above the snow. */
    scrubBareCut: number;
    town: number;
    trail: number;
    piste: number;
    skitour: number;
    /** An open cell hemmed in by forest (an old piste, a cut line, a glade). */
    corridor: number;
    /** …of the 25 cells around it, at least this many forest. */
    corridorMinForestCells: number;
    /** A run in a corridor leans this much more to the next corridor cell. */
    laneStay: number;
  };
  /** Friction as a slope: a run keeps its speed on anything steeper. */
  friction: {
    snow: number;
    forest: number;
    /** Dwarf pine sticking out of the snow. */
    scrubBare: number;
    /** Dwarf pine's height, cm. */
    scrubHeightCm: number;
  };
  runs: {
    /** Rounds of runs: the earlier ones leave marks, the last one is the result. */
    rounds: number;
    maxSteps: number;
    /** Speed squared, m²/s²: a push-off; and the most a rider lets it get to. */
    startSpeed2: number;
    maxSpeed2: number;
    /**
     * Never into a cell steeper than this, degrees. 45, not 50 (#346): on alpine spots descents ran hundreds of metres
     * through terrain over 45° (Kitzsteinhorn 6 of 18 loops, one 844 m); the steep layer still shows that terrain.
     */
    maxSlopeDeg: number;
    /** A cell steeper than this is taken only this much as often. */
    steepFromDeg: number;
    steepWeight: number;
    /** A next cell's weight grows with its drop to this power. */
    dropPower: number;
    /** Weights for going on straight, and turning 45°, 90°, 135° and 180°. */
    turnWeights: number[];
    /** A run stops in a village flatter than this, degrees. */
    townStopMaxSlopeDeg: number;
    /** A run is kept when it drops at least this much before its way out, m… */
    keepMinDropM: number;
    /** …over at least this many cells. */
    keepMinCells: number;
    /**
     * How strongly runs lean to earlier runs' marks, how much the marks fade between rounds, and how much more a run
     * through corridors marks. `markWeight` 2, not 4 (#425): a stronger lean let an early random run's line win, so
     * the loops changed with the seed (seven spots, three seeds: 69% of split loops in every seed at 2, 56% at 4).
     */
    markWeight: number;
    markFade: number;
    openBonus: number;
  };
  wayOut: {
    split: WayOutSettings;
    lift: WayOutSettings;
    /** A mapped line drops at least this much per metre to ride it out; flatter is walking. */
    rideMinDrop: number;
    /** Walking on the flat counts this many metres climbed per metre. */
    flatWalkFactor: number;
  };
  /** The massif's ways down: cells this many runs took, chained, split where the count jumps. */
  down: {
    lineMinCount: number;
    lineMinCells: number;
    splitAbove: number;
    splitBelow: number;
  };
  /** The way up's cost per step. */
  up: {
    maxSlopeDeg: number;
    /** Steeper than this rise per metre needs switchbacks: longer. */
    switchbackGrade: number;
    /** Each metre climbed costs this many metres. */
    climbWeight: number;
    /** Steeper than this is avalanche terrain: the cost grows by one for every `avoidPerDeg` over it. */
    avoidFromDeg: number;
    avoidPerDeg: number;
    skitour: number;
    trail: number;
    piste: number;
    scrub: number;
    forest: number;
  };
  loops: {
    /** Car parks above this are passes and huts' service roads, not where you leave the car, m. */
    maxParkElevM: number;
    /** Split: from the run's end back to the car, at most this much climbing or flat walking, m. */
    maxRideOutM: number;
    /** A base joins the mapped lines within this many cells of it. */
    parkReachCells: number;
    /** Split: a loop starts at least this share of the way up from the car to its base's highest start. */
    minTopShare: number;
    /** A cell joins a loop's lines from this many of its runs; a loop needs three times as many. */
    lineMinRuns: number;
    /** A loop's descent drops at least this much, or it isn't kept: its runs share no way down worth drawing, m. */
    minDescentDropM: number;
    /** Lift: back to a bottom station with at most this much climbing or flat walking, m… */
    liftMaxRideOutM: number;
    /** …from a top station up to the descent's start at most this much, m… */
    liftMaxHikeM: number;
    /** …and a start this far below the top station still counts, m. */
    liftStartBelowTopM: number;
    /** A lift whose top is this close to another's bottom rides on into it, and two bottoms this close share a station: one lift system, m (#447). */
    liftLinkM: number;
    /** Lifts with a top or bottom station this close to the same piste network are one lift system (one ski area), m (#447)… */
    stationPisteM: number;
    /** …pistes this close to each other being one network, m. */
    pisteJoinM: number;
    /** A base's runs (#382), and those cut back to a way home (#373), are grouped by the blocks of this many cells each way their path crosses… */
    groupBlockCells: number;
    /** …a run joining a group when this share of the smaller of the two runs' blocks is shared. */
    groupShare: number;
    /** A base's group after its biggest is its own loop from this share of the base's runs… */
    groupMinShare: number;
    /** …lift mode's share instead (#447): its base is a whole ski area, so a share of its runs would drop most ways down… */
    liftGroupMinShare: number;
    /** …and this many runs; an extra loop (#373) needs at least this many anyway. */
    groupMinRuns: number;
    /** A loop with at least this share of its descent's points near a busier loop's of its base and mode, or an extra loop near a first loop's, is a near-copy: dropped… */
    copyMaxSharedShare: number;
    /** …near: within this many metres of one of its points. */
    copySharedM: number;
  };
  /** Car parks this close become one base, m. */
  bases: { mergeM: number };
  /** The loop's descent along one of its runs (#393): starting within `nearM` of the top of its lines' highest `bandM` band, smoothed over `smoothPoints`. */
  mainLine: { bandM: number; nearM: number; smoothPoints: number };
  /** Lines: points every `densifyM` for heights and grade, grade over ± `gradePoints`, then simplified to `simplifyM`. */
  lines: { densifyM: number; gradePoints: number; simplifyM: number };
  /** A way up runs beside the ride-out where it stays within `withinM` of it for at least `minM`. */
  beside: { withinM: number; minM: number };
  /** Steep slopes over each class, closed by `closingCells`, smoothed by `smoothPasses` Chaikin passes. */
  steep: { classesDeg: number[]; closingCells: number; smoothPasses: number };
  facts: {
    /** A side is one of the loop's aspects from this share of its descent. */
    aspectMinShare: number;
    /**
     * A loop's steepest is the terrain's slope held over this much of its descent, m (#346): at one point it took
     * single cliff cells beside the line (up to 67° on alpine spots, where the descent's own grade was at most 41°).
     */
    steepStretchM: number;
    /**
     * The loop's top takes the name of the highest peak, hut or lift top this close to its descent's first `topSpanM`
     * metres, m. Along a stretch, not at the first point, 1000 m, not 500, and the highest, not the nearest (#426): the
     * first point moves tens of metres between rebuilds, and a quarter of the loops that kept their line changed their
     * top's name (#432).
     */
    topSpanM: number;
    topNameWithinM: number;
    /** The loop's bottom takes the name of a settlement or hut this close to its base, else its car park's, m (#426). */
    bottomNameWithinM: number;
    /** A loop's name says the named stream this close to its descent's middle, m (#426): it belongs to the line, so it stays between rebuilds. */
    viaWithinM: number;
    /** Twin loops are told apart by the marked trail with a third of their ride-out's points this close to it, m (#426): numbers alone moved between rebuilds. */
    trailWithinM: number;
  };
  /** Which protected areas are park zones, by their `protect_class` (Krkonoše's quiet zone and national parks always are). */
  zones: ZoneClasses;
  /** The spot's own ski area (#350): what of the model's box the file keeps, m. */
  area: {
    /** The start is a lift top (lift spots) or the peak at the spot's height this close to the spot's point. */
    startWithinM: number;
    /** The spot's point is its top when its height is this close to `topElevationM`; otherwise it's a village spot. */
    topMatchM: number;
    /** A peak this close to `topElevationM` is the spot's top. */
    peakMatchM: number;
    /** Lifts with a top this close to the start seed the area; split loops with a top this close are summit tours. */
    seedLiftM: number;
    /** A lift rising less than this (a tow) neither seeds nor joins the area. */
    liftMinRiseM: number;
    /** A joined lift adds the faces draining into this disk around its bottom station… */
    outletM: number;
    /** …only those this close to its own line (a valley lift doesn't take the whole valley). */
    capM: number;
    /** A lift loop belongs when its base is this close to a joined lift's bottom. */
    liftBaseM: number;
    /** A split loop from a car park this close to the lift area belongs whole. */
    splitNearM: number;
    /** A kept loop adds a strip this wide each side of its lines. */
    corridorM: number;
    /** Village spots: split loops from car parks this close to the spot's point belong, whatever top they climb. */
    villageM: number;
    /** No summit tours and no lift at the start: split loops whose descent passes this close to the spot's point. */
    hereM: number;
    /** The area grows this much, and as much around the pistes and lifts touching it. */
    marginM: number;
    /** Peaks and huts this close to the area are kept. */
    keepPlacesM: number;
  };
  /** The ways down's heat: none along the pistes or on the flat. */
  heat: {
    /** No heat this close to a mapped piste, m. */
    pisteM: number;
    /** No heat on ground flatter than this, degrees. */
    flatDeg: number;
  };
}

const { $schema: _schema, ...settings } = toursJson;

export const DEFAULT_TOURS: ToursSettings = settings;

/** A short, stable fingerprint of the settings, for the file's header: two files built alike have the same. */
export function settingsHash(s: ToursSettings): string {
  // FNV-1a, 32 bits, over the settings in their own key order: no crypto in the core.
  const text = JSON.stringify(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
