# `src/core/`

The model, scoring and snowpack: plain TypeScript, no Cloudflare APIs (ADR 0010); tests sit next to the code as `*.test.ts`. Back to [the architecture](../architecture.md).

## The run and serving it

- `store.ts` is the storage interface (`SharedRun`, the collector-to-Worker contract) with an in-memory store for tests.
- `run-check.ts` refuses a partial run before it's stored.
- `serve.ts` turns the latest run into one user's picks (top spots, near misses and, when a top spot is a long drive away, the nearby ones, #248, per mode and day) and their favourite spots (#268), out of date after 8 h. It passes a user only the spots their view names, with their drive hours: the ranking with their drive (`personalRanking`) and the tables for a set of named spots (`namedTables`) are shared with `spot-view.ts`.
- `favourites.ts` is a user's favourite spots (#268): a spot's scored days, each day's modes best first (`spotDays`, shared with `spot-view.ts`); `favouriteSpots`, the catalogue spots among the user's favourites, each with its best mode's score per day from today, ordered by its best day (`bestDay`, `betterSide`), those with none last, which `latestView` serves as `favourites` (only when there are some, their spots in the tables); and `parseFavouriteChange`, the change a star sends, checked strictly.
- `spot-view.ts` is one spot's view for its page (#230): its score in every mode on every date the run scored it, from the same personal ranking, excluded ones kept with the score they could have had, each day's modes best first by the ranking's own order (`spotDays` in `favourites.ts`, `betterSide` in `scoring/index.ts`: by score, then the modes it's out of by the score they could have had, none last; ties in the modes' order); the spot's sides (`exposure`); the tables for that spot only (`namedTables`), all spot names, and the run's age and the Snow card data taken from `latestView` itself.
- `drive.ts` estimates the drive from a home base the caller passes in.
- `personal.ts` is the personal step, applying one user's settings to the shared scores: now the drive (the dog's limit, Piste's day-trip penalty and limit, #136, and split's penalty, #203, one shared `applyDrivePenalty`).
- `settings.ts` is a user's own settings (#224, ADR 0015), now whether they hid the welcome card: one check per field, lenient for what's stored (`settingsFrom`: junk dropped, never throws), strict for a change (`parseSettingsChange`: an error naming the field, never the value), and `mergeSettings`.
- `access-request.ts` is asking for access (#270, ADR 0020): `normaliseEmail` (trimmed, lowercased, one @, a domain with a dot, no spaces, at most 254 characters, else null); `decideAsk`, the form's answer from the facts the Worker looked up (not human, bad email, busy at `DEFAULT_ASK_LIMITS`' 10 an hour or 50 waiting, checked before whether the email is known so a busy form tells no one apart, else thanks), and whether to store it (a new email only); `parseDecision`, the admin's `{id, decision}` checked strictly; `SEATS`, the free plan's 50; the `AccessRequest` shape.
- `labels.ts` names modes and days the same everywhere people read them: one short name per mode (`MODE_NAME`, Lift, Split, Dog, Piste, #268) on the phone, in the menu bar, alerts and the report, and what it means for screen readers only (`MODE_SPOKEN`).
- `precedence.ts` makes a powder day always win: Piste leads the menu-bar title and ◀ (`bestPick`, shared with the phone page's first screen), pick alerts and the snowfall heads-up's "After it" only where no powder pick is worth going (`alerts.minScore`), one rule for all three.
- `collect-schedule.ts` says which UTC hours start a collector run.
- `coverage.ts` tells a model's known gaps from real data problems, only those `config/models.json` lists, and words them once, with their spots (#98).
- `history.ts` is the lean forecast row kept per spot and run (ADR 0005).

## The catalogue

- `spot-check.ts` checks a spot someone asks to add (#272, ADR 0021), no I/O: `checkNewSpot`, the catalogue's own problems that concern the entry (`catalogueProblems` with it added: a clashing id, base not below top…), the spots with the same name (`foldName`: case, diacritics and ł aside), those within `listWithinKm` (10) nearest first, and a duplicate for a same name or one within `duplicateWithinKm` (2), from `DEFAULT_SPOT_CHECK`; the distance is `distanceKm` in `stations.ts`. Given the region found at the point, it warns when the entry's `avalanche` differs (`regionWarning`), never fails on it. The schema check is the command line's.
- `spot-suggestion.ts` is a suggestion from the app (#274, ADR 0023): `parseSuggestion`, `{name, country, lat?, lon?, point?, note, credit?: {name}}` checked strictly (the name on one line, 1–80 characters, `spotName`; one of `COUNTRIES`, `isCountry`; `lat` and `lon` both inside `POINT_RANGE`, or `point`, a map link or "lat, lon" read by `pointFrom`, never both; the note up to 500 characters, trimmed, its lines kept; the credit's name trimmed, 1–30 letters of any script with their marks, digits, spaces and `-_.`; `SUGGESTION_MAX`), an error naming the field, never the value; `suggestionLimit`, which limit a new one would pass, the user's own first (`DEFAULT_SUGGEST_LIMITS`: 3 a user, 10 in all), counted from `utcDayStart`.
- `spot-request-issue.ts` is the request issue the Worker files (#274): `requestTitle` (`Spot: <name>`) and `requestBody`, the Spot request form's sections as GitHub writes a form issue ("lat, lon" to 5 decimals or `_No response_` under Coordinates, the note and `attribution` under "What and why", the form's two boxes under "Done when"), so `coordinatesSection` reads it as the form's; `plainMarkdown` escapes every markdown character a user typed, joins `@` and `#` to an invisible word joiner and drops control and invisible characters, so nothing becomes a mention, reference, link, heading, HTML or a `/spot` at a line's start; `SPOT_REQUEST_LABEL`.
- `spot-search.ts` is the place search behind Suggest a spot (#274): `geocodingUrl` (Open-Meteo's geocoding, 10 places, English, JSON), `shapeSearch`, its answer for one country, each place with a name and a point in the search's order (`PlaceMatch`: region, height in metres or null, `osmLink`, the catalogue spots within `nearKm` from `nearSpots`, nearest first, km to one decimal; `DEFAULT_SPOT_SEARCH`), nothing found an empty list and an answer it can't read `failed`.
- `github-app.ts` is the GitHub App `powdog-suggest` as plain data (#274): `appJwtClaims` (`iat` a minute back, `exp` 9 minutes on, `iss` the App; `DEFAULT_APP_JWT`), `repoOf` (`owner/name`), `tokenRequest` (issues write, this repository only), `issueRequest` (with the `spot-request` label), `hasRequestLabel` (whether GitHub's 201 kept it) and `labelRequest` (adding it after), and `issueUrl`. No crypto: the Worker signs.
- `spot-point.ts` reads the point a spot request gives (#272, ADR 0021), no I/O and no fetching: `coordinatesSection`, the text under an issue form's "### Coordinates" ("_No response_" is empty); `pointFrom`, plain "lat, lon" (a comma, semicolon or space between; no decimal commas), Google Maps (`!3d…!4d…` the place, over `q=`/`query=`, over the view `/@lat,lon,`), OpenStreetMap (`mlat`/`mlon` over `#map=zoom/lat/lon`) and Mapy.cz / mapy.com (`source=coor&id=lon,lat` over `x=lon&y=lat`), null for anything else or outside the schema's ranges (`POINT_RANGE`).
- `spot-result.ts` is what the spot request bot does with its result label (#289, ADR 0021), no I/O: `resultActions`, given the new label and the issue's labels, the result labels to remove (only `RESULT_LABELS` on the issue other than the new one), the label to add (null when it's there), the close (`duplicate` for a duplicate) and whether the comment gets the line on reopening with `/spot`; it throws for any other label.
- `avalanche-region.ts` finds the EAWS micro-region at a point (#272, ADR 0021), no I/O: `regionAt` over the region files' features (`RegionFeed`, a feed per `<feed>_micro-regions.geojson.json`), point in polygon by ray casting (`inPolygon`, shared with the land cover), Polygon and MultiPolygon with their holes, only the regions valid on the day (`validOn`: from `start_date`, before `end_date`); the first hit in the feeds' order, or null.
- `spot-verify.ts` sets a proposed spot's sourced fields (#273, ADR 0022), no I/O: `applyFindings`, each finding's value on the entry and out of `verify` (a field in `weakFields` stays), an unsourced one kept as the model made it and put in `verify`; `sourceTable`, "field | value | source | check" with ICON-D2's row and the OpenStreetMap credit, between hidden markers; `entryBlock` and `entryFromComment`, the entry after the last `<!-- spot-verify:entry -->` marker and ICON-D2's coverage from its marker. The settings are `DEFAULT_SPOT_VERIFY` (`spot-verify/settings.ts`).
- `spot-set.ts` reads the owner's `/spot set <field>=<value> ...` (#303, ADR 0022), no I/O: `parseSet`, the pairs (a value runs to the next `key=`, or is in double quotes; a key twice, the last counts), each normalised by its field's type in `config/spots.schema.json` with the words in `config/spot-set-words.json` (other field names, sides in English and Polish, values' other words, yes/no, units, examples), or refused with the allowed values and an example, `id`, `verify` and the point (`lat`, `lon`: only a check sources a new point) never; `applySet`, the values on the entry and out of `verify` (`null` leaves an optional field out); `setTableRows`, a field's row (by its first cell exactly) set to the owner's value and source, its check cell kept, or a row added before ICON-D2's with `checkLinks`; `withEntry`, the entry block after the last marker replaced; `understood`, the reply's lines. Settings `DEFAULT_SPOT_SET`; the table's cells and rows are `spot-verify.ts`'s own (`show`, `cell`, `tableRow`).
- `spot-verify/` holds one verifier per field, each a `Finding` (`finding.ts`: sourced with its value, source and note, or a reason): `avalanche.ts` (the region at the point, named in the day's bulletin; off-season the map alone; else to verify), `lifts.ts` (LiftRadar's bottom, lifts and `pisteKmFrom`: the resort's total, its difficulties' sum, the map's lengths), `base.ts` (the nearest trailhead, parking or village `baseMinDropM` below the top), `exposure.ts` (the pistes' fall lines by length, or the terrain's slope on 8 bearings, else flat), `ground.ts` (land cover shares on a grid: glacier, rocky, mixed, else grassy), `dogs.ts` (the strictest rule of the areas at the point from `config/dog-rules.json`, `unknown` without one, and `seedDogRules`); `icon-d2.ts` (ICON-D2's coverage), `overpass.ts` (the one Overpass query and its answer read, multipolygons joined), `elevation.ts` (Open-Meteo's elevation, 100 points a call), `check-links.ts` (#301: each field's pages to check it at the spot's coordinates, for the table's check column), `geo.ts`, and `calibrate.ts` (each field's agreement with the catalogue, `weakOf`).
- `catalogue-format.ts` writes `config/spots.json` and `config/models.json` in their own layout (#273): `formatSpots`, `formatModels` (an object of plain values or a list of them on one line), `addSpot` (after the last spot of its country, its fields in the catalogue's order), `replaceSpot` (#309: the spot of an id replaced where it is, null for an id not there) and `addIconD2Gap` (`notAt` of ICON-D2 and its ensemble, in the catalogue's order).

## Snow

- `snow-cm.ts` is the one place snow water becomes cm (#193):
  - `snowCm` for one hour at its temperature;
  - `blendedSnowCm` for the models each at its own then blended (the snowpack's hours via `weatherHours`, the day icons, the summary);
  - `layerDensity` for the snowpack's new layers;
  - `depthWaterMm` the other way round, a depth at a density as water: a station's reading as the snowpack's old layer (#234).
  - `src/cli/conventions.test.ts` keeps the density table, and Open-Meteo's 0.7 outside turning its own snowfall back into water, out of every other file.
- `snowfall.ts` sums new snow per spot and day through it, which the run carries.
- `day-facts.ts` gives each spot's day as numbers (#176), in the run's optional `facts`, checked by `run-check.ts`, for the phone page's icons:
  - cloud, the sun window, its share of sun (`sunPct`, optional) and whether it's above the clouds (`aboveClouds`, optional, #264), wind and gust, min and max temperature;
  - what falls in the daytime, `daytimePrecip` in `scoring/day.ts`, once per day;
  - fresh snow, its quality, the surface and the crust flags per side, as each score names its side in `Score.side`;
  - the snow at the base (`base`, #231, optional), and `baseWords`, its one wording for the menu bar and the report ("~ bottom 12 cm (690 m)", #241);
  - per side, the snow at the top scoring uses (`depthCm`) and whether it's enough on the spot's ground (`depthState`, `scoring/parts.ts`, the ground rule's own judgement), both optional (#241).
- `picks/base.ts` is the snow at a spot's base (#231, ADR 0016), shown as approximate, never scored:
  - `baseSeries`, the top's series moved down: every model's temperature its own at the spot's `basePoint` where the run has it (`SpotSeries.baseTemperature`, attached by `withBaseTemperatures` from `basePointQuery`'s request, #236), else the top's raised by `base.lapseRateCPer100m`, hour by hour; the base's height;
  - `snowFromM`, how far down a day's new snow falls: per snowing hour of the top's, the higher of the split's two lines (the freezing level less the margin, and where the air warms past `snowBelowC`, #243), their median, between base and top, to 50 m.
  - `spotDays` in `picks/days.ts` runs our split there for every model (`withOurSplit` with `dropColdRain: false`), the stand-ins and our snowpack on the flat side at 08:00, into `SpotDay.base`; a base station's reading anchors it as the top's (#234).
- `stations.ts` is measured snow depth (#234, ADR 0017), no I/O:
  - the catalogue's shape (`config/stations.json`) and `stationProblems`, the siting rule an anchor keeps (within 15 km, ±150 m of its height, one per height);
  - each source's answer read into measurements: `parseSynop` (OGIMET's lines, 06 UTC only, section 333's `4E'sss`; a missing group is no reading, never 0), `parseChmiDaily` (ČHMÚ's `SCE`), `parseGeosphere` (`SCHNEE`), and their URLs;
  - `pickReadings`, per catalogue entry the latest reading up to `stations.maxReadingAgeDays` old (`latestUsable`; older or future ones are left out), an anchor over a check;
  - `measuredWords` and `stationLines`, one wording for the menu bar, the report and the phone page's opened card; `notesFor` keeps a view to its spots.
  - `spotDays` in `picks/days.ts` anchors with them (`stationAnchor`): the reading's UTC hour, not when it's more than `stations.maxAnchorGapCm` from our own flat depth then (`far`), each side from the reading plus its offset from the flat side, never below 0 (`sideAnchorCm`). An anchored top's depth names the station (`SpotDay.depth.source`) instead of a model lift, and `baseReason` says it; the models are still carried past their horizon with our unanchored change. The notes go into `SpotDay.stations`, then the run's optional `stations`, checked by `run-check.ts`, passed by `serve.ts` for the named spots.
- `snow-alerts.ts` finds the big snowfalls coming (`upcomingSnowfalls`, which `serve.ts` passes to the menu bar too, #97).
  - It decides when a range gets a heads-up, triggered and remembered on the snowiest 48 h but worded over the forecast's whole storm around them.
  - #196: `forecastStorm`, with `snowfallStorm`, `stormWhen` and `snowfallHeaviest` shared with the menu bar.
- `storms.ts` (#196) finds a Snow card's storms (`storms`):
  - days in a row on its strip at `snowStorm`'s bars, one storm from the forecast into plan ahead;
  - each model's total and plan ahead's runs summed over its days.
  - Built by `serve.ts` per range at serve time (`view.storms`), never stored.
  - It also holds which spots a range's strip reads (`snowRanges`, `daySpots`), so the strip and its storms agree.

## What's open

- `app-address.ts` is the app's own address (#257), from `config/app.json`: the menu bar's default and where the collector sends its runs, each with its override.
- `lift-status.ts` is what's open at a resort (#252, ADR 0018), no I/O:
  - LiftRadar's URLs and its files read (`parseIndex`, `parseResort`, `parseDetails`), combined into a lean status per spot (`liftStatus`): when it held (`status_from`, else the resort's report time, else the fetch), open or closed, the lifts and routes counted and by name, km open;
  - the top lifts (`topLiftNames`: the spot's `topLifts`, else within `openStatus.topLiftWithinM` of the highest lift's top), a route's `high`, `untracked`;
  - which statuses a run may use (`currentStatuses`: at most `openStatus.maxAgeHours` old, the others a problem line) and on which day one applies (`statusOn`: its own local date, carried `openStatus.carryDays` after, marked "status of Mon 14 Dec");
  - the words every surface shares (`OPEN_WORDS`, `isUntrackedReason`, `countsWords`, `reportWords`, `statusLine`).
  - `picks()` keeps the current ones and `spotDays` puts each day's into `SpotDay.liftStatus`; the run's optional `liftStatus`, checked by `run-check.ts`, passed by `serve.ts` for the named spots.

## Plan ahead and the short-range runs

- `plan-ahead.ts` turns ECMWF's ensemble (51 runs, 15 days, `planAheadQuery`) into snow chances per range for days 4–15, each run's snow by our split and density (#142).
  - Shown in `npm run picks`, and read by the collector once a day (`ensembleDue`, the 10:00 UTC run), or by a run started by hand with its `ensemble` input (#180), into the run's optional `planAhead`.
  - It carries every spot's snow per day for the phone page's strip (`snowDays`: median, 90th percentile, chance of `planAhead.dayMinCm`, #178) and each run's cm per day for the storms (`snowRuns`, `planAhead.runs`, #196; left out of the view).
  - The store keeps the last one for runs without (`withCarriedPlanAhead`) and `serve.ts` leaves it out after `planAhead.maxAgeHours` (#144).
  - `planAheadAlerts` there decides the phone heads-up for a likely window, only from the run that read the ensemble, once per snowfall and range (#146), sent by `src/worker/alerts.ts`.
- `short-range.ts` (#102) reads ICON-D2-EPS (for the spots in its area) and ICON-EU-EPS at every run, before scoring, and pools their runs per spot.
  - How many agree with the models on the snow still to fall in a score's window lowers the snow modes' confidence (`runsAgreement`, `runsConfidence`, wired in `picks/days.ts` and `scoring/index.ts`).
  - The run carries days 1–3's snowier cm and chances (`shortRangeSummary`, `run.shortRange`), which `serve.ts` passes for the Snow cards' spots, and the Snow strip, the snowfall heads-up and the menu bar show (`snowfallRuns`).

## Avalanche

- `avalanche.ts` reads the EAWS bulletins (#185, ADR 0004: CAAML v6, `parseBulletins`) into each spot's level per day.
  - `readingFor`: the bulletin naming its exact micro-region (#31), valid at that day's midday, the highest rating between its base and top, 'unknown' without a rating; and the bulletin's avalanche problems that reach those heights, one per kind, aspects and bands merged (#186).
  - The collector fetches them each run (today's and tomorrow's file per feed) and passes them to scoring (`picks(…, { avalanche })`) and the run's optional `avalanche`.
  - A day after the run's own without a reading (tomorrow only when today's was read, as a failed fetch looks the same) is still 'unknown', but its bulletin isn't out yet (`bulletinNotOutYet`, #206).
  - For such a day: no "bulletin not loaded" penalty in split and dog, and the note says so, which the phone page's chip follows (`isNotOutYetNote`).
  - A day whose bulletin is out but no band reaching the spot gives a level (EAWS "no rating", text only: the reading's `noLevel`, the day's `avalancheNoLevel`, #222) takes no penalty either, and its note says so; the chip follows (`isNoLevelNote`). A partly rated bulletin (a rated band and an unrated one reaching the spot, #188) stays "not available", with the penalty.
  - A spot with no bulletin region (avalanche null) gets no penalty in split and dog either, only the note; the penalty is for a bulletin that's expected and missing (#213).
  - The phone page links the EAWS map (`bulletinLink` in `web/visuals.ts`) on the avalanche line of any 'unknown' level; the reason itself stays plain text.
  - `serve.ts` passes a user each named spot's bulletin end, whether it has passed and its problems (`servedBulletins`, #186; the phone page draws them with `problemRow` in `web/visuals.ts`).
  - `expiredWords` marks a level past it, the same on the phone page, in the menu bar (which checks the end against its own clock too) and in alerts.
  - A bulletin whose rated bands, in metres, leave part of the spot's base–top unrated gets the reading's `rated` (#231, ADR 0016: the highest level, the union of the bounds; never from a "treeline" band), passed to the view by `servedBulletins`; `level` and `noLevel` don't read it. `bandWords` says it next to the avalanche line, on the phone page and in the menu bar, alongside the marks above; it no longer adds our base's "no snow" (ADR 0017).
- `avalanche-alerts.ts` decides when a watched spot's danger rises to the bar (#187), sent first by `src/worker/alerts.ts`.

## Alerts

- `alerts.ts` decides which picks are worth a message.
- The snowfall heads-up is in `snow-alerts.ts`, plan ahead's in `plan-ahead.ts` and the avalanche alerts in `avalanche-alerts.ts` (above).

## Scoring

- Each mode scores in its own file in `scoring/`: `lift.ts`, `splitboard.ts`, `dog.ts`, and `piste.ts` (#106, for sunny groomed-run days, which reads the side's snowpack for a frozen night before a sunny day, #138). `POWDER_MODES` are the other three.
- `withOurSplit` in `picks/days.ts` splits each model's precipitation into snow and rain at the summit by its freezing level, before anything reads them (`split`, #122, ADR 0014); at the base without `dropColdRain` (#231).
- `withStandIns` in `scoring/day.ts` keeps ICON-EU only where ICON-D2 has no value (`standIns`, #114), so the two never count together.
- What's open (#252, ADR 0018): lift powder is out without a top lift running (with top lifts known; else only without any lift running) and gets `lift.untrackedBonus` for untracked snow on a snowy day; piste is out when the resort is closed or no lift runs, and its size is the km open. Neither is a fact, so both can be near misses. Splitboard and dog don't read it.
- The sun is the share of each hour in sun (#264), not total cloud, which counts valley fog under the summit and thin high cloud: `sunShare` in `scoring/day.ts`, each model's `sunshine_duration` through `sunSharePct` in `units.ts`, blended, and 100 − the blended cloud in an hour no model has it for. `bestWindow` takes the stretch with the most sun; dog (its sun rule, `dog.gates.minSunPct`), splitboard and piste score their sun on it, lift and piste their light (`visibilityWords` in `scoring/parts.ts`). With enough sun over a sea of low cloud (`sky`, `isAboveClouds`) every mode adds "above the clouds", 0 points. The snowpack's sun warming stays on total cloud.
- Piste skips the depth check (resorts make their own snow) and checks the sun instead: `sunConfidence` in `scoring/parts.ts`, how far apart the models' sun share is over the sunniest stretch (`modelSunPct` on the window from `bestWindow`, #140, #264).
- For the other modes the depth check in `scoring/parts.ts` trusts the models in `confidence.depthTrusted`:
  - ICON-D2, or ICON-EU outside its area, and KNMI, whose depth comes in its own request (`picksDepthQuery`, merged per spot by `mergeSeries`, #119).
  - Confidence is the worse of how well our snowpack agrees with their mean and how well they agree with each other; the other models can only cap it at medium (#99).
  - Where a station anchors the top (#234), ours being off the models doesn't lower it, with or without trusted depths; the models' own spread still does.
- `withoutIgnoredDepths` leaves out a model's depth on ground it can't be read for (`depth.ignoreOn`: KNMI on glaciers).
- `scoring/side.ts` names the side when it changes the surface (#68).

## The snowpack (`snowpack/`)

- Built per side a spot is ridden on (`exposure` in `config/spots.json`); ranking keeps each spot's best side.
- `sun.ts` works out the sun on that slope from the place, the time and the cloud cover, and the walk adds its warmth to the surface.
- `buildSnowpack` takes an optional anchor (#234, ADR 0017): at its hour the walk (`anchorTo` in `walk.ts`) keeps the layers still fresh, turns the rest into one old layer holding the measured depth less theirs (never below 0, at the old snow's density, through `snow-cm.ts`), keeps the crust, thaw and rain-on-snow hours, then runs on; an hour outside the walk is ignored.

## `src/core/picks/`

The local pipeline: real data → per-spot days → scores → the text report.

- `report.ts` words the report and holds the day's lists shared with `serve.ts`: `nearMisses` (#54) and `nearbyPicks` (#248), the best spots within `nearby.maxDriveHours` of the home base that aren't top picks and aren't out, only when a top pick is farther.

## `src/core/tours/`

One spot's tours file (#337, ADR 0024): modelled loops, ways down and steep slopes from Copernicus GLO-30 heights and OpenStreetMap, as one GeoJSON file. No I/O and no Node: the command line fetches the tiles and Overpass, passes Node's inflate, and writes the file. The settings are `DEFAULT_TOURS` from `config/tours.json`.

- `types.ts` holds the shapes the modules share: a height `Raster`, a `Box`, OpenStreetMap's elements as Overpass gives them (`OsmElement`), and the `MODES`, split and lift.
- `settings.ts` is the model's settings (`ToursSettings`, `DEFAULT_TOURS`, checked against `config/tours.json` at compile time and its schema in the tests) and `settingsHash`, the settings' fingerprint in each file's header.
- `geotiff.ts` reads a Copernicus height tile's bytes (`readGeoTiff`: a classic TIFF's first image, float32, tiled or in strips, uncompressed or deflate, predictor 1 or 3) with the inflate it's given.
- `grid.ts` is the grid the model runs on: `areaBox` (`areaKm` out from the spot each way, 8 km), `tilesFor` (the 1° tiles a box touches), `mosaic` (one grid from them, refusing a missing tile), `terrainOf` (cell size in metres, Horn's slope), `aspectDeg`, `heightAt`, and the cell helpers.
- `heap.ts` is the searches' min-heap of cells, 64-bit costs (the prototype found 32-bit rounding skipped cells).
- `osm-query.ts` is the model's one Overpass query (`toursQuery`): every OpenStreetMap input of the model and the map layers over the spot's area, `out geom`; part of the model, so a change to it rebuilds every spot's file; `src/cli/tours-fetch.ts` sends it.
- `osm.ts` reads OpenStreetMap's elements: their lines and rings (relations' members joined by `joinRings`), and what each is by its tags (forest, a trail, a road, an old piste, a lift, a car park, a hut, a shelter, a park zone, a trail's colour), shared by the masks and the file's layers.
- `masks.ts` draws OpenStreetMap onto the grid (`buildMasks`): cover (forest, dwarf pine, village), cliffs, mapped lines by kind (`TRAIL`), roads, trail colours and corridors (open cells hemmed in by forest). The model's inputs only: forest and meadows never go into the file.
- `cover.ts` is how a run rides each cell (`coverOf`): how much it likes it and the friction, with the dwarf pine buried by `snowCm`.
- `way-out.ts` decides where a run may end, per mode (`wayOutCells`, from `effortOut`: the least climbing and flat walking along mapped lines to a road, village or piste).
- `starts.ts` seeds the runs (`startCells`: peaks, lift tops, huts, shelters, every few high cells, ridge lines, either side of marked trails high up) with a seeded random (`seededRandom`), so the same data draws the same lines.
- `runs.ts` runs the ways down (`runDown`): runs carry speed under friction, in rounds leaning to earlier runs' marks; the last round's kept runs (cut at their last way out, dropping at least `keepMinDropM`), and how many took each cell and step.
- `down-lines.ts` turns the runs into the massif's ways down (`downLines`: busy cells chained, split where the count jumps, thin short chains dropped) and gives each its `top` (`withTops`: the named peak most of its runs started nearest).
- `ways-up.ts` is the skin track (`upCost`, `waysUp`, `traceUp`): switchbacks and climbing cost, ski-touring routes, trails and forest roads are cheaper, forest and dwarf pine dearer, slopes over 30° avoided.
- `bases.ts` finds the bases: car parks below 1,100 m (`carParks`), those within 400 m of a seed one base at their centroid (`splitBases`, `mergeNear`: seeds by OSM id, no chaining), and lift systems (`liftsOf`, `liftBases`), lifts chained top to bottom or sharing a bottom station.
- `ride-out.ts` is the ride-out back to a base (`rideOut`, `traceOut`): the least climbing and flat walking along mapped lines, capped per mode.
- `cut-back.ts` cuts runs back to a way home (`cutToWayHome`, #373): one ride-out search from every base at once; a run whose end has none within the mode's limit ends at the lowest cell it passed that has one, if it still drops `keepMinDropM` over `keepMinCells`; only the cut runs are returned.
- `run-groups.ts` groups a base's runs by their way down (`groupsByWay`, #373, #382), in both of `findLoops`' passes: the 4×4-cell blocks each crosses, seeds busiest blocks first, a run joining at 40% of the smaller one's blocks shared; a group after the biggest needs max(`groupMinShare` 15% of the runs, `groupMinRuns` 100), else it joins the biggest.
- `loops.ts` finds each base's loops (`findLoops`): a kept run belongs to the base with the cheapest way up plus ride-out; a base's runs are grouped by `groupsByWay`, a loop per way down (#382); split loops start at least `minTopShare` of the way up; a loop whose descent drops less than `minDescentDropM` (100 m: its runs only meet near the ride-out) isn't kept (#349); the loop's lines, its descent (`mainDescent`), its one way up (the cheapest track from the base, or a lift's top station, to where the descent starts), its ride-out, its busiest top. A loop with half its descent within 150 m (`copyMaxSharedShare`, `copySharedM`) of a busier loop's of the same base and mode is a near-copy, dropped; other bases' loops are never compared. Then, in both modes, the runs cut back to a way home (`cutToWayHome`) make extra loops alone, grouped the same way (#373): each needs 100 runs, and a near-copy of any first loop is dropped; the first loops never change.
- `merge-loop.ts` draws a loop's descent as one line (`mainDescent`): each 15 m band's centre of its lines, weighted by runs, near the band above, smoothed, ending where the ride-out starts.
- `beside.ts` cuts a way up into pieces (`besidePieces`), `beside` where it stays within 25 m of the ride-out or the descent for at least 50 m.
- `grade.ts` is a line's own grade per point (`grades`: the height lost over ± 4 points of 10 m, about 90 m).
- `track.ts` turns a modelled line into what the file carries (`trackOf`, `finishTrack`): points every 10 m with heights and grades, simplified to 5 m with both ends kept, rounded.
- `geometry.ts` holds the line maths: metres between points, Chaikin smoothing, densifying, Douglas–Peucker in metres that never drops a line, distance to a line, rounding.
- `steep.ts` draws the steep slopes (`steepPolygons`): cells over 30, 35 and 40°, closed by one cell (`closeMask`), outlined with their holes (`traceRings`, `polygonsOf`), smoothed (`smoothRing`: midpoints, then 3 Chaikin passes); nothing dropped, a lone cell kept.
- `facts.ts` is a loop's facts: its top's name (`nameNear`), the steepest terrain under it, the sides it faces (`aspects`), the park zones it crosses with their dog rules from `config/dog-rules.json` (`zonesCrossed`), and its avalanche region (`avalancheOf`: `regionAt` at its top when the region files are given, else the spot's own).
- `osm-layers.ts` is OpenStreetMap's layers in the file (`osmLayers`): lifts, pistes, ski-touring routes, trails (paths, tracks, hiking routes in their colour), named peaks, huts and park zones (`parkZones`: only those with rules, by `parkZoneRule` in `osm.ts`, each with `protection_title` and its `rule`), credited to OpenStreetMap.
- `model.ts` runs the model for one spot (`runModel`): masks, runs per mode, loops per mode's bases, the ways down from split's runs.
- `area-mask.ts` holds the ski area's cell masks on the grid (`CellMask`): a disk round a point (`markDisk`), a strip along a line (`markStrip`), a mask grown by some metres (`grownMask`), and whether a point, line or ring touches one (`inMask`, `nearMask`, `lineTouches`, `ringTouches`).
- `area-start.ts` is where the spot's own ski area starts (`areaStart`, #350): a lift spot's lift top rising 100 m+ nearest its `topElevationM`, else its point at its top (`pointAtTop`), else the OSM peak at that height, else the point.
- `area-lifts.ts` is the lift area (`liftArea`): heights filled (`filledHeights`), D8 flow turned round (`drainage`), lifts near the start seeding it and lifts reaching into it rising 100 m+ joining, each with the faces draining to its bottom within `capM` of its line (`drainToLift`).
- `area-loops.ts` picks the loops that belong (`loopsInArea`, from each loop's `loopShape`): lift loops from a joined lift's bottom (any of their base's stations: a base of several lifts sits at the lowest one's bottom, #374), split loops from a car park by the lift area, through it or (village spots) near the village, summit tours (`summitTours`) from the start or one of the spot's extra tops (`tourTops`, #372), each adding a strip round its lines.
- `area-keep.ts` is what the file keeps (`keepInArea`): the area with its margin (`withMargin`), whole features touching it, peaks and huts near it, and the heat off the pistes (`pisteMask`) and the flat (`heatPieces`).
- `tours-file.ts` assembles the file (`buildToursFile`, `assembleToursFile`): the `meta` header (spot, built, OSM date, method, settings hash, sources, attribution, "modelled from terrain, not ridden tracks"), then the spot's own ski area (#350, the `area-*` modules): per kept loop, numbered from 0, its `base`, `loop-main` with the facts, `loop-out` and its one way up as `loop-up` pieces, then the `down` lines, the `steep` classes and the OSM layers touching the area; a spot without a loop in its area gets no base or loop layers. `TOURS_LAYERS` are the names the spot page reads.
- `validate.ts` is the check before a file is written (`validateToursFile`): the header whole, known layers each with a source and the right geometry, every coordinate a real place, a height and a grade per point on the modelled tracks. By hand: ajv stays a dev dependency.

Next to the folder, not in it (a change there rebuilds no spot): `tours-builds.ts` is the shape of `config/tours-builds.json` (#353, ADR 0025), each spot's live build in R2 (`ToursBuild`, `ToursBuilds`, `TOURS_BUILD_FIELDS`, checked against its schema in the tests), `buildKey` (`builds/<run>/<id>.json`, the one place the key is made), `RUN_ID` and `liveBuild` (a spot's own entry, never an inherited name); `npm run tours-manifest` writes the manifest, the Worker reads it.
