# 0016. Snow at the base: from the top's weather, shown as approximate

- Status: Accepted; its base temperature and "~ no snow at the base" are superseded by [0017](0017-measured-snow-depth.md)
- Date: 2026-12-10
- Changed: 2026-12-11 (#236): the base's temperature is asked at a weather station at the base's height in its valley (`basePoint`, 14 of 19 spots), one more Open-Meteo request per run, temperature only, about 64 weighted calls a run, ~256 a day (ADR 0003's running total); the rest keep the top's moved down. Checked on winter 2025/26 against 11 stations' daily means: typical miss 1.8 → 1.3 °C, most where valleys hold cold air (Zakopane 1.8 → 0.7, Zell am See 4.9 → 2.9); never worse by more than ~0.4. "Snow falls down to" draws the air's line between the top's and the base's temperature
- Changed: 2026-12-11 (#243): the split's thresholds were calibrated on the stations (ADR 0014: snow below +1 °C under a freezing level up to 400 m above), and "snow falls down to" follows both of the split's conditions, so it never says snow where the base's own split says rain

## Context
We ask Open-Meteo for each spot at its top, so the snowpack, the scores and every view describe the top. A spot's base is 200–2,100 m lower (Sudetes 300–860 m, Beskids and Tatras up to 1,000 m, the Alps 1,500–2,100 m). Winter in the Sudetes and Beskids sits around 0 °C, so the top's snow often falls as rain lower down. Checked on 2–3 Dec 2026, and again on 10 Dec's run (#115):
- **Temperature follows the height asked:** a fixed 0.65 °C per 100 m where one model cell covers both heights. ICON-D2 sometimes uses a lower cell, with the valley's own temperature, inversions included.
- **The models' depth and their snow-or-rain split follow the height only sometimes.** At Kitzsteinhorn: 43 cm at the top, 3 cm at the base. At Szrenica: 16 cm at both. So a second request at the base wouldn't give a reliable snow line on its own.
- 10 Dec's run, for 11 Dec, the top's daytime temperature lowered at 0.65 °C per 100 m: rain at the bases of Skrzyczne, Kitzsteinhorn and Krippenstein under 18–39 cm at the top; mixed at Pilsko and Kasprowy.

Options considered:
- **A second request at the base heights:** +36–41 weighted calls per run, and the models' own split there is still the cell's.
- **The models' depth at the base:** inconsistent, see above.
- **The top's weather moved down, our own split and snowpack at the base:** no extra request, the same rules as the top's (ADR 0014, 0005).

## Decision
- **Two heights per spot,** top and base (`baseElevationM`, already in the catalogue).
- **The base's weather is the top's,** with the temperature raised by `lapseRateCPer100m` (0.65 °C per 100 m, config) and the same precipitation total (the top's model cell).
- **Rain or snow at the base:** ADR 0014's rule at the base's height. Snow when the model's freezing level is at or below the base (plus `freezingLevelMarginM`) and the base's temperature is below `snowBelowC`; rain otherwise. Every model's total goes through this check, DMI's own snow water included: `dropColdRain` is for the top only, because at the base a model's snow water is still the top cell's. With the same total, the base never gets more snow than the top.
- **Our snowpack at the base,** rebuilt each run like the top's (ADR 0005), on the flat side only: the base is where you start or finish, not a slope you choose by aspect.
- **"Snow falls down to"** on a day with new snow: per snowing hour, the higher of the split's two lines, the freezing level minus `freezingLevelMarginM` and the height where the top's temperature, warming at `base.lapseRateCPer100m` on the way down, passes `snowBelowC`; then the median of those hours, kept between base and top (#243; until then the freezing level's line alone). We don't try to place the snow line on the ground between the two heights: two points can't show it.
- **Shown as approximate ("~")** on the phone page, the menu bar and the report: the base's depth and where new snow falls down to. **Scores don't use it** until measured depths (#100) can check it.
- **A bulletin that rates only part of a spot's heights** (#222). This covers a band in metres that doesn't reach the base, whether the rest is marked "no rating" or not mentioned at all. On 11 Dec 2026, PL-01 rated level 1 above 1300 m only, and Szrenica's base is 690 m.
  - **Shown:** the level with its band, and the rest named as not rated, with the bulletins link: "1 above 1300 m, not rated below: read the bulletin". When our base reads no snow, "; ~ no snow at the base" is added, as information only: we know the base, not the heights between it and the band.
  - **Scored:** unchanged. The base estimate never sets or changes the level a spot is scored by. A rated band plus a "no rating" band stays `'unknown'` (−10 in Splitboard and Dog), and an omitted band keeps the rated level, never lower than the service gave (#188).
  - **Treeline bands** (the Austrian and Slovak bulletins) have no height to compare with, so they stay as they are.

## Consequences
- No new request and no budget change. The run grows by a base depth and a height per spot and day, and the snowpack runs twice per spot.
- **Inversions** (a valley colder than the top) aren't seen: the base comes out too warm, with too little snow. For the snow, that's the cautious direction. Next to an avalanche band it isn't: "~ no snow at the base" can be wrong, which is why it never changes the level. A temperature-only request at the base for the forecast days (about +36 calls per run) could catch them later.
- Our snowpack's error carries down to the base with no trusted depth to check it. #100's valley stations are the check.
- The rule uses air temperature and one freezing level, not humidity: near 0 °C it's a rough call. `freezingLevelMarginM` and the lapse rate are config, to tune.
- Precipitation is the top's model cell: lee and valley effects aren't seen.
