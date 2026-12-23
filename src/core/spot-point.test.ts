import { describe, expect, it } from 'vitest';
import schema from '../../config/spots.schema.json' with { type: 'json' };
import { POINT_RANGE, coordinatesSection, pointFrom } from './spot-point.ts';

const P = { lat: 49.528, lon: 19.317 };

describe('pointFrom (#272)', () => {
  it('reads plain lat, lon with a comma, a semicolon or a space', () => {
    for (const text of ['49.528, 19.317', '49.528,19.317', '49.528 19.317', '49.528;19.317', '  49.528 ,  19.317 ']) expect(pointFrom(text), text).toEqual(P);
    expect(pointFrom('49, 19')).toEqual({ lat: 49, lon: 19 });
  });

  it('reads Google Maps links: the place over a query over the view', () => {
    expect(pointFrom('https://www.google.com/maps/@49.528,19.317,15z')).toEqual(P);
    expect(pointFrom('https://www.google.com/maps?q=49.528,19.317')).toEqual(P);
    expect(pointFrom('https://www.google.com/maps/search/?api=1&query=49.528%2C19.317')).toEqual(P);
    // A place link's view (@) is where the map was, its !3d!4d the place itself.
    expect(pointFrom('https://www.google.com/maps/place/Example/@49.5,19.2,13z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d49.528!4d19.317')).toEqual(P);
  });

  it('reads OpenStreetMap links: the marker over the view', () => {
    expect(pointFrom('https://www.openstreetmap.org/#map=14/49.528/19.317')).toEqual(P);
    expect(pointFrom('https://www.openstreetmap.org/?mlat=49.528&mlon=19.317#map=12/49.4/19.1')).toEqual(P);
  });

  it('reads Mapy.cz and mapy.com links, longitude first', () => {
    expect(pointFrom('https://mapy.cz/turisticka?x=19.317&y=49.528&z=15')).toEqual(P);
    expect(pointFrom('https://mapy.com/en/turisticka?source=coor&id=19.317%2C49.528&x=19.2&y=49.4&z=12')).toEqual(P);
    // The same order elsewhere is not Mapy's: x and y mean nothing on another site.
    expect(pointFrom('https://example.com/map?x=19.317&y=49.528')).toBeNull();
  });

  it('gives no point outside the catalogue’s ranges, with lat and lon swapped too', () => {
    expect(pointFrom('19.317, 49.528')).toBeNull();
    expect(pointFrom('https://mapy.cz/turisticka?x=49.528&y=19.317')).toBeNull();
    expect(pointFrom('-33.9, 18.4')).toBeNull();
  });

  it('gives no point for anything else: short links, words, decimal commas, nothing', () => {
    for (const text of ['https://maps.app.goo.gl/AbCdEf123', 'near the hut', '49,528, 19,317', 'Pilsko 49.528, 19.317', '', '   ']) {
      expect(pointFrom(text), text).toBeNull();
    }
  });

  it('keeps to the schema’s lat/lon ranges', () => {
    const { lat, lon } = schema.$defs.spot.properties;
    expect(POINT_RANGE).toEqual({ lat: { min: lat.minimum, max: lat.maximum }, lon: { min: lon.minimum, max: lon.maximum } });
  });
});

describe('coordinatesSection', () => {
  const body = (coordinates: string) =>
    `### Spot name\n\nExample Peak\n\n### Country\n\nPL\n\n### Coordinates\n\n${coordinates}\n\n### What and why\n\nTouring.\n\n### Done when\n\n- [ ] Checked by the bot`;

  it('takes the text under the heading, up to the next one', () => {
    expect(coordinatesSection(body('49.528, 19.317'))).toBe('49.528, 19.317');
    expect(coordinatesSection(body('49.528, 19.317').replace(/\n/g, '\r\n'))).toBe('49.528, 19.317');
  });

  it('is empty for GitHub’s "_No response_" and without the section', () => {
    expect(coordinatesSection(body('_No response_'))).toBe('');
    expect(coordinatesSection('### What and why\n\nTouring.')).toBe('');
  });

  it('reads to the end when it is the last section', () => {
    expect(coordinatesSection('### Coordinates\n\nhttps://www.openstreetmap.org/#map=14/49.528/19.317\n')).toBe('https://www.openstreetmap.org/#map=14/49.528/19.317');
  });
});
