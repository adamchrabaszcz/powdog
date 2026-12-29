# The tours map and model

## The tours files

Each spot's tours file, `<spot id>.json`, holds its modelled tours ([ADR 0024](adr/0024-tours-modelled-loops.md)): loops, ways down and steep slopes worked out from the terrain, not ridden tracks, with OpenStreetMap's lifts, pistes and trails.

### Licence

The files are derived from OpenStreetMap, so they are under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Each file's header credits OpenStreetMap and Copernicus. The code stays under the MIT licence.

### Where they live

The files aren't in git ([ADR 0025](adr/0025-tours-builds-in-r2.md)). The tours workflow (`.github/workflows/tours.yml`) rebuilds them when the catalogue, the model or the dog rules change. It uploads them to the R2 bucket `powdog-tours` and opens a pull request with only `config/tours-builds.json`, the manifest naming each spot's live build, and a table of what changed. Merging it and deploying makes them live at `/app/tours/<spot id>.json`, for signed-in users.

The R2 bucket, its token and the Actions secrets are set up once: see [The tours files (R2)](self-hosting.md#13-the-tours-files-r2) in the self-hosting guide.

On the phone, the map is on each spot's page: see [The tours map on a spot](app.md#the-tours-map-on-a-spot).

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
