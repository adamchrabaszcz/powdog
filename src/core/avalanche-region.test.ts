import { describe, expect, it } from 'vitest';
import { type RegionFeature, type RegionFeed, regionAt, validOn } from './avalanche-region.ts';

// Made-up squares in GeoJSON's [lon, lat] order.
const square = (lon: number, lat: number, size: number): [number, number][] => [
  [lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat],
];
const feature = (id: string, geometry: RegionFeature['geometry'], dates: { start_date?: string | null; end_date?: string | null } = {}): RegionFeature => ({
  properties: { id, ...dates },
  geometry,
});
const polygon = (...rings: [number, number][][]): RegionFeature['geometry'] => ({ type: 'Polygon', coordinates: rings });
const DAY = '2026-12-23';

describe('regionAt (#272)', () => {
  const feeds: RegionFeed[] = [
    { feed: 'XX', features: [feature('XX-01', polygon(square(10, 40, 1)))] },
    { feed: 'YY', features: [feature('YY-01', polygon(square(20, 40, 1)))] },
  ];

  it('finds the region holding the point, in its feed', () => {
    expect(regionAt({ lat: 40.5, lon: 10.5 }, feeds, DAY)).toEqual({ feed: 'XX', region: 'XX-01' });
    expect(regionAt({ lat: 40.5, lon: 20.5 }, feeds, DAY)).toEqual({ feed: 'YY', region: 'YY-01' });
  });

  it('gives null outside every region', () => {
    expect(regionAt({ lat: 45, lon: 15 }, feeds, DAY)).toBeNull();
    expect(regionAt({ lat: 40.5, lon: 11.5 }, feeds, DAY)).toBeNull();
  });

  it('leaves out a polygon’s hole', () => {
    const ring = [{ feed: 'XX', features: [feature('XX-01', polygon(square(10, 40, 2), square(10.5, 40.5, 1)))] }];
    expect(regionAt({ lat: 41, lon: 11 }, ring, DAY)).toBeNull();
    expect(regionAt({ lat: 40.2, lon: 10.2 }, ring, DAY)).toEqual({ feed: 'XX', region: 'XX-01' });
  });

  it('reads every part of a MultiPolygon', () => {
    const multi = [{ feed: 'XX', features: [feature('XX-02', { type: 'MultiPolygon', coordinates: [[square(10, 40, 1)], [square(12, 40, 1)]] })] }];
    expect(regionAt({ lat: 40.5, lon: 12.5 }, multi, DAY)).toEqual({ feed: 'XX', region: 'XX-02' });
    expect(regionAt({ lat: 40.5, lon: 11.5 }, multi, DAY)).toBeNull();
  });

  it('takes only the regions valid on the date: a split region gives way to its parts', () => {
    // As the Tatras' PL-12 did on 19 Nov 2026: the old one ends the day the new one starts.
    const split = [{
      feed: 'XX',
      features: [
        feature('XX-01', polygon(square(10, 40, 1)), { start_date: null, end_date: '2026-11-19' }),
        feature('XX-01-01', polygon(square(10, 40, 1)), { start_date: '2026-11-19', end_date: null }),
      ],
    }];
    expect(regionAt({ lat: 40.5, lon: 10.5 }, split, '2026-11-18')).toEqual({ feed: 'XX', region: 'XX-01' });
    expect(regionAt({ lat: 40.5, lon: 10.5 }, split, '2026-11-19')).toEqual({ feed: 'XX', region: 'XX-01-01' });
  });

  it('skips a feature without a geometry', () => {
    expect(regionAt({ lat: 40.5, lon: 10.5 }, [{ feed: 'XX', features: [feature('XX-01', null)] }], DAY)).toBeNull();
  });
});

describe('validOn', () => {
  it('starts on its start date and ends the day before its end date', () => {
    const f = feature('XX-01', null, { start_date: '2026-11-01', end_date: '2027-05-01' });
    expect(['2026-10-31', '2026-11-01', '2027-04-30', '2027-05-01'].map((d) => validOn(f, d))).toEqual([false, true, true, false]);
    expect(validOn(feature('XX-01', null), DAY)).toBe(true);
  });
});
