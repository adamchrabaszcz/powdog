import { describe, expect, it } from 'vitest';
import { parkZones } from './osm-layers.ts';
import { parkZoneRule } from './osm.ts';
import { DEFAULT_TOURS } from './settings.ts';
import type { OsmElement } from './types.ts';

const rule = (tags: Record<string, string>) => parkZoneRule(tags, DEFAULT_TOURS.zones);

const square: { lat: number; lon: number }[] = [
  { lat: 50, lon: 15 },
  { lat: 50, lon: 15.01 },
  { lat: 50.01, lon: 15.01 },
  { lat: 50.01, lon: 15 },
  { lat: 50, lon: 15 },
];
const area = (id: number, tags: Record<string, string>): OsmElement => ({ type: 'way', id, tags, geometry: square });

describe('park zones (only areas with rules, as the prototype)', () => {
  it('a landscape park (protect_class 5) and a Natura 2000 site aren’t park zones', () => {
    expect(rule({ boundary: 'protected_area', protect_class: '5', name: 'Example Landscape Park' })).toBeNull();
    expect(rule({ boundary: 'protected_area', protect_class: '97', protection_title: 'Natura 2000', name: 'Example Refuge' })).toBeNull();
    expect(rule({ leisure: 'nature_reserve', protect_class: '5' })).toBeNull();
  });

  it('a nature reserve without a class, a national park and Krkonoše’s quiet zone are', () => {
    expect(rule({ leisure: 'nature_reserve', name: 'Example Reserve' })).toBe('nature reserve: marked trails only');
    expect(rule({ boundary: 'national_park', name: 'Example National Park' })).toBe('national park: marked trails only');
    expect(rule({ boundary: 'protected_area', name: 'Klidová zóna Example' })).toBe('KRNAP quiet zone: marked routes only');
    expect(rule({ boundary: 'protected_area', protection_title: 'Klidová zóna národního parku' })).toBe('KRNAP quiet zone: marked routes only');
    expect(rule({ boundary: 'protected_area', protect_class: '1a' })).toBe('strict reserve: marked trails only');
  });

  it('keeps only the zones with rules, each with its rule', () => {
    const zones = parkZones(
      [area(1, { boundary: 'protected_area', protect_class: '5', name: 'Example Landscape Park' }), area(2, { leisure: 'nature_reserve', name: 'Example Reserve' })],
      DEFAULT_TOURS.zones,
    );
    expect(zones.map((z) => [z.osm, z.rule])).toEqual([['way/2', 'nature reserve: marked trails only']]);
  });
});
