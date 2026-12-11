# 0014. We split rain and snow at the spot's height

- Status: Accepted
- Date: 2026-12-03
- Changed: 2026-12-11, calibrated on measurements (#235, #243): **snow below +1 °C** (`snowBelowC`, was 0) **and a 400 m freezing-level margin** (`freezingLevelMarginM`, was 0). Replayed over winter 2025/26 against 15 stations that log each day's type (IMGW snow or rain; ČHMÚ new snow or not), the old rule called 40% of our water rain on the stations' snow days, in the Czech mountains and the Tatras alike: cold valleys under a slightly warmer layer put the models' freezing level just above the height. Per margin, rain on snow days / on rain days, Czech: 0 m 40% / 95%, 300 m 27% / 84%, **400 m 19% / 82%**, 500 m 19% / 82%, none 15% / 79%; the temperature threshold (+0.5 to +1.5 °C) barely matters. 400 m balances the two errors and keeps warm air aloft as rain (the freezing level stays in the rule: a rain crust read as powder is the worse mistake). Depth bias toward the stations: Czech bottoms −5.5 → about −3.5 cm, Alps −21.5 → about −15 cm; the depth scores use and new snow barely move. The bottom's "snow down to" is now the higher of the split's two lines (the freezing level less the margin, and where the air warms past `snowBelowC`), so it never says snow where the bottom's split says rain
- Changed: 2026-12-07, one conversion for the snow our split leaves (#193): snow water becomes cm only in `src/core/snow-cm.ts`, at our fresh density by temperature, and every user goes through it: the snowpack (so scores), the snowfall summary (Snow's days 1–3 bars, the snowfall heads-up, the menu bar's ❄ lines), the day icons, plan ahead and the short-range runs (#102, with their agreement check). Blended models are converted each at its own temperature, then their cm blended with the snow water's weights, so the blend stays between the models' own figures (blending water and temperature first could exceed them all, #195 review). The summary used Open-Meteo's flat 0.7 cm per mm, a wet-snow ratio that undercounted cold mountain snow by up to 2.4×: on 7 Dec's forecast the Alpine storm of 9 Dec went from 10–12 to 20–26 cm and now passes the heads-up's 15 cm in 48 h, which stays. Scores moved by up to 5 points, mostly snow quality (light to medium where a wet model is in the blend); no top pick changed. A test in `src/cli/conventions.test.ts` keeps the density table, and Open-Meteo's 0.7 outside turning its own snowfall back into water, out of every other file. Wind packing isn't seen, so windy summit days may read a little high; the forecast check (#101) can tune the table, in that one place

## Context
Open-Meteo gives each model's precipitation in parts: `rain` (large-scale), `showers` (convective) and `snowfall_water_equivalent`, which add up to `precipitation`. It moves the temperature to the height we ask for, the summit, at 0.65 °C per 100 m, but keeps the model's own split, made for its grid cell, which is lower and warmer. So the summit gets the cell's rain at a summit temperature: 1,631 hours of rain below −4 °C at our spots in the 30 days to 3 Dec 2026. Any rain on snow set the rain-on-snow flag, which rules out powder: no surface read powder in 759 spot-days, though 127 had 10 cm or more new in 72 h (#122).

Not all rain below zero at the summit is a mistake. On 3 Dec 2026 rain froze on contact in Wrocław and at Szrenica the freezing level was at 2,200–2,800 m, well above the 1,362 m summit: warm air aloft, real rain on the snow, an ice crust. The models called it drizzle (weather code 51), never freezing drizzle or freezing rain, so the weather code can't tell. The freezing level can: of the summit's rain below 0 °C, about a third fell under a freezing level above the summit, two thirds under one below it.

Options considered:
- **Keep the models' split, add a minimum per hour:** 93 powder days; the cold rain still counts as rain, and our depths stay 4.9 cm short of the trusted ones.
- **Every model's below-zero rain is snow:** shows powder on ice after a day like 3 Dec.
- **Our split by the freezing level, for every model:** 173 powder days, but the depths overshoot (117 spot-days more than 10 cm over the deepest trusted depth): DMI's precipitation runs about 1.7 times ECMWF's and GFS's, and its cold rain as snow adds too much.
- **Our split, but DMI's cold rain only stops counting as rain:** 150 powder days with a 0.1 mm/h minimum, depths closest to the trusted ones (mean miss 7.2 → 6.3 cm, bias −4.9 → −0.7 cm).

## Decision
Per model and hour, at the summit (`withOurSplit` in core `picks/days.ts`, `split` in `config/scoring.json`):
- The total is the model's `precipitation`; without it, its rain + snow water.
- **Freezing level at or below the summit (plus `freezingLevelMarginM`, 400 m since #243) and the summit below `snowBelowC` (+1 °C since #243):** all of it is snow water.
- **Otherwise** (warm air aloft, or the summit above zero): all of it is rain. Warm air aloft over a cold summit is rain or freezing rain, a crust.
- The split replaces the model's rain and snow water and never adds to them: snow water + rain stay the total.
- **No freezing level** (ECMWF on Open-Meteo has none): the other models' median for that hour. None at all, no total or no temperature: the model's own split, as before.
- **Models in `dropColdRain`** (DMI): their cold rain stops counting as rain, but doesn't become snow; their own snow stays.
- **Rain on snow counts from 0.1 mm an hour** (`rainOnSnowMinMm`, snowpack settings), against the traces the blend makes of one model's drizzle; 3 Dec's 0.1–0.17 mm an hour still counts.

This continues #48, where we took the models' snow water and worked out the depth ourselves: now only the total water is the model's. The same split will give the bottom of a spot its snow or rain (#115).

## Consequences
- Snow totals, our depth, the powder surface, confidence and the snowfall heads-up all read our split. History keeps each model's own values.
- The request gains `precipitation` and `freezing_level_height` (ADR 0003): about 20% of the free limit.
- Tuned on one month with one big snowfall, against model depths (ICON-D2 or ICON-EU, and KNMI, which is HARMONIE like DMI), not measurements. The thresholds and `dropColdRain` are config; #100's measured depths are the real check.
- The rule uses the air at the summit and one freezing level: it can't see a shallow cold layer under warm air at the summit itself, or snow that survives a few hundred metres below the freezing level (`freezingLevelMarginM` is there to tune that).
