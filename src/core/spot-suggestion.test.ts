import { describe, expect, it } from 'vitest';
import { DEFAULT_SUGGEST_LIMITS, parseSuggestion, spotName, suggestionLimit, utcDayStart } from './spot-suggestion.ts';

// Suggesting a spot (#274, ADR 0023): the suggestion checked strictly, and the day's limits, from made-up values.

const ok = { name: 'Hala Długa', country: 'PL', note: 'Touring, open meadows.' };

describe('parseSuggestion', () => {
  it('takes the name, country and note, with no point and no credit', () => {
    expect(parseSuggestion(ok)).toEqual({ ok: { name: 'Hala Długa', country: 'PL', point: null, note: 'Touring, open meadows.', credit: null } });
  });

  it('puts the name on one line and trims the note, keeping its lines', () => {
    const got = parseSuggestion({ ...ok, name: '  Hala\n  Długa ', note: '  one\r\ntwo  ' });
    expect(got).toMatchObject({ ok: { name: 'Hala Długa', note: 'one\ntwo' } });
  });

  it('takes a point as lat and lon, or as a map link or "lat, lon" read by pointFrom, never both', () => {
    expect(parseSuggestion({ ...ok, lat: 49.528, lon: 19.317 })).toMatchObject({ ok: { point: { lat: 49.528, lon: 19.317 } } });
    expect(parseSuggestion({ ...ok, point: '49.528, 19.317' })).toMatchObject({ ok: { point: { lat: 49.528, lon: 19.317 } } });
    expect(parseSuggestion({ ...ok, point: 'https://www.openstreetmap.org/?mlat=49.5&mlon=19.3#map=14/49.5/19.3' })).toMatchObject({ ok: { point: { lat: 49.5, lon: 19.3 } } });
    expect(parseSuggestion({ ...ok, point: '49.5, 19.3', lat: 49.5, lon: 19.3 })).toEqual({ error: 'point: send a map link or lat and lon, not both' });
    expect(parseSuggestion({ ...ok, point: '49.5, 19.3', lat: 49.5 })).toEqual({ error: 'point: send a map link or lat and lon, not both' });
  });

  it('takes a credit name of letters in any script, digits, spaces and -_., trimmed', () => {
    expect(parseSuggestion({ ...ok, credit: { name: '  Zoë Łąka-2_b. ' } })).toMatchObject({ ok: { credit: 'Zoë Łąka-2_b.' } });
    expect(parseSuggestion({ ...ok, credit: { name: 'Ярослав' } })).toMatchObject({ ok: { credit: 'Ярослав' } });
    expect(parseSuggestion({ ...ok, credit: { name: 'a'.repeat(30) } })).toMatchObject({ ok: { credit: 'a'.repeat(30) } });
  });

  it('takes the longest values allowed, counting characters, not UTF-16 units', () => {
    expect(parseSuggestion({ ...ok, name: 'ł'.repeat(80), note: '😀'.repeat(500) })).toHaveProperty('ok');
  });

  it('refuses every bad field, naming the field, never echoing the value', () => {
    const cases: [unknown, string][] = [
      [null, 'send {"name"'],
      ['text', 'send {"name"'],
      [[ok], 'send {"name"'],
      [{ ...ok, email: 'rider@example.com' }, 'unknown field'],
      [{ ...ok, name: '' }, 'name:'],
      [{ ...ok, name: '   ' }, 'name:'],
      [{ ...ok, name: 'x'.repeat(81) }, 'name:'],
      [{ ...ok, name: 7 }, 'name:'],
      [{ ...ok, country: 'GB' }, 'country:'],
      [{ ...ok, country: 'pl' }, 'country:'],
      [{ ...ok, lat: 49.5 }, 'lat, lon:'],
      [{ ...ok, lon: 19.3 }, 'lat, lon:'],
      [{ ...ok, lat: '49.5', lon: 19.3 }, 'lat, lon:'],
      [{ ...ok, lat: 34.9, lon: 19.3 }, 'lat, lon:'],
      [{ ...ok, lat: 49.5, lon: 45.1 }, 'lat, lon:'],
      [{ ...ok, lat: Number.NaN, lon: 19.3 }, 'lat, lon:'],
      [{ ...ok, point: 'https://maps.app.goo.gl/abc' }, 'point:'],
      [{ ...ok, point: '' }, 'point:'],
      [{ ...ok, point: 12 }, 'point:'],
      [{ ...ok, point: `49.5, 19.3${' '.repeat(2000)}` }, 'point:'],
      [{ ...ok, note: 'x'.repeat(501) }, 'note:'],
      [{ ...ok, note: undefined }, 'note:'],
      [{ ...ok, credit: 'Ola' }, 'credit:'],
      [{ ...ok, credit: null }, 'credit:'],
      [{ ...ok, credit: { name: '' } }, 'credit:'],
      [{ ...ok, credit: { name: '   ' } }, 'credit:'],
      [{ ...ok, credit: { name: 'a'.repeat(31) } }, 'credit:'],
      [{ ...ok, credit: { name: '@octocat' } }, 'credit:'],
      [{ ...ok, credit: { name: 'Ola <b>' } }, 'credit:'],
      [{ ...ok, credit: { name: 'Ola\nOla' } }, 'credit:'],
      [{ ...ok, credit: { name: 'Ola', email: 'ola@example.com' } }, 'credit:'],
    ];
    for (const [body, field] of cases) {
      const got = parseSuggestion(body);
      expect(got, JSON.stringify(body)).toHaveProperty('error');
      const error = (got as { error: string }).error;
      expect(error.startsWith(field), `${JSON.stringify(body)}: ${error}`).toBe(true);
      expect(error).not.toMatch(/octocat|example\.com|goo\.gl|GB|<b>/);
    }
  });
});

describe('spotName', () => {
  it('is the name on one line, 1 to 80 characters, else null', () => {
    expect(spotName(' Pilsko ')).toBe('Pilsko');
    for (const bad of [null, '', ' ', 'x'.repeat(81), 3]) expect(spotName(bad)).toBeNull();
  });
});

describe('the limits', () => {
  it('count from the start of the UTC day', () => {
    expect(utcDayStart(Date.parse('2026-12-23T23:59:59.999Z'))).toBe('2026-12-23T00:00:00.000Z');
    expect(utcDayStart(Date.parse('2026-12-24T00:00:00.000Z'))).toBe('2026-12-24T00:00:00.000Z');
  });

  it('let 3 a user and 10 for everyone through a day, the user’s own first', () => {
    expect(DEFAULT_SUGGEST_LIMITS).toEqual({ perUserPerDay: 3, perDay: 10 });
    expect(suggestionLimit({ mine: 0, all: 0 })).toBeNull();
    expect(suggestionLimit({ mine: 2, all: 9 })).toBeNull();
    expect(suggestionLimit({ mine: 3, all: 3 })).toBe('user');
    expect(suggestionLimit({ mine: 0, all: 10 })).toBe('day');
    expect(suggestionLimit({ mine: 3, all: 10 })).toBe('user');
  });

  it('take other limits as settings', () => {
    expect(suggestionLimit({ mine: 3, all: 3 }, { perUserPerDay: 5, perDay: 4 })).toBeNull();
    expect(suggestionLimit({ mine: 3, all: 4 }, { perUserPerDay: 5, perDay: 4 })).toBe('day');
  });
});
