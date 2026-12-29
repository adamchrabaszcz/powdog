# The menu bar (macOS)

The best pick in the menu bar, with its day and a confidence circle (green high, yellow medium, red low; filled when the pick is worth going for), next to the powdog icon (in colour on a light menu bar, white on a dark one).

## The title

The spot is named only when it's worth going for, at the same score a pick alert needs (`alerts.minScore` in `config/scoring.json`, 70): `Sat · Czarna Góra 84 ●`. Otherwise: `Sat · 62 ○`.

## The menu

The menu has one line per mode and day with that day's best pick. The modes are named as on the phone: 🚡 Lift, 🏂 Split, 🐕 Dog, ⛷ Piste.

- The best of all is in bold green with ◀, which also shows its mode. A powder day always wins: ⛷ Piste takes the title, the ◀ and alerts only when no powder pick is worth going for.
- Each line opens the reasons (the avalanche line first), the confidence in words, and the snow at the bottom, approximate (`~ bottom 0 cm (690 m) · snow from ~900 m`, ADR 0016).
- It then lists a line per snow station's reading with its source and date (`measured 45 cm · Praděd 1490 m · Wed 9 Dec (SYNOP)`). The line ends `· check only` for a station that only checks, and `· far from our model` for one too far from our depth to trust (ADR 0017).
- Last come the day's other picks: the nearby ones under a grey "Nearby" header (when a top pick is more than 5 h from your home base, the best spots within it, #248) and near misses.
- When a bulletin rates only part of a spot's heights, its avalanche line says so: `(1 above 1300 m, not rated below: read the bulletin)`.

### Big snowfall

When a big snowfall is coming (the same rule as the phone heads-up: 15 cm or more in 48 h), a line per range sits above the modes. It's worded over the whole storm as the heads-up is: `❄ Masyw Śnieżnika   19–31 cm   Thu–Fri`. It opens on the snowiest spot, each model's figure and the best pick after it.

### Plan ahead

Under them, **📅 Plan ahead**: a line per range with a likely snowfall in days 4–14, `Krkonoše · Wed 9–Thu 10 Dec · 51% of 20+ cm`. It opens on its spot, the runs' range and when ECMWF's ensemble was read (once a day, by the 10:00 UTC run). It's shown for up to 48 h, then left out rather than shown stale.

### Your spots

Then, when you've starred spots on the phone, **★ Your spots** (#268): a line per spot, best upcoming first as on the phone. Each line has its best day, its score and circle and the best mode's emoji. It opens on a line per day from today, with that day's best mode and score. The best day has ◀, never from an out-of-date run, and a day the spot is out of as a near miss is marked. Each day opens on its reasons.

### Problems and coverage

"Data problems" lists only what's really wrong with the forecast data. "Model coverage" says once where a model has no data by design (ICON-D2 outside central Europe, or before and after its range; the list of each model's known gaps is in `config/models.json`) and what's used instead.

## Install

The menu bar is refreshed every 30 minutes by [SwiftBar](https://swiftbar.app). Its **About** item shows the logo, what the plugin needs and a link back to this page. It only reads your picks from the Worker, through a read-only Access service token; until that's set up it says so.

```sh
brew install --cask swiftbar
mkdir -p ~/Library/Application\ Support/SwiftBar/Plugins
ln -sf "$PWD/menubar/powdog.30m.ts" ~/Library/Application\ Support/SwiftBar/Plugins/
defaults write com.ameba.SwiftBar PluginDirectory ~/Library/Application\ Support/SwiftBar/Plugins
open -a SwiftBar
```

## Your live picks

**Your live picks**, through an Access service token that may only read:

1. Zero Trust → **Access controls → Service credentials → Service tokens → Create**: name `powdog menu bar`, duration a year (the menu bar says when it has expired). Copy the Client ID and the Client Secret; the secret is shown once.
2. Put both in the Keychain, never in a file; each command asks for the value:
   ```sh
   security add-generic-password -s powdog-menubar -a client-id -w
   security add-generic-password -s powdog-menubar -a client-secret -w
   ```
3. The Worker's Access application → **Policies → Add**: action **Service Auth**, include **Service Token** → `powdog menu bar`.
4. Link the token to your user once (the Client ID isn't a secret; you must have signed in in the browser once):
   ```sh
   npx wrangler d1 execute powdog --remote --command "INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT '<client id>', id, 'menu bar', strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM users WHERE email = '<your email>'"
   ```

The Worker itself is set up as in [Running your own powdog](self-hosting.md).
