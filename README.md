# powdog

<img src="docs/brand/logo-colour.svg" alt="powdog logo: a folded-paper dog head in ski goggles" width="120">

[![test](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml)

Powder radar for lift, splitboard and dog tours, and sunny piste days when there's no powder: where and when the best snow is, from free forecasts and avalanche bulletins, in the macOS menu bar, a web dashboard and phone notifications.

## What you get

- **The phone app:** today's picks, a page per spot, your favourites. [Using powdog on your phone](docs/app.md)
- **The menu bar:** the best pick in the macOS menu bar. [The menu bar guide](docs/menubar.md)
- **Alerts:** a message for a really good pick, a big snowfall or a rising avalanche danger. [Alerts](docs/app.md#alerts)
- **The tours map:** modelled loops and ways down for each spot. [The tours map and model](docs/tours.md)
- **Your own copy:** the collector and the Worker on your Cloudflare account. [Running your own powdog](docs/self-hosting.md)

## Run it

```sh
npm ci
npm test
```

```sh
npm run picks
```

Today's picks for every spot, on your machine.

```sh
npm run collect
```

One collector run, as a dry run.

The rest, including the Worker, is in [Running your own powdog](docs/self-hosting.md).

### The menu bar (macOS)

Install and set up the menu bar plugin with SwiftBar: [docs/menubar.md](docs/menubar.md).

## Docs

- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to work here
- [`AGENTS.md`](AGENTS.md): the short version for coding agents
- [`SECURITY.md`](SECURITY.md): reporting security problems
- [`docs/app.md`](docs/app.md): using powdog on your phone
- [`docs/menubar.md`](docs/menubar.md): the menu bar
- [`docs/tours.md`](docs/tours.md): the tours map and model
- [`docs/self-hosting.md`](docs/self-hosting.md): running your own
- [`docs/architecture.md`](docs/architecture.md): how it's put together
- [`docs/adr/`](docs/adr/README.md): why it's built this way
- Planned work: [GitHub issues](https://github.com/adamchrabaszcz/powdog/issues)

## Data sources

powdog is built on free, open data. Thanks to:

- [Open-Meteo](https://open-meteo.com): the forecasts (ECMWF, GFS, ICON, HARMONIE), CC BY 4.0
- [EAWS, through avalanche.report](https://avalanche.report): the avalanche bulletins
- [OGIMET](https://www.ogimet.com): WMO SYNOP snow reports
- [ČHMÚ](https://opendata.chmi.cz): snow depth, CC BY 4.0
- [GeoSphere Austria](https://data.hub.geosphere.at): snow depth, CC BY 4.0
- [LiftRadar (liftradar.eu)](https://liftradar.eu): which lifts and routes are open, CC BY 4.0, from the resorts' own reports and [Intermaps](https://www.intermaps.com); each resort's card links the sources LiftRadar asks to credit
- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright): the lifts' heights, through OpenSkiData and LiftRadar, and the lifts, pistes, trails, car parks, huts and parks the tours maps are modelled from, ODbL
- [Copernicus GLO-30](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model): the terrain heights the tours maps are modelled from. © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA

The phone page lists the same under More, "Data sources".

## Licence

The code is under the [MIT licence](LICENSE). The powdog name and the logo (the files in `docs/brand/`) are not covered by it: please don't use them for your own copy or fork.
