# `src/web/`

The phone page (#150, ADR 0002), no I/O, one file per part (#166); one hash-pinned script for saving settings (ADR 0015), the page reads fully without it. Back to [the architecture](../architecture.md).

## Files

- `render.ts` is the frame and `renderPage`.
- `landing.ts` is `renderLanding`, the public landing page at `/` (#259, ADR 0019): the logo, the manifest's description and **Open powdog** to `/app`; what powdog is, with a sample day card drawn by the real pictures (`gauge`, `confidenceDots`, `chipRow`) from made-up data; the four setup steps, numbered; the Mac's menu bar; the repository and the data sources from More's `SOURCES`. No script, no data read.
- `best-screen.ts`, `snow-screen.ts`, `mode-screen.ts` and `more-screen.ts` are the screens.
- `style.ts` is the CSS, `motionCss` and the landing page's own `LANDING_CSS`.
- `html.ts` is what they share (escaping, `BRAND`, the logo, the page `head` the app and the landing page both use).
- `home-script.ts` is the page's one script (#170), its CSP hash and the buttons it listens to: it asks the phone for its location, rounds it to about 1 km and sends it to `PUT /api/me/home`, then reloads; it never shows or logs the place. A notification button (`data-notify`, #172) sends its step to `PUT /api/me/notifications` and reloads, or for a test says whether it was sent; Copy (`data-copy`) puts the topic from the `<code>` beside it on the clipboard; the welcome card's Hide (`data-hide-welcome`, #224) sends `{"welcomeHidden": true}` to `PUT /api/me/settings` and reloads, or says in its line (`data-settings-status`) that it couldn't save.
- `visuals.ts` is the pictures (#174): line icons, the avalanche level in its colour, the score gauge, confidence dots, a day's facts as icon chips from the view's `facts` (`chipsFor`, the score's side: avalanche, sky, fresh snow, wind, temperature, the snowpack mark, drive, #241; the mark draws the side's `depthState`, the ground rule's own judgement, as the mountain's snow with ✓ ! ✕, the top's depth under it, `~N` from our model or with a stake on the peak where a station anchors it, none in piste; each number's unit small after it, "cm", "km/h", "mm"; the sky from the sunniest stretch's share of sun (`sunPct`, #264: sunny from 75%, some cloud from 40%; a run without it from the day's cloud), its own `above-clouds` icon when the facts say `aboveClouds`; the sun window in whole hours, each end to the nearest, said in full; 24 px icons and 11 px text, the first chip flush left, the last flush right and equal gaps between, so seven fit a line, #239), an opened card's order (`reasonOrder`: failed rules and safety notes, then the snow at the top with the top's icon, then the bottom's line, `bottomLine`/`bottomWords`, then the rest, #241), the readings an opened card lists (`readingNotes`: only those that don't anchor, worded by `measuredWords`, muted), snow bars, score bars, the ridge; inline SVG and plain elements, no script. What's open (#252, ADR 0018): in piste the lift chip in the mark's place (`liftChip`: the lift icon and lifts open of all, "4/9") and after it the routes chip (`routesChip`: the piste icon, the km open with "km", or routes open of all, "1/5", when LiftRadar gives no km; both grey when carried), with no temperature chip on piste's row (#255); and `liftBlock`, the list the lifts group of an opened card holds in every mode and on Best (the counts, the open lifts and routes by name with a ✓ on their icon, `lift-open`/`piste-open`, the closed ones muted with a ✕, `lift-closed`/`piste-closed`, "LiftRadar 08:12" linked). An opened card's lines are listed in groups, a list each, one under the other (#255, `groupedLines`): safety, snow, weather, lifts (the lift reasons, then `liftBlock`), the rest; a line's group comes from its icon (`reasonIcon`, the one classifier: what's open gets the lift icon, the untracked bonus its own), within a group in scoring's order, the mode card and Best's `why` alike. `bulletinNote` ends a score's avalanche line: a bulletin rating only part of the spot's heights in words (`bandWords`, #231) with "read the bulletin" the link, otherwise `bulletinLink` (#222); one link per line.

## The page

- It turns one user's view into one HTML page: screens side by side, swiped with CSS scroll snap in the menu bar's order.
- One app frame: a top bar with the tabs and a bottom bar with the dots stay, only the content slides and scrolls (#157, #162).
- The tab underline, the dot pill and the small brand follow the finger through CSS scroll-driven animations (`motionCss`; without them each screen names itself).
- Best's big header scrolls up under the bar the way a phone's own apps fold a large title.
- Details open in place (`<details>`); the phone's own font; light and dark by the phone's setting.

## The screens

- **Now Best**, a dashboard (#174):
  - the best pick of the run's first two days, from tomorrow in a run from 16:00 local (#198), the same `bestPick` from core `precedence.ts` as the menu-bar title, on a ridge;
  - a tile per mode with its best day;
  - the snow coming as bars, a link to Snow;
  - which day is good for what, a square per mode and day;
  - for a user with no home base, under the answer, a welcome card (#224): what powdog is, three first steps (the home button; notifications, a link to More or ✓ once on; adding to the home screen, hidden by CSS in standalone display mode) and Hide, saved in the user's settings (ADR 0015), which `renderPage` gets apart from the view. It replaces the "No home base" note while shown, and goes once a home base is set; hidden, the note and its button come back.
- **Snow** (#154): one card per range from the run's `snow` and `planAhead`, what comes soonest and most first (#183: the forecast's days 1–3 snow, then plan ahead's chance; Best's teaser shows the first three).
  - Each card has a strip of `planAhead.days` days under a shared, sticky day axis, an SVG bar per day (#178).
  - The bars are solid for the forecast's days from the view's `forecastDays`, striped for plan ahead's from `planAhead.days` with a cap to the 90th percentile and a chance dot (one `#plan` pattern in the page).
  - A run without per-day snow keeps a bar per snowfall window.
  - Under each of the view's `storms` a line, solid over the forecast's days and dashed over plan ahead's, with its total (#196).
  - Opened, a group per storm: each model's bar with plan ahead's likely stacked on top (`stackedBars` in `visuals.ts`), or a plan-ahead storm's low, likely and high, on one scale per card.
- **A screen per mode** (#155): a card per day with its lead spot, opening on the reasons, the day's other spots, the nearby ones (#248, rows as the other spots) and the near misses, as the menu bar's submenus; an other spot or near miss opens as the lead does, its chips, the bulletin's problems and its reasons with icons, its closed row one line (#225); the best pick's mode tab marked; short tabs so seven fit.
- **More**: whether a home base is set (never where) with a button to update it; notifications (#172), given to `renderPage` apart from the view: off with Turn on, connecting with the steps to connect the ntfy app open (the store links, Android's `ntfy://` subscribe link, the topic to copy for an iPhone) and Send test message, I got it, Cancel, or on with Send test message, Turn off and the steps behind "Connect another phone"; data problems, model coverage, what's stored about you (#224, a list kept in step with what D1 and KV keep per user); the about line ends with Sign out, Access's own `/cdn-cgi/access/logout`. Best has the home button too while no home base is set.

## Brand

The logo, the home-screen icons and the web app manifest are linked from `/brand/` (`BRAND`), never copied into the code: they stay in `docs/brand/`, outside the MIT licence (#156).
