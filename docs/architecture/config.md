# `config/`

Versioned shared config; never personal data. Back to [the architecture](../architecture.md).

- `spots.json`: the spot catalogue, and its JSON Schema. A spot with lifts carries its resort's published `pisteKm` and `liftCount`, counting the areas one pass covers, such as Szczyrk with Skrzyczne, for Piste mode's size (#106). An optional `basePoint` (#236) says where the bottom's temperature is asked: a weather station at the bottom's height in its valley, within 20 km (checked in the tests). An optional `liftradar` (#252, ADR 0018), the resort's LiftRadar file (`<country>/<id>`), lift spots only; an optional `topLifts`, the lifts that reach the top by LiftRadar's names exactly, overriding the heights (Skrzyczne, whose resort's lifts have none).
- `stations.json`: the snow stations (#234, ADR 0017), and their JSON Schema: per spot and height, an anchor or a check, its source (SYNOP, ČHMÚ, GeoSphere), its id, name, height and coordinates from the source's own metadata. `stations.test.ts` checks every spot exists and every anchor keeps the siting rule.
- `scoring.json`: the scoring weights, and what's shown around them, such as `nearby.maxDriveHours` (#248), the drive limit of the nearby spots under each day, and `openStatus` (#252): how old a resort's status may be, how many days it's carried, how near the top a top lift ends.
- `app.json`: the app's own address (#257), `https://powdog.app`, which the collector and the menu bar read; the Worker's route in `wrangler.jsonc` names the same host (a test checks it).
- `models.json`: each model's known gaps: spots outside its area, how many days late its past may start, where its forecast ends. A spot added to the catalogue needs a decision there too.
- The only exception is git-ignored and never committed: `*.local.json` personal settings for the local command (`home.local.json`, template `home.example.json`), a stopgap until the Worker keeps them in D1 per user (#24, ADR 0009).
