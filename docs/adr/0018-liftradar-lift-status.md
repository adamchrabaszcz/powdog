# 0018. What's open: lifts and routes by name, from LiftRadar

- Status: Accepted
- Date: 2026-12-14

## Context
Lift powder and piste picks didn't know what's open (#252). A field report (#107, Czarna Góra, 12 Dec): the best lift powder is a lift running to the top above a route still closed; a resort with only its beginner lift running isn't a lift-powder pick; and Szrenica II was running, so the top was reachable while only one beginner route was open. Piste's size counted the whole resort, open or not.

The research in #107 found one free source: **LiftRadar** (liftradar.eu). Per resort it has each lift and route by name, open or closed, with heights from the map for most, the counts and km open, the resort's own report time, and a marker (`status_from`) when its latest read failed and the values are older. 14 of our 15 lift spots are in it (Krippenstein isn't). Licence CC BY 4.0, no key; its terms ask for at most one read per file per hour, a User-Agent naming the caller with a contact, and the credit "LiftRadar (liftradar.eu)". There's no planned opening date (`season` is null everywhere).

Heights are the map's (`map_top_m`; `top_m` is null). Szrenica's routes have heights; Czarna Góra's don't; Szczyrk Mountain Resort's lifts have none.

## Decision
- **Source:** the collector reads LiftRadar every run (the runner keeps nothing between runs, so no ETag): the index (status, counts, km open), then for each spot with a `liftradar` id in `config/spots.json` its own file (`status_from`, report time) and its details (lifts and routes by name). Each request is tried again on a passing fault, under its own label, as `powdog (+https://github.com/adamchrabaszcz/powdog)`. Core (`src/core/lift-status.ts`) reads the files into a lean status per spot; no I/O there.
- **Failures:** the index failing, a resort missing from it, or a file of a resort failing is a problem line, and those spots have no status. A resort with no report has none. Without a status a spot scores exactly as before.
- **Time:** a status is from `status_from` if set, else the resort's report time, else when LiftRadar fetched it. More than `openStatus.maxAgeHours` (24) old at the run, it's left out, never shown as current. It applies on its own local date (Europe/Warsaw), and on the next `openStatus.carryDays` (2) dates marked "status of Mon 14 Dec"; later, or before it, nothing. The early run (04:07 UTC) is before the resorts report (~08:20, 09:40, 13:40 local), so it uses yesterday's status, carried.
- **Top lifts:** those the spot names (`topLifts`, LiftRadar's names exactly), else those whose top is within `openStatus.topLiftWithinM` (150 m) of the highest lift's: at 100 m Pec pod Sněžkou had only Hnědý vrch (1210 m), so with it closed and Zahrádky Express (1089 m) running Pec was wrongly out. No heights and no names: no top lift is known. Skrzyczne names them, as Szczyrk Mountain Resort's lifts have no heights: COS Jaworzyna - Skrzyczne, COS DOLINY - Skrzyczne and Hala Skrzyczeńska - Małe Skrzyczne. On 14 Dec Špindlerův Mlýn and Ramzová had no top lift known.
- **Lift powder:** with top lifts known, none running (a closed resort too) puts the day out, "no lift to the top running", not as a fact, so it can show as a near miss. Without top lifts known, only a closed resort or one with no lift running is out, "no lifts running"; no gate otherwise, and no bonus. A top lift running above a closed route in the high terrain (its top within 150 m of the highest lift's; for a route without a height, one that isn't easy) is untracked: +`lift.untrackedBonus` (10), only on a day with `lift.untrackedFromCm` (5) or more new snow in 72 h. The share of routes open doesn't count.
- **Piste:** a closed resort, or one with no lift running, is out (not a fact). Its size is the km open (√(km ÷ `sizeFullKm`)), else the share of routes open × the resort's km, else the resort's km as before. "Check which pistes and lifts are open" stays only without a status.
- **Splitboard and dog:** unchanged.
- **Shown:** piste's lift chip (lifts open of all, km open; grey when carried), lift powder's untracked mark, and every opened card's list of lifts and routes by name with "LiftRadar 08:12" linked to liftradar.eu, then "data:" and each source LiftRadar's licence asks to credit (its `attribution_required` true or not given, in `source_details`: the resort's site, Intermaps, OpenStreetMap), linked; only web links are kept. The README's "Data sources" and the phone page's More credit every source, OpenStreetMap's contributors (ODbL) too, as the lift heights come from OpenSkiData.

## Consequences
- **Budget:** 1 + 2 per mapped resort = 29 small requests a run, 116 a day at 4 runs; each file is read 4 times a day, inside the one-per-hour limit. LiftRadar costs nothing (ADR 0008). The run grows by the 14 lean statuses (a few kB); no new KV writes or D1 queries.
- Picks change: lift powder needs a lift to the top, piste's size is what's open. A day 3 out has no status and scores as before.
- A lift renamed at LiftRadar silently stops matching a `topLifts` name (Skrzyczne's); with none matching, no top lift is known there. A resort LiftRadar drops is a problem line in every run until the catalogue follows.
- A status a day old is shown with its day, never as today's. A resort that opens shows on the next read.
- A "resort opened" alert, and the opening date if `season` gets filled, are for later issues.
