# 0024. Tours: modelled loops per spot, on a MapLibre map

- Status: Accepted; where the files are kept and how they're served is superseded by [0025](0025-tours-builds-in-r2.md)
- Date: 2026-12-25

## Context
Spots say where and when the snow is good, not where to go once there (#334). Mapped ski-touring routes (`piste:type=skitour`) exist near 9 of our 23 spots, all in Krkonoše, the Tatras, Stubai and Krippenstein; Beskidy, Gorce, Jeseníky, Orlické hory, Śnieżnik and Chopok have none. Strava's heatmap can be linked to; its data can't be used.

The prototype (#335, findings in its comment) worked out ways up and down from terrain at Szrenica and Pilsko. The owner checked them against the lines they ride: Szrenica looked realistic, and at Pilsko, with no mapped route at all, it drew the owner's own lines and both of their usual loops from Góra Pięciu Kopców. A side-by-side test of Leaflet and MapLibre showed both views are needed: a 2D topo map (forest, meadows, huts, lifts, trails) for the overview, and 3D terrain for judging whether a line down works.

## Decision
- **A tour is a loop from one base back to it.** Split mode: a car park below 1,100 m, skin up, one long descent, ride out to the same car (at most 60 m of climbing or flat walking); a loop starts at least 60% of the way up from the car to that car park's highest start, so no short laps. Lift mode: a lift system (lifts chained top to bottom), at most 300 m of hiking above its top station, ride out to a bottom station (at most 40 m). Each tour has its base, top, gain, length, steepest part, aspects, avalanche region, the park zones it crosses and their dog rules; it belongs to the spot whose area holds its base.
- **The model:** runs start from peaks, ridges, huts and ridge trails, and in lift mode lift tops (#424); the massif's ways down also take runs from lift tops, drawn apart from split's runs so lifts never move split loops; each start and run draws its own random stream, so one change doesn't reshuffle the rest; runs go downhill under friction (snow, forest, dense trees, unburied dwarf pine), in rounds that lean towards earlier runs' marks; runs dropping at least 80 m are kept, and a ride-out search decides which make a loop for which base. Ways up prefer ski-touring routes, then trails and forest roads, and avoid forest, dwarf pine and slopes over 30°. Settings live in `config/tours.json`; the code follows ADR 0011. A line's width is how many runs took it; every map says "modelled from terrain, not ridden tracks".
- **Sources:** OpenStreetMap (ODbL) for trails, roads, pistes, lifts, car parks, huts, forest and park zones; Copernicus GLO-30 heights everywhere; GUGiK heights and tree heights (room between trees) on the Polish side. Czech ČÚZK data only after a licence check and the owner's yes. Each is credited where it's shown.
- **Built once per spot, served static:** a GitHub Action (as ADR 0012) builds one simplified GeoJSON file per spot when a spot is added, or the model, its settings or `config/dog-rules.json` change, and by hand to pick up OpenStreetMap changes; each file records the date of its OSM data. Each file holds only the spot's own ski area (see the amendment below). No scheduled runs, KV writes or D1 queries. The files are kept in R2 and served from there by a reviewed manifest, not committed: [ADR 0025](0025-tours-builds-in-r2.md).
- **The map: MapLibre GL, one map with three views** on the spot page: **Map** (2D, north up, topo tiles under our lines), **3D** (vector base with terrain; we draw OSM's lifts, pistes, trails, peaks and huts, which the base style leaves out) and **3D topo** (the topo tiles draped on the terrain). 3D faces the descent from below when a loop is picked (#434). Lines: dashed = going up, solid = ridden (descent dark green, ride-out light green).
- **Base maps:** topo tiles straight from OpenTopoMap (CC BY-SA 3.0; "Kartendaten: © OpenStreetMap-Mitwirkende, SRTM | Kartendarstellung: © OpenTopoMap (CC-BY-SA)" clearly visible); their rules allow app use without a guarantee and warn only against overloading the server, so the owner sends them a short note, and nothing bulk-downloads their tiles. Vector base from OpenFreeMap; terrain from the AWS Terrain Tiles (Mapzen terrarium), credited. If OpenTopoMap is too slow or powdog grows, we render our own topo tiles per spot in the Action with their published style (same licence and credit): a new record then.
- **Park zones** are drawn hatched, never hidden (Krkonoše's quiet zone is tagged `protection_title=Klidová zóna národního parku`). Tours show only to signed-in users for now, like the spot page.
- **Safety:** slopes over 30°, 35° and 40° are always drawn, with the day's avalanche level for the region; never hidden or softened. An expired or missing bulletin is shown as such (grey and labelled, as ADR 0012), never as today's level.
- **Dependencies:** MapLibre GL (map library, in the page). No height-file library: a small GeoTIFF reader on Node's zlib does.

## Consequences
- Spots without mapped routes get lines too, labelled as the model's, not ridden tracks.
- Polish spots get measured room between trees; elsewhere forest comes only from OSM, so some open slopes ride like forest (59% of Pilsko above 1,350 m is mapped as forest).
- Lines near a border can run into another country; borders aren't marked yet.
- The page depends on three free tile services we don't run: our layers go on as soon as the style is ready (not on `load`, which waits for every tile), our layer ids are prefixed so they can't clash with the base style's, and a failed base map says so instead of staying blank.
- The page's Content-Security-Policy opens up for the map: `connect-src` adds the OpenTopoMap, OpenFreeMap (style, tiles, glyphs, sprites) and AWS terrain hosts, `img-src` the same plus `data: blob:` (MapLibre decodes images from blob URLs), and `worker-src blob:` for MapLibre's workers. The MapLibre bundle and its stylesheet are served from our own origin (`script-src 'self'` or its hash, `style-src 'self'`), not from a public script host. Signed-in users' browsers now contact these three services, which see their IP address and the area they look at; this is accepted.
- MapLibre with 3D terrain is heavy on old phones: one map per page, one spot's lines.
- The prototype code isn't kept; #337 rewrites it in `src/` with tests.

## Amendment (#350)
The first files from #337 were about 10× the size planned: 138 MB raw and 8.7 MB Brotli for the 23 spots. Most of it was the heat (`down`, 45%) and the candidate runs (`runs`, 39%), and each spot's fixed box took in neighbouring hills and other spots' ski areas (Czarna Góra held Śnieżnik, Kitzsteinhorn the whole Kaprun valley). So each file now keeps only the spot's own ski area; on all 23 spots the prototype of the rule came to 18 MB raw and 1.4 MB Brotli. Its numbers are settings in `config/tours.json` (`area`, `heat`); method `tours-2`.

- **Start:** a lift spot starts at the top of a lift rising at least 100 m within 4 km of its point, the one whose top is closest to its `topElevationM`; otherwise at its point when that lies within 150 m of that height, else at the OSM peak at that height ± 30 m nearest it, else at the point.
- **Lift area:** lifts with a top within 1.5 km of the start seed it, then any lift with its bottom or top in it joins, if it rises at least 100 m. Each brings the faces draining (D8 on filled heights) into a 250 m disk round its bottom station, only those within 1.5 km of its line.
- **Loops, by where they start:** lift loops from a joined lift's bottom; split loops from a car park within 300 m of the lift area (whole), or whose way up enters it (their descent only); summit tours, whose top is within 1.5 km of the start (descent only); for a village spot (its point isn't its top), tours from car parks within 1.5 km of it, whatever top they climb; with no summit tour and no lift at the start, tours whose descent passes within 1 km of its point. Each adds a 300 m strip round its lines; one step, no chaining. Kept loops are numbered from 0.
- **Margin and whole features:** the area grows by 500 m, and as much round each piste and lift touching it. A line, steep patch or park zone touching it is kept whole, past its edge too (and a park zone a kept loop crosses); peaks and huts within 500 m.
- **Heat:** none within 40 m of a mapped piste, nor on ground under 10° (valley floors where the descents meet). Loops and ride-outs are kept whole.
- **No `runs` layer:** only the final loops are drawn.
- **Box:** 8 km out from the spot each way (was 6), so the features kept whole aren't cut at its edge.
- A spot whose area holds nothing (a hala few of the model's tours pass) gets a valid file with no loops and no heat.

## Amendment (#338)
Views: **Simple** (default: OpenFreeMap vector base with its ground colours toned to one neutral, light relief, grey lifts, peak names), **Topo** (OpenTopoMap raster) and **3D** (the simple map on AWS terrain). The descent is one line coloured by its own grade (one green ramp, steeper darker), the ride-out its own pale green line, the way up ink dashed; the whole spot is a green heat of the ways down, the main lines a switch. MapLibre and its stylesheet are a committed copy served from `/vendor/` (public, like `brand/`), pinned and checked against the installed package. The file is fetched by the browser on demand; the Worker never parses it.

- **MapLibre GL 6 is ES modules only:** the copy in `docs/vendor/maplibre-gl/` is `maplibre-gl.mjs`, `maplibre-gl-worker.mjs`, `maplibre-gl.css` and `LICENSE.txt`. Our map script is a module at `/app/tours-map.js` (`<script type="module" src>`), which imports `/vendor/maplibre-gl/maplibre-gl.mjs` on the tap; MapLibre starts its worker from `maplibre-gl-worker.mjs` beside it. So the spot page's policy is `script-src 'self'` plus the home script's hash, and `worker-src 'self' blob:`.
- **Loads on tap:** the card shows the loop count from `config/tours-builds.json` and a button; the file, MapLibre and the tiles load only then. A spot without a live build says "No tours map for this spot yet", with no button.
- **The policy opens on the spot page only,** for exactly OpenFreeMap (`tiles.openfreemap.org`: style, tiles, glyphs, sprites), OpenTopoMap's `a`, `b` and `c` tile hosts and AWS's `s3.amazonaws.com/elevation-tiles-prod/`.
- **A loop's avalanche level** is the spot's own region's level for the first day the spot page shows (today; in the evening, when the scores start tomorrow, tomorrow's with its day named, #436), as the page shows it (grey and labelled when its bulletin has ended or the run is out of date); a loop in another region gets that region's name and a link to the bulletins, never another region's level.

## Amendment (#373)
A run was kept down to its last way out, so runs that crossed a trail and went on into a valley with no way home belonged to no loop (Pilsko's descent east of Solisko). A rider stops where they can still get back to the car.

- **A run with no way home ends where it still had one:** in both modes, a run whose end has no ride-out to any base within the mode's limit is cut back to the lowest cell it passed that has one, if it still drops enough (`runs.keepMinDropM`, `runs.keepMinCells`).
- **Such runs make extra loops of their own,** per base grouped by their way down (the 4×4-cell blocks they cross, 40% shared); a second group at a base needs 15% of its cut runs, and every extra loop at least 100 runs.
- **Today's loops are unchanged:** they're built first, as before, and the cut runs never join them (mixing them in changed existing loops: Śnieżka lost two).
- **Near-copies are dropped:** an extra loop with half or more of its descent within 150 m of a first loop's is that loop cut shorter.
- The numbers are settings in `config/tours.json` (`loops`). A height-noise allowance on the ride-out was tried and rejected: it reshuffled other spots without addressing the cause.

## Amendment (#382)
A car park or lift system made one loop of all its runs, so a second way down from the same base was lost or drawn as part of the busiest one.

- **The first pass groups each base's runs by their way down too,** with the same grouping and floors as the extra loops (4×4-cell blocks, 40% shared; a second group needs max(15% of the base's runs, 100), else its runs join the biggest). Each group is a loop, in both modes.
- **A near-copy of a busier loop of the same base and mode is dropped** (half or more of its descent within 150 m of that loop's). Loops of different car parks are never compared here: they're different trips. Choosing between a pin's loops is #383; until then a pin picks its busiest loop. A dropped near-copy's runs aren't added to the busier loop's count: its lines and heat are drawn from its own runs only, and a count that included runs it doesn't draw would disagree with the map.
- **Run counts shrink, routes stay:** a loop counts only its own way down's runs, and runs from other tops that formed a group of their own outside the spot's area are dropped by the area rule. A rebuild of every spot lost none of today's routes.
- The extra loops (#373) are unchanged: each needs 100 runs and is dropped as a near-copy of any first loop.
- The settings serve both passes now and are renamed: `extraMinShare` → `groupMinShare`, `extraMinRuns` → `groupMinRuns`, `extraMaxSharedShare` → `copyMaxSharedShare`, `extraSharedM` → `copySharedM`. Their values are unchanged.

## Amendment (#384)
A loop is named after its top and the side it goes down, "Szrenica N" (N, E, S or W, the nearest to the bearing from the descent's first point to its last; "1362 m N" when no place is near its top); where loops of a spot's file would share a name, all of them are numbered, 1 = most runs. The map shows the name and the top's height. The top is where the drawn descent starts (#398), so its height, the climb and the name describe the line on the map. A top is named after a peak, else a hut, else a lift's top ("top of <the lift's name>") within 500 m, the nearest of the best kind; never after a tag's value (#345).

## Amendment (#380)
The topo tiles on the terrain, which the #338 amendment left out. The 3D button becomes a **toggle over either base**: Simple or Topo, each flat or in 3D, so the views are simple, topo, 3d (Simple in 3D) and **3d-topo**. Switching the base keeps 3D as it is; toggling 3D keeps the base.

- **3D topo draws the tiles as Topo does:** the same OpenTopoMap raster, its zoom limit (17) and its credit, with no hillshade and the ground not toned (the tiles are the relief). No prefetching, so OpenTopoMap's load grows only by what the tilted view asks for. Our lines go on top as in Topo, and, when a loop is picked, the camera faces its descent from below as in 3D.
- **Switching between Topo and 3D topo keeps the style** (it's the same), so only the terrain and the camera change.

## Amendment (#434)
A view switch keeps the map where it is: the same place, zoom and rotation. Simple and Topo also keep the tilt; 3D on only tilts the map (to the 3D angle, the loop's when one is picked) and 3D off only flattens it. Facing the descent from below, in the 3D lines above, happens when a loop is picked, not when 3D is switched on. Opening the map and picking a loop frame as before. A base style may carry a start position of its own, so the camera is saved before the style is replaced and put back when it has loaded.

## Amendment (#426)
A loop is named after its top, its bottom and the side it goes down, "Szrenica – Jakuszyce W", and the name stays between rebuilds. #432 measured it: of the loops that kept their line between two one-seed builds (seven spots), only 48% kept their name; 24% changed only the number (numbered by runs, which change from build to build) and about a quarter their top (the place nearest the descent's very first point, which moves tens of metres and flips between neighbours).

- **The top** is named from the descent's first 300 m (`facts.topSpanM`), not its first point: a peak, else a hut, else a lift's top within 700 m (`facts.topNameWithinM`, was 500) of any point along it, the highest of the best kind by the terrain's height at the place (a tie: the nearer, then by name), not the nearest: the nearest flips between neighbours as the start moves, the highest doesn't. Without one, its height as before; the `top`'s height stays the descent's first point's.
- **The bottom** is the nearest named settlement (a village, hamlet, locality or lone dwelling) or hut within 1.5 km of the loop's base (`facts.bottomNameWithinM`); else, for a car park, the first of the base's car parks with a name, in the base's own order (not the busiest, which follows the runs); else none, and the name is "top side" as before. A lift loop's bottom is never its lifts' names. The Overpass query gets one line for named settlements, which also brings the ridge's named localities it fetched before. The base's pin keeps its own name.
- **Twins by their valley:** where two or more of a file's loops share the whole name, each gets " via <stream>", the named stream or river (already in the query) nearest the point halfway along its descent, within 300 m (`facts.viaWithinM`). A loop whose name no other has never gets one.
- **Numbers** only where names still clash after that (no stream, or the same one): those loops keep their name without the stream and are numbered by where the descent starts, west to east (a tie north to south), not by runs.
- **Measured:** the first two rules (top along the span, bottom, numbers by position) took the names kept from 48% to 58% over three one-seed builds of seven spots; the highest top and the streams followed.
- **The side** is unchanged.
- **On the map** a long name is cut with an ellipsis in the list and a pin's chooser, and shown whole in the loop's details and the GPX.
