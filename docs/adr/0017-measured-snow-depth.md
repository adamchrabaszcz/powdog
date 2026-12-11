# 0017. Measured snow depth: stations anchor our snowpack where they stand for a spot

- Status: Accepted; supersedes the base temperature and "~ no snow at the base" of [0016](0016-snow-at-the-base.md)
- Date: 2026-12-11
- Changed: 2026-12-11, built in #234: readings are read every run (the collector keeps no state between runs: OGIMET 2 requests per run, a whole block each; ČHMÚ one file per station; GeoSphere 1), about 70 small requests a day; Euregio is left out until its licence is known (Stubai stays model-only); the base temperature from the base point moved to #236 (it needs base coordinates); Labská bouda only checks Szrenica's top, as it drifts (the sample's biggest miss, −27 cm); how far a depth run forward from a reading drifts by the next one is measured in #235.

## Context
Our depth is a model (ADR 0005, 0016) that nothing checks. #100 asked which free stations measure snow near the spots, and how far our depth is from them. Sampled on 11 Dec 2026.

**Sources**

| Source | Snow data | How fresh | Format | Licence |
| --- | --- | --- | --- | --- |
| SYNOP (every national service), read from OGIMET | depth at 06 UTC (section 333, `4E'sss`) | the same morning | text per station and time span, no key | WMO essential data; OGIMET runs on one PC and asks callers not to fetch large amounts |
| ČHMÚ open data (Czechia) | daily depth `SCE`, new snow `SNO`, water `SVH` (weekly), ~750 stations | 2 days behind | JSON per station and month, no key | to confirm before building (expected CC BY 4.0) |
| Euregio avalanche service (Tyrol) | depth `HS`, new snow over 24/48/72 h, 270 stations | 10 minutes | one GeoJSON on the host we already read for bulletins | to confirm before building |
| GeoSphere Austria | depth `SCHNEE`, 285 live stations | 10 minutes | JSON API, no key | to confirm before building (expected CC BY 4.0) |
| IMGW (Poland) | daily depth and water | monthly (synop stations); climate stations ~2 months | CSV in ZIP, cp1250 | free, the source must be named |
| SHMÚ (Slovakia) | depth `sneh_pokr` at 69 of 94 automatic stations; daily depth at 07:00, new snow | 5 minutes (automatic), daily (climate) | JSON, no key; no station list on the server (coordinates for 27 from WMO's OSCAR) | CC BY 4.0 |

IMGW's live API carries no snow depth: Poland's live readings come through SYNOP only.

**Stations per spot** (within 15 km; height gap to the spot's top or base)

| Spot | Live (same day) | Daily, 2 days behind (ČHMÚ) |
| --- | --- | --- |
| Szrenica | – | Labská bouda 1320 m (top −42), Harrachov 675 m (base −15) |
| Śnieżka / Łomniczka | Śnieżka 1603 m (top), Pec pod Sněžkou 816 m | Luční bouda 1413 m, Obří důl 950 m (base +50) |
| Špindlerův Mlýn | Pec pod Sněžkou (base, 9 km) | Richtrovy Boudy 1222 m (top −13), Benecko 780 m |
| Pec pod Sněžkou | Pec pod Sněžkou (base −14) | Richtrovy Boudy (top +7) |
| Deštné | Polom 747 m (base +92) | Deštné 656 m (base +1), Luisino údolí 875 m (top +5) |
| Praděd | Praděd 1490 m (top −1) | Karlova Studánka 795 m (base −5) |
| Červenohorské sedlo | Praděd (7 km) | Červenohorské sedlo 1010 m (base −3) |
| Ramzová | Praděd (≈12 km) | Ramzová 740 m (base −20) |
| Śnieżnik, Czarna Góra | – | Kunčice 649 m, Paprsek 1001 m (7–12 km) |
| Pilsko, Skrzyczne | Bielsko-Biała 396 m only (too low); Liesek 692 m (SK, 32 km from Pilsko) | – |
| Kasprowy Wierch, Hala Gąsienicowa | Kasprowy Wierch 1991 m (top), Zakopane 855 m (base −155) | – |
| Jasná / Chopok | Chopok 1995 m (top −29, SYNOP only) | – |
| Kitzsteinhorn | Rudolfshütte 2317 m (7 km), Hochgasser 2850 m (Euregio) | – |
| Krippenstein | Ramsau 1207 m (12 km), Dachstein glacier 2520 m | – |
| Stubai | Daunferner 3120 m (top −90), Dresdner Hütte 2290 m (Euregio) | – |
| Hintertux | Hintertux 1505 m (base +5, GeoSphere), Tuxerjoch 2380 m, Schlegeis 1795 m (Euregio) | – |

**How far our depth is** (24 Nov–11 Dec 2026, 249 station-days, 12 spots; ours at 08:00, theirs in the morning)
- **Top:** 9 cm too low on average, typically 12.5 cm off. Low almost everywhere: Labská bouda −27, Chopok −11, Praděd −9. Kasprowy Wierch is +13: its ridge station is blown bare.
- **Base:** 6 cm too low on average. We show 0 cm at Szrenica, Pec, Obří důl and Zakopane, where the stations read 9–18 cm for two weeks. Our base comes out too warm (ADR 0016's inversion risk, seen).
- **Not the melt rate:** a quarter of today's still leaves the top 5 cm short. The models' own depths are as low (−8 cm).
- **Tuning alone helps little:** snowfall ×1.25 or old snow at 200 kg/m³ removes the top's bias, but the typical miss only drops from 12.5 to 10 cm. Lowering the lapse rate to 0.2 °C per 100 m still leaves the base 4 cm low. 18 days of one spell are too few to tune on.

## Decision
- **A station anchors a spot's height** where it stands for it: within 15 km and ±150 m of the top or base, and not a ridge station the wind clears (Kasprowy Wierch, Śnieżka summit). Our snowpack at that height starts from the latest reading, its water from the reading's depth at our old-snow density (in `src/core/snow-cm.ts`, the one place for that conversion, #193), and runs forward on the forecast as today.
- **A reading anchors only while it's recent:** no older than `maxReadingAgeDays` (config, 3: ČHMÚ is already 2 days behind). An older one, from a station that stopped updating while its source still answers, leaves that height model-only. Wherever a reading is used, its own date is shown.
- **Other stations check only:** shown next to our depth with the reading's date ("measured 14 cm at Pec, 816 m, Wed 9 Dec"), never moving it.
- **Spots without one stay model-only,** as today, and say so.
- **The base's temperature comes from the forecast at the base point** (one more batched Open-Meteo request for the base points, temperature only: one HTTP call, but about +36 weighted calls per run, as ADR 0016 counted it), replacing the top's temperature plus 0.65 °C per 100 m. This fixes the base for the forecast days, where an anchor can't.
- **Sources:** SYNOP from OGIMET once a day after 06 UTC (about 15 requests), Euregio once a run, ČHMÚ once a day (about 12 requests), GeoSphere once a run. A source that fails leaves the spot model-only for that run, never a stale reading shown as current.
- **"~ no snow at the base"** next to an avalanche band (ADR 0016) is dropped in the build: it was wrong at four bases in the sample. The band and "not rated below" stay.
- **Confidence** can rise where an anchor and the models agree; how much is for the build's plan.

## Consequences
- Our depth is anchored at one or both heights at about 12 of 19 spots, by a reading from today or 2 days ago, run forward on the forecast; the error stops piling up over 60 days there. Kasprowy Wierch, Hala Gąsienicowa, Kitzsteinhorn, Krippenstein and Śnieżnik stay check-only; Pilsko and Skrzyczne model-only.
- New requests per day: about 30 small ones, plus the base-temperature request at about +36 weighted Open-Meteo calls per run, about 150 a day at 4 runs (inside the free tier, ADR 0008). OGIMET is a single volunteer server: one request per station per day, and a fallback to model-only when it's slow or down.
- A station is a point: drifts and wind make it read high or low (Labská bouda, Kasprowy). The siting rule and a check-only list keep the worst ones from anchoring.
- Licences of ČHMÚ, GeoSphere and Euregio are confirmed before the build; every reading names its source where shown (AGENTS.md: every number says where it comes from).
- Pilsko and Skrzyczne have no representative station. SHMÚ (checked 11 Dec): the nearest Slovak station with known coordinates is Liesek, 692 m, 32 km from Pilsko. 42 of its snow stations have no coordinates published, so a closer one (Oravská Lesná, 781 m, about 20 km) can't be matched yet. Chopok's automatic station gives no depth; its SYNOP does (53 cm). Štrbské Pleso (1319 m) and Lomnický štít read live but stand on the Tatras' south side, 14–17 km from Kasprowy.
- Automatic sensors read wrong at times (SHMÚ's Dudince, 139 m: 65 cm on 10 Dec, with 1 cm around it): a reading far from its neighbours and our model is checked before it anchors.
- A longer tuning test is possible: ČHMÚ's historical daily data against Open-Meteo's historical forecasts for last winter.
