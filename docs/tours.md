# The tours map and model

## The tours files

Each spot's tours file, `<spot id>.json`, holds its modelled tours ([ADR 0024](adr/0024-tours-modelled-loops.md)): loops, ways down and steep slopes worked out from the terrain, not ridden tracks, with OpenStreetMap's lifts, pistes and trails.

### Licence

The files are derived from OpenStreetMap, so they are under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Each file's header credits OpenStreetMap and Copernicus. The code stays under the MIT licence.

### Where they live

The files aren't in git ([ADR 0025](adr/0025-tours-builds-in-r2.md)). The tours workflow (`.github/workflows/tours.yml`) rebuilds them when the catalogue, the model or the dog rules change. It uploads them to the R2 bucket `powdog-tours` and opens a pull request with only `config/tours-builds.json`, the manifest naming each spot's live build, `config/tours-names.json`, each live loop's name and line (#443: a loop whose line comes back in the next build keeps its name, so its diff shows every renamed loop), and a table of what changed. Merging it and deploying makes them live at `/app/tours/<spot id>.json`, for signed-in users.

The R2 bucket, its token and the Actions secrets are set up once: see [The tours files (R2)](self-hosting.md#13-the-tours-files-r2) in the self-hosting guide.

On the phone, the map is on each spot's page: see [The tours map on a spot](app.md#the-tours-map-on-a-spot).

### Taking a tour along (GPX)

A picked loop on the map has **⤓ GPX** (#339). The file is made in the browser from the loaded tours file, so nothing more is fetched. It is GPX 1.1 with one track of one segment: the way up, the descent and the ride-out, joined in that order, each point with its height, and two waypoints, the start and the top. Its description says it is modelled from terrain, not ridden tracks, with the date the tours file was built. One segment is what Garmin Connect imports reliably as a Course.

The loop's **⌚ to your watch** link opens this section. To get the file onto a Garmin watch, any one of:

- **Phone:** open the downloaded file from Files (Downloads), share it to Garmin Connect, then Course, then Send to device. On the watch: Navigation, then Courses.
- **Computer:** at connect.garmin.com, Training & Planning, then Courses, then Import, pick the file, then Send to device.
- **USB:** connect the watch and copy the `.gpx` into its `GARMIN/NewFiles` folder.

**Mapy.cz and Strava:** import the file as a route or track.

Under the loop's facts is its height profile: height over distance, the way up dashed, steep stretches (where the line runs over the terrain's steep slopes of 30°, 35° or 40°, the same as the map's, not the line's own lower grade) as bands in the safety colours next to the day's avalanche level, and the climb, length and steepest. The steepest is the terrain's slope under the descent held over at least 60 m of it, not a single steep spot beside the line, never less than the line's own steepest grade, and never less than the steepest class (30°, 35° or 40°) the terrain reaches anywhere under the descent (#346); it is never shown below a steep band the way crosses. The climb, length and steepest are the tours file's own figures where it has them. A loop with no way up or no ride-out simply has none of that part.

## Building by hand

To build one by hand (Node 24, no install needed; the first run downloads the spot's 30–42 MB height tile into the git-ignored `.cache/tours/`):

```sh
npm run tours-build -- --spot pilsko
```

The options:

- `--spot` can be repeated.
- `--all` builds every spot.
- `--out <folder>` says where the files go (default the git-ignored `.cache/tours-out`).
- `--cache <folder>` says where the tiles are kept.
- `--result <file>` writes what was built, what failed and what was removed as JSON.

A spot that fails keeps its previous file.
