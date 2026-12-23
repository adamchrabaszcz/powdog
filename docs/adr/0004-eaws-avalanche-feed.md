# 0004. Avalanche danger from the EAWS feed

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-12-06, read (#185): each collector run fetches today's and tomorrow's file of every feed the catalogue names. A bulletin counts for a day when it's valid at that day's midday: the services' validity differs (Austria 17:00 to 17:00, Slovakia midnight to midnight, the Polish Tatras 18:00 to 20:00, the Czech services about 09:00 to 09:00). A spot takes its region's bulletin (exact micro-region since #31), and of the ratings that reach between its base and its top, the highest: the safe side. A bulletin without a rating ("no rating", "no snow"; the Czech ones on 6 Dec 2026, early season), a missing file and a failed fetch all leave the spot 'unknown': never a guessed level. The run carries each level with its bulletin's validity; checking it when served is #186. Upper Austria (`AT-04`, Dachstein) wasn't in the feed on 6 Dec 2026; the feed also has `PL` with Polish Karkonosze (`PL-01`), for #30
- Changed: 2026-12-06, the Polish Karkonosze (Szrenica, Śnieżka) read their own bulletin, GOPR Karkonosze's, from the feed's `PL` file as `PL-01` (#30): no scraping of GOPR's website, and still never the Czech bulletin across the ridge. The same file's Babia Góra (`PL-02`) and Bieszczady (`PL-03`) cover none of our spots and aren't borrowed for the Beskids
- Changed: 2026-12-09 (#31): each spot reads only the bulletin naming its exact micro-region from the catalogue, no longer every micro-region inside a feed. `AT-05` (Salzburg) is confirmed served. Kitzsteinhorn is `AT-05-10`, Stubai Glacier `AT-07-22` and Hintertux `AT-07-23-02`, placed on the EAWS region map (regions.avalanches.org). Upper Austria's `AT-04` isn't published yet this season (404 through 9 Dec 2026; it was published last winter, the season is expected from 18 Dec)
- Changed: 2026-12-10 (#222): a bulletin that's out but where no band reaching the spot gives a level (GOPR Karkonosze, the Czech services in early winter: "too little snow to rate") still leaves the spot 'unknown', but costs no penalty and says so: read its text. A partly rated one (a rated band and an unrated one reaching the spot) stays "not available" with the penalty, as does a bulletin not loaded; the penalty is split's and dog's
- Changed: 2026-12-23 (#286): the EAWS region map split the Polish Tatras' `PL-12` into `PL-12-01` and `PL-12-02` on 19 Nov 2026, and the `PL-12` bulletins name only those. Kasprowy Wierch and Hala Gąsienicowa had kept `PL-12`, so they read no bulletin and showed 'unknown' until this change; both lie in `PL-12-02`. A region can be split or renamed between seasons: #272's spot-check compares a spot's region with the region map at its point

## Context
Every pick must show the avalanche danger where a bulletin exists. Scraping each national service's website would break often.

## Decision
Read the free EAWS bulletins in CAAML v6 JSON from `static.avalanche.report/eaws_bulletins/<date>/<date>-<REGION>.json`. On 2026-11-27 this returned data for `CZ` (Krkonoše, Jeseníky), `SK` (Slovak ranges), `PL-12` (Polish Tatras), `AT-04` (including `AT-04-01` Dachstein), `AT-06`, `AT-07` and `CH`. Each spot names its region in the catalogue.

## Consequences
- One parser for all regions; danger levels split by elevation come for free.
- Śnieżnik and the Beskids have no bulletin in the feed; those spots say "no bulletin" and never show a guessed level. (Polish Karkonosze did not either on 2026-11-27; it is in the `PL` file since, see the 2026-12-06 change.)
- A missing or late bulletin must never be shown as current (a review point in `AGENTS.md`).
