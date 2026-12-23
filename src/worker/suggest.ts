// Suggesting a spot from the app (#274, ADR 0023): the place search and the filed request, behind the router's
// sign-in, Origin and media type checks. Decisions are core's (`spot-suggestion.ts`, `spot-search.ts`,
// `spot-request-issue.ts`); this does the I/O: Open-Meteo, D1 and GitHub. Logged without values: no email, token,
// name or note.

import { issueUrl, repoOf } from '../core/github-app.ts';
import { geocodingUrl, shapeSearch } from '../core/spot-search.ts';
import { requestBody, requestTitle } from '../core/spot-request-issue.ts';
import { DEFAULT_SUGGEST_LIMITS, SUGGESTION_MAX, type SuggestLimits, isCountry, parseSuggestion, spotName, suggestionLimit, utcDayStart } from '../core/spot-suggestion.ts';
import type { Spot } from '../core/spots.ts';
import { type AppConfig, GitHubError, addRequestLabel, fileIssue, installationToken } from './github-app.ts';
import { dropSuggestion, fileSuggestion, reserveSuggestion, suggestionsSince } from './spot-suggestions.ts';

export interface SuggestEnv {
  /** The repository the requests are filed in, `owner/name`: the collector's (#87), a var in wrangler.jsonc. */
  COLLECT_REPO?: string;
  /** The GitHub App `powdog-suggest`'s id (#274), a Worker secret. */
  SUGGEST_APP_ID?: string;
  /** That App's private key as PKCS#8 PEM ("BEGIN PRIVATE KEY"), a Worker secret. */
  SUGGEST_APP_PRIVATE_KEY?: string;
}

/** Suggesting is open once the App's id, its key and the repository are set; until then the page says so and the routes answer 503. */
export function suggestConfig(env: SuggestEnv): AppConfig | null {
  const repo = repoOf(env.COLLECT_REPO);
  return env.SUGGEST_APP_ID && env.SUGGEST_APP_PRIVATE_KEY && repo ? { appId: env.SUGGEST_APP_ID.trim(), privateKey: env.SUGGEST_APP_PRIVATE_KEY, repo } : null;
}

export const NOT_OPEN = { status: 503, body: { error: 'suggesting a spot isn’t open yet' } };

type Answer = { status: number; body: unknown };

/** `?name=&country=` searched in Open-Meteo's geocoding, one call: the places in that country, or 502 when it fails. */
export async function searchSpots(fetchFn: typeof fetch, url: URL, spots: readonly Spot[]): Promise<Answer> {
  const name = spotName(url.searchParams.get('name'));
  if (!name) return { status: 400, body: { error: `name: 1 to ${SUGGESTION_MAX.name} characters` } };
  const country = url.searchParams.get('country');
  if (!isCountry(country)) return { status: 400, body: { error: 'country: one of the catalogue’s countries' } };
  let json: unknown = null;
  try {
    const res = await fetchFn(geocodingUrl(name), { headers: { accept: 'application/json' } });
    if (res.ok) json = await res.json();
    else console.warn(`spot search: Open-Meteo HTTP ${res.status}`);
  } catch {
    console.warn('spot search: Open-Meteo failed');
  }
  const found = shapeSearch(json, country, spots);
  if (found.state === 'failed') return { status: 502, body: { error: 'the place search failed: try again' } };
  return { status: 200, body: { matches: found.matches } };
}

/** Which limit was reached, in plain words. */
const limitReached = (limit: 'user' | 'day', limits: SuggestLimits) =>
  limit === 'user' ? `you’ve suggested ${limits.perUserPerDay} spots today: try again tomorrow` : 'today’s suggestions are all in: try again tomorrow';

/**
 * A suggestion filed as a "Spot request" issue: checked strictly (400), a row reserved under the day's limits in
 * one statement (429, naming which), then the App's token and the issue. The row gets its issue after GitHub's 201;
 * GitHub failing deletes it and is a 502. Answers `{issue, url}`.
 */
export async function suggestSpot(
  deps: { fetch: typeof fetch; now: number },
  db: D1Database,
  userId: string,
  cfg: AppConfig,
  body: unknown,
  limits: SuggestLimits = DEFAULT_SUGGEST_LIMITS,
): Promise<Answer> {
  const parsed = parseSuggestion(body);
  if ('error' in parsed) return { status: 400, body: { error: parsed.error } };
  const suggestion = parsed.ok;
  // The slot first, so requests at once can't all read the same counts and pass the limits together.
  const since = utcDayStart(deps.now);
  const reserved = await reserveSuggestion(db, userId, suggestion.name, deps.now, since, limits);
  if (!reserved) {
    // Which limit, for the answer: the user's own first. Should a reservation have gone meanwhile, the day's.
    const limit = suggestionLimit(await suggestionsSince(db, userId, since), limits) ?? 'day';
    return { status: 429, body: { error: limitReached(limit, limits), limit } };
  }
  let token: string;
  let filed: { number: number; labelled: boolean };
  try {
    token = await installationToken(deps.fetch, cfg, deps.now);
    filed = await fileIssue(deps.fetch, token, cfg.repo, requestTitle(suggestion), requestBody(suggestion));
  } catch (e) {
    // Its messages name the step and the status only (github-app.ts). Not filed: the slot is given back; should
    // that fail too, the pending row counts until the day ends, the safe side.
    console.warn(`spot suggestion: ${e instanceof Error ? e.message : 'GitHub failed'}`);
    await dropSuggestion(db, reserved).catch(() => console.warn("spot suggestion: the reserved row couldn't be deleted"));
    return { status: 502, body: { error: 'GitHub didn’t take it: nothing was sent, try again later' } };
  }
  const issue = filed.number;
  // GitHub drops a label it won't let the creator set: added after, else the bot never starts. The issue is there
  // either way, so a failure here is only logged; the owner adding the label by hand starts the check.
  if (!filed.labelled) {
    await addRequestLabel(deps.fetch, token, cfg.repo, issue).catch((e: unknown) =>
      console.warn(`spot suggestion: the label couldn't be added, HTTP ${e instanceof GitHubError && e.status !== null ? e.status : 'none'}`),
    );
  }
  // Filed: the issue is on GitHub whatever happens here. A row left pending still counts, it just isn't listed.
  await fileSuggestion(db, reserved, issue).catch(() => console.warn("spot suggestion: the issue's number couldn't be stored"));
  return { status: 200, body: { issue, url: issueUrl(cfg.repo, issue) } };
}
