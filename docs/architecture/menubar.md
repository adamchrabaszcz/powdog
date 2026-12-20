# `menubar/`, `src/menubar/`

The SwiftBar plugin and its text. Back to [the architecture](../architecture.md).

- `powdog.30m.ts` reads `/api/latest.json` with the token from the Keychain; no logic on the Mac (ADR 0002). Its icon comes from `docs/brand/menubar-light.png` or `-dark.png` by the macOS appearance.
- `render.ts` is its text, no I/O: the title; after Plan ahead, when the view has `favourites` (#268), "★ Your spots", a line per spot (its best day, score, circle and mode emoji) opening on a line per day (its best mode, the best day ◀ unless the run is out of date, a day it's out of as a near miss), each opening on its reasons; one line per mode and day, each mode by its one name (`MODE_NAME`), the rest in submenus: the other picks, a grey "Nearby" header with the nearby spots (#248), the near misses. Each pick's submenu ends on the snow at the bottom (`baseWords`, #231, "~ bottom", #241), then a line per station reading with its source and date (`stationLines`, #234), and its avalanche line carries `bandWords` when the bulletin rates only part of the spot's heights, next to any mark. What's open (#252) shows only as the reasons word it.
