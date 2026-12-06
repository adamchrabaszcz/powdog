# 0003. Open-Meteo as the weather source

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-11-29, the runs start at minute 17 and come from GitHub Actions (ADR 0012); the throttling fallback is a different runner or self-hosting
- Changed: 2026-12-01, the Worker's cron starts the runs at minute 7 of the same hours (ADR 0013)
- Changed: 2026-12-01, four models per request (#104): ECMWF at 9 km (`ecmwf_ifs`, replacing 0.25°), GFS, ICON-D2 (~2 km, central Europe) and DMI HARMONIE-AROME (~2 km, every spot, no snow depth); the two high-resolution ones weigh 2× for snow water and rain. Each model's known gaps are in `config/models.json` (#98). The request is about a third bigger, well inside the free limits
- Changed: 2026-12-02, ICON-EU (~7 km, `icon_eu`) joins the request as ICON-D2's stand-in (#114): per spot and hour it counts only where ICON-D2 has no value, in the same role (2× for snow water and rain, its depth can lift ours, trusted for the depth check); for snow depth only at the 5 spots outside ICON-D2's area. Asked for as its own model, not `icon_seamless`, so each hour says which model gave it, and history keeps both. The response is about a quarter bigger (4.3 → 5.3 MB), inside the free limits
- Changed: 2026-12-02, a second, small forecast request per run: KNMI HARMONIE-AROME Europe's snow depth only (~5.5 km, `knmi_harmonie_arome_europe`, #119), the same spots and hours, merged per spot. Open-Meteo asks every variable of every model in one request, so a depth-only model needs its own. It's a second trusted depth for the depth check, never lifts ours, and is left out on glacier ground (`depth.ignoreOn`: its glacier cells keep ~50 cm through the summer). If it fails, the run goes on without it and says so. Weighted calls per run (one location = variables ÷ 10 × days ÷ 14, at least 1): 263 → 329 with ICON-EU (#114) → 411 with KNMI, about 1,650 a day, 16% of the limit
- Changed: 2026-12-03, the forecast request adds `precipitation` and `freezing_level_height` (#122) for our own rain/snow split at the summit (ADR 0014). Open-Meteo has no freezing level for ECMWF (a known gap in `config/models.json`). Weighted calls per run 411 → 493, about 2,000 a day, 20% of the limit
- Changed: 2026-12-05, the ensemble request for planning ahead (#142, #6): ECMWF's ensemble (`ecmwf_ifs025`, 51 runs: the control and 50 members, 15 days to 12:00 UTC on the last day), every spot at its top, `precipitation` and `temperature_2m` only (our split and density make the snow). Checked on 5 Dec with one spot: 51 runs per variable, about 0.1 MB per variable and spot. Weighted, an ensemble call counts its members: 51 × 2 ÷ 10 × 15 ÷ 14 ≈ 11 per spot, about 210 for 19 spots. For now only `npm run picks` asks for it; the collector will fetch it once a day (#6), about 2% of the limit
- Changed: 2026-12-05, the collector reads the ensemble once a day, at the 10:00 UTC run (#144): by then ECMWF's overnight run is out. About 210 weighted calls a day; with the forecast requests about 2,200 a day, 22% of the limit. The run carries the windows (under 1 kB); the Worker keeps them for the other three runs and stops showing them after 48 h. A failed ensemble request is a problem line, not a failed run
- Changed: 2026-12-06, a run started by hand may read the ensemble too, at any hour, when its `ensemble` input is ticked (#180): another ~210 weighted calls each time, only when someone asks. The scheduled runs read it once a day as before. The run also carries each spot's snow per day from it (#178, about 10 kB)

## Context
Scoring needs snowfall, snow depth, temperature, freezing level, wind, cloud and sun at summit height, several models to show disagreement, past weather for the snowpack, ensembles for planning ahead and pressure-level data for fronts. Paid APIs are out (ADR 0008).

## Decision
Use Open-Meteo for all weather data: the forecast API with the `elevation` parameter set to each spot's top, `past_days` for the snowpack, the ensemble API for 4–15 day windows, and pressure-level variables for fronts. Requests are batched: all spots in one call per data type.

Forecasts are fetched **4 times a day**, shortly after new model runs are published (ECMWF and GFS run every 6 hours): at about 05:00, 11:00, 17:00 and 23:00 Polish time. The 05:00 run feeds the "go today?" notification.

Scheduled runs use UTC, and times are stored in UTC (`AGENTS.md`), so the runs are in the hours 04, 10, 16 and 22 UTC, started at minute 7 by the Worker's hourly cron (ADR 0013). That's 05:00 local in winter (CET) and 06:00 in summer (CEST); the shift doesn't matter for a winter app. Open-Meteo publishes ECMWF runs a few hours later than GFS, so the 04:00 UTC run may still carry the previous evening's ECMWF run rather than the overnight one; the "go today?" text says which model run it uses, and step 1 measures the real publishing times. Pressure levels come with these runs; past weather and the ensemble are fetched once a day.

## Consequences
- Free for non-commercial use, about 10,000 calls a day. Batching saves round trips, not quota: each location counts as a call, and a request with more than 10 variables or more than two weeks of data counts as several. A rough budget for ~20 spots:
  - forecast with 3 models and ~15 variables, 4 runs: ~20 × 3–4 weighted calls × 4 ≈ 240–320 a day;
  - past weather (`past_days=60`, about what the forecast API keeps, ADR 0005) and the ensemble, once a day: ~20 × 10–20 weighted calls ≈ 200–400 a day;
  - pressure levels for fronts, with the 4 runs: ~20 × 2 × 4 ≈ 160 a day.

  About 600–900 a day, well under the limit. Fetching more often would mostly download the same model run again. Step 1 measures the real weighting, and the wider catalogue in step 8 has to fit the remaining budget.
- Its limits are per IP, and GitHub's runners (ADR 0012), like Workers, share outgoing IPs; staying far below the limit keeps the risk low. If runs get throttled, the fallback is to fetch from a different runner or to self-host Open-Meteo (ADR 0010).
- A public page (step 11) needs its terms checked first. Open-Meteo is open source and can be self-hosted if it ever has to be (ADR 0010).
