import { describe, expect, it } from 'vitest';
import { DEFAULT_SPOT_SEARCH, geocodingUrl, nearSpots, osmLink, shapeSearch } from './spot-search.ts';

// The place search behind "Suggest a spot" (#274, ADR 0023): Open-Meteo's answer shaped for the page, from a
// made-up answer and two catalogue spots.

const spots = [
  { id: 'pilsko', name: 'Pilsko', lat: 49.5288, lon: 19.3173 },
  { id: 'far', name: 'Far Away', lat: 50.5, lon: 16.0 },
  { id: 'near', name: 'Near Hill', lat: 49.56, lon: 19.32 },
];

const answer = {
  results: [
    { name: 'Pilsko', latitude: 49.5287, longitude: 19.3172, elevation: 1556.6, admin1: 'Silesia', country_code: 'PL' },
    { name: 'Pilsko', latitude: 49.53, longitude: 19.31, elevation: 1500, admin1: 'Žilina', country_code: 'SK' },
    { name: 'Hala', latitude: 50.4, longitude: 20.1, country_code: 'PL' },
    { name: '', latitude: 50.4, longitude: 20.1, country_code: 'PL' },
    { name: 'No point', country_code: 'PL' },
    'junk',
  ],
  generationtime_ms: 0.5,
};

describe('the place search', () => {
  it('asks Open-Meteo’s geocoding for the name, ten places, in English, as JSON', () => {
    expect(geocodingUrl('Hala Długa & co')).toBe('https://geocoding-api.open-meteo.com/v1/search?name=Hala%20D%C5%82uga%20%26%20co&count=10&language=en&format=json');
  });

  it('keeps the country’s places with a name and a point, in the search’s order, each with its height, region, map and near spots', () => {
    expect(shapeSearch(answer, 'PL', spots)).toEqual({
      state: 'ok',
      matches: [
        {
          name: 'Pilsko',
          admin: 'Silesia',
          lat: 49.5287,
          lon: 19.3172,
          elevationM: 1557,
          osm: 'https://www.openstreetmap.org/?mlat=49.5287&mlon=19.3172#map=14/49.5287/19.3172',
          near: [
            { id: 'pilsko', name: 'Pilsko', km: 0 },
            { id: 'near', name: 'Near Hill', km: 3.5 },
          ],
        },
        { name: 'Hala', admin: null, lat: 50.4, lon: 20.1, elevationM: null, osm: osmLink(50.4, 20.1), near: [] },
      ],
    });
    expect(shapeSearch(answer, 'SK', spots)).toMatchObject({ state: 'ok', matches: [{ admin: 'Žilina' }] });
  });

  it('says nothing was found as an empty list, and an answer it can’t read as failed, never a crash', () => {
    expect(shapeSearch({ generationtime_ms: 0.1 }, 'PL', spots)).toEqual({ state: 'ok', matches: [] });
    expect(shapeSearch({ results: [] }, 'PL', spots)).toEqual({ state: 'ok', matches: [] });
    for (const bad of [null, undefined, 'text', [], { results: 'x' }, { results: {} }]) expect(shapeSearch(bad, 'PL', spots), JSON.stringify(bad)).toEqual({ state: 'failed' });
  });

  it('lists the catalogue spots within the setting’s km, nearest first', () => {
    expect(DEFAULT_SPOT_SEARCH.nearKm).toBe(10);
    expect(nearSpots({ lat: 49.5287, lon: 19.3172 }, spots, { ...DEFAULT_SPOT_SEARCH, nearKm: 1 }).map((n) => n.id)).toEqual(['pilsko']);
    expect(nearSpots({ lat: 49.57, lon: 19.32 }, spots).map((n) => n.id)).toEqual(['near', 'pilsko']);
  });
});
