# 0024. Tours: modelled loops per spot, on a MapLibre map

- Status: Accepted
- Date: 2026-12-25

## Context
Spots say where and when the snow is good, not where to go once there (#334). Mapped ski-touring routes (`piste:type=skitour`) exist near 9 of our 23 spots, all in Krkonoše, the Tatras, Stubai and Krippenstein; Beskidy, Gorce, Jeseníky, Orlické hory, Śnieżnik and Chopok have none. Strava's heatmap can be linked to; its data can't be used.

The prototype (#335, findings in its comment) worked out ways up and down from terrain at Szrenica and Pilsko. The owner checked them against the lines they ride: Szrenica looked realistic, and at Pilsko, with no mapped route at all, it drew the owner's own lines and both of their usual loops from Góra Pięciu Kopców. A side-by-side test of Leaflet and MapLibre showed both views are needed: a 2D topo map (forest, meadows, huts, lifts, trails) for the overview, and 3D terrain for judging whether a line down works.

## Decision
- **A tour is a loop from one base back to it.** Split mode: a car park below 1,100 m, skin up, one long descent, ride out to the same car (at most 60 m of climbing or flat walking); a loop starts at least 60% of the way up from the car to that car park's highest start, so no short laps. Lift mode: a lift system (lifts chained top to bottom), at most 300 m of hiking above its top station, ride out to a bottom station (at most 40 m). Each tour has its base, top, gain, length, steepest part, aspects, avalanche region, the park zones it crosses and their dog rules; it belongs to the spot whose area holds its base.
- **The model:** runs start from peaks, ridges, lift tops, huts and ridge trails and go downhill under friction (snow, forest, dense trees, unburied dwarf pine), in rounds that lean towards earlier runs' marks; runs dropping at least 80 m are kept, and a ride-out search decides which make a loop for which base. Ways up prefer ski-touring routes, then trails and forest roads, and avoid forest, dwarf pine and slopes over 30°. Settings live in `config/tours.json`; the code follows ADR 0011. A line's width is how many runs took it; every map says "modelled from terrain, not ridden tracks".
- **Sources:** OpenStreetMap (ODbL) for trails, roads, pistes, lifts, car parks, huts, forest and park zones; Copernicus GLO-30 heights everywhere; GUGiK heights and tree heights (room between trees) on the Polish side. Czech ČÚZK data only after a licence check and the owner's yes. Each is credited where it's shown.
- **Built once per spot, served static:** a GitHub Action (as ADR 0012) builds one simplified GeoJSON file per spot when a spot is added, or the model, its settings or `config/dog-rules.json` change, and by hand to pick up OpenStreetMap changes; each file records the date of its OSM data. About 0.2–0.7 MB gzipped. No scheduled runs, KV writes or D1 queries.
- **The map: MapLibre GL, one map with three views** on the spot page: **Map** (2D, north up, topo tiles under our lines), **3D** (vector base with terrain; we draw OSM's lifts, pistes, trails, peaks and huts, which the base style leaves out) and **3D topo** (the topo tiles draped on the terrain). 3D faces the descent from below. Lines: dashed = going up, solid = ridden (descent dark green, ride-out light green).
- **Base maps:** topo tiles straight from OpenTopoMap (CC BY-SA 3.0; "Kartendaten: © OpenStreetMap-Mitwirkende, SRTM | Kartendarstellung: © OpenTopoMap (CC-BY-SA)" clearly visible); their rules allow app use without a guarantee and warn only against overloading the server, so the owner sends them a short note, and nothing bulk-downloads their tiles. Vector base from OpenFreeMap; terrain from the AWS Terrain Tiles (Mapzen terrarium), credited. If OpenTopoMap is too slow or powdog grows, we render our own topo tiles per spot in the Action with their published style (same licence and credit): a new record then.
- **Park zones** are drawn hatched, never hidden (Krkonoše's quiet zone is tagged `protection_title=Klidová zóna národního parku`). Tours show only to signed-in users for now, like the spot page.
- **Safety:** slopes over 30°, 35° and 40° are always drawn, with the day's avalanche level for the region; never hidden or softened. An expired or missing bulletin is shown as such (grey and labelled, as ADR 0012), never as today's level.
- **Dependencies:** MapLibre GL (map library, in the page). No height-file library: a small GeoTIFF reader on Node's zlib does.

## Consequences
- Spots without mapped routes get lines too, labelled as the model's, not ridden tracks.
- Polish spots get measured room between trees; elsewhere forest comes only from OSM, so some open slopes ride like forest (59% of Pilsko above 1,350 m is mapped as forest).
- Lines near a border can run into another country; borders aren't marked yet.
- The page depends on three free tile services we don't run: our layers go on as soon as the style is ready (not on `load`, which waits for every tile), our layer ids are prefixed so they can't clash with the base style's, and a failed base map says so instead of staying blank.
- The page's Content-Security-Policy opens up for the map: `connect-src` adds the OpenTopoMap, OpenFreeMap (style, tiles, glyphs, sprites) and AWS terrain hosts, `img-src` the same, and `worker-src blob:` for MapLibre's workers. The MapLibre bundle is served from our own origin (`script-src 'self'` or its hash), not from a public script host. Signed-in users' browsers now contact these three services, which see their IP address and the area they look at; this is accepted.
- MapLibre with 3D terrain is heavy on old phones: one map per page, one spot's lines.
- The prototype code isn't kept; #337 rewrites it in `src/` with tests.
