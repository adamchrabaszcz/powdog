# Using powdog on your phone

(#150) Open `https://powdog.app/` (or yours from `config/app.json`), the landing page: how to sign in and set it up (#259). The app itself is at `/app`. To run your own copy, see [Running your own powdog](self-hosting.md).

## Signing in and asking for access

Sign in through Access with your email and the code you get. Once signed in, `/` opens the app straight away.

New here? **Ask for access**, the landing page's first button (`/ask`): your email and Send. The code only comes once you're accepted (#422). Once the admin accepts, **Open powdog** sends you the code. Until then your email and when you asked are kept, and deleted once the admin decides (#270).

## Reading the pictures

The data is drawn as pictures (#174):

- A score is a gauge, green from 70 (worth going).
- Confidence is three dots.
- A day is a row of icons with numbers: the avalanche level in its colour, sky, fresh snow or a loaded crust, wind, temperature, the snowpack mark, the drive. Each number has its unit, small.

### The snowpack mark

The snowpack mark (#241) is a mountain whose snow shows whether the snow at the top is enough for the spot's ground. It uses the rule splitboard and dog scoring apply (lift shows it as information, its scoring weighs the depth only):

- down to the hut: ✓ enough;
- halfway: ! thin, the meadows or the runs only;
- none: ✕ too thin.

The depth is under it: `~40` cm from our model, or without the `~` and with a measuring stake on the peak where a station measured it (ADR 0017).

### In Piste

There's no snowpack mark in Piste, where depth isn't scored, and the temperature is left out of the row. There a lift chip has its place, the lifts open of all (`4/9`). Then comes a routes chip, the km open (`2.1 km`) or, when LiftRadar gives no km, the routes open of all (`1/5`). Both are grey when the status is carried from an earlier day (ADR 0018).

## An opened day

Opened, a day lists its reasons in groups, one under the other:

1. The avalanche line first.
2. The snow: the top, the snow at the bottom (`~20 cm at the bottom, 690 m`, approximate, ADR 0016), or run forward from its station, new snow, and the stations' readings that don't move our depth, each with its source and date.
3. The weather: sun, wind, temperature.
4. What's open: the lift reasons, and a lift powder pick's untracked snow with its own icon. At a resort with a status, `Lifts 4/9 · routes 3/17`, the open lifts and routes by name with a green tick on their icon, the closed ones muted with a red cross, and `LiftRadar 08:12`, the resort's own report time, linked to LiftRadar.
5. The rest: the drive, how sure.

A bulletin that rates only part of a spot's heights is said on its avalanche line, "1 above 1300 m, not rated below: read the bulletin", the last words the link to the bulletins. Snow is a bar per snowfall, as tall as its cm.

## The screens

Swipe left and right. The tabs on top are Best · ☆ · Snow · Lift · Split · Dog · Piste · ⋯, each mode with one short name wherever it's shown, next to its icon (screen readers hear what it means: "Splitboard with the dog").

### Best

A dashboard:

- the best pick of the run's first two days (today or tomorrow, tomorrow or the day after from 16:00), as in the menu-bar title, on a mountain ridge, then its day as icons and its avalanche line, the reasons a tap away;
- a tile per way of riding with its best day;
- the snow coming as bars, tap for Snow;
- and which day is good for what, a square per mode and day.

A new user first sees a welcome card here (see [The welcome card](#the-welcome-card)).

### ☆ Your spots

(#268) A card per spot you starred, the best upcoming first:

- its best day and the mode it's best for;
- the spot's name with its gauge and the day as icons;
- then a row per day from today with the day, its avalanche level, the best mode's icon and name, how sure and the gauge;
- the best day marked "Best" (not from an out-of-date run), a day it's out of pale.

Tap a card's head or a day for the spot's page, at that day. With none starred, it says how to add one.

### Snow

One card per range, with a strip of the next 15 days under one day axis that stays in view:

- A bar per day, solid for the forecast's days 1–3, striped for plan ahead's days 4–15. Each has a light cap up to what the snowier ensemble runs bring and a dot that fills with the chance of 10+ cm that day (days 1–3 from ICON's short-range ensembles, read every run, #102).
- A line under each storm, days in a row with snow (1+ cm in the forecast, a 3+ cm likely day in plan ahead; `snowStorm`), solid over the forecast and dashed over plan ahead, with its total.
- A legend at the bottom says which is which.

Tap a card for a group per storm, "Wed 9–Tue 15 total": a bar per model over the forecast's days with plan ahead's likely stacked on top, striped. For a storm only in plan ahead, it shows the ensemble runs' low, likely and high over its days.

### Lift, Split, Dog and Piste

A screen per mode: a card per day with its best spot, gauge, confidence and day as icons. "Best" is on the best pick of all, whose tab has a dot.

Tap a day for:

- its icons with words;
- the bulletin's avalanche problems as pictures (new snow, wind slab, weak layer, wet snow, gliding snow, cornices, each with a compass of its slopes and its heights);
- the avalanche line and every reason;
- the day's other spots as bars;
- **Nearby**: when a top spot is more than 5 h from your home base, the best spots within that drive, as bars (#248);
- the near misses with why they're out.

Each of those opens on the same icons, problems and reasons as the best spot (#225). An out-of-date run is marked as in the menu bar.

### ⋯ More

- whether a home base is set;
- notifications: off, connecting or on, with the steps to connect the ntfy app (see [Alerts](#alerts));
- **Check a spot** (see [The spot page](#the-spot-page));
- **Suggest a spot** (see [Suggesting a spot](#suggesting-a-spot));
- **Your suggestions**: each one linked to its request, where its status is;
- data problems and model coverage;
- **What's stored about you** (your favourite spots, suggestions and loop marks too);
- for the admin, **Access requests (n)**: the waiting requests and the seats taken of 50. **Accept** adds the email to the Access group and then offers a mail to tell them; or **Turn down**. The same page lists the open problems on tours loops, each with **Done**;
- **Sign out**, next to How it works, through Access's own sign-out.

## The spot page

**Check a spot** (#230) on More lists every spot, grouped by range, each opening its own page.

A spot's page has:

- A card per day from today with its day as icons, from the day's best mode. At a spot ridden on more than one side, it says which side they're for ("SE side").
- Tap the icons for the day's conditions once: the bulletin's avalanche problems first, then what every mode shares, with what's open, the avalanche line marked as on the mode screens.
- Then a row per mode, best to worst, with its gauge and how sure, opening only on its own lines. A mode it's out of is pale, with why and the score it could have had.
- Then its **Tours map** (see below).
- Then its range's card from Snow, or "No big snowfall coming".

A spot the run hasn't scored yet says so.

## The tours map on a spot

(#338) The spot's page shows the number of modelled loops and **Show the tours map**, which loads the map only then. What the tours files hold is in [the tours guide](tours.md).

- The map has two bases, Simple and Topo, each flat or, with the 3D toggle, on the terrain.
- It shows the whole spot's ways down as a green heat. Park zones are hatched, and slopes over 30°, 35° and 40° are always drawn, beside the day's avalanche level.
- A Layers sheet has switches. It also has links to Strava's heatmap, Mapy.cz, Wikiloc and OpenStreetMap at the same place, and every source's credit.
- Under the map are the loops, split and lift. Tap one to see it alone, its descent coloured by its own steepness, and its climb, descent, ride-out, steepest part, aspects, park zones and their rules and avalanche region.
- A picked loop also has a height profile (#339): height over distance, the way up dashed, the descent and ride-out solid, the steep stretches (the terrain's slope under the line, as the map draws it, not the line's own grade) as bands in the 30°, 35° and 40° colours with the day's avalanche level beside them (grey and said so when it's out of date), and its climb, length and steepest part written on it. **⤓ GPX** downloads the loop as one track (way up, descent, ride-out) with the start and the top as waypoints, made in the browser from the loaded file, with a "⌚ to your watch" link beside it to the steps for a Garmin watch. It's modelled from terrain, not a ridden track; see [the tours guide](tours.md#taking-a-tour-along-gpx).
- Beside **GPX** and the watch, a picked loop has **✓** (ridden it) and **⚑** (report a problem) (#365), all four round icons of one size. ✓ asks first, so a mis-tap stores nothing: "Ridden this loop?", an optional "when?" month, which only you see, then "✓ Yes, I rode it" or Cancel; on a loop you marked, ✓ undoes it at once, and "when?" stays to change the month. ⚑ opens the reasons (no way through, not where people ride, ride-out doesn't work, way up wrong, closed or protected, dangerous, other), an optional note of up to 300 characters and Send; a problem sent can be sent again to replace it, or undone. Your own marks show as filled buttons. Under the loop's name everyone sees how many rode it ("✓ 3") and the open problems by reason ("⚑ 2 no way through"), a dangerous one at once in red ("⚠ 1 dangerous"); never names, notes or dates. Once someone rode it, the line under the details says "✓ 3 ridden it, not a sign it's safe today". At most 30 marks a day each and 300 for everyone; every mark you set counts, a changed or undone one too.
- The admin is told of each problem by ntfy (the spot, the loop and the reason, never the note or who) and closes it with **Done** on the access requests' page, where the problems are listed with their notes, and "loop gone" when the live build no longer has that loop. A closed problem no longer shows on the map.
- "No tours map for this spot yet" where none is built.

## Favourites

A **☆ star** sits by every spot listed: on its page next to its name, on More's list, and on the mode screens by each day's best spot, the other spots, nearby ones and near misses.

Tap it to add the spot to Your spots or remove it. It's saved for you only, and every star of that spot fills or empties at once. Your spots shows the change at once, or on the next load if refreshing it fails (#268, #276).

## Alerts

Pick alerts (#83) go to each user's own topic in the ntfy app, kept on their user in D1. For the owner's missed-run alert, see [step 7](self-hosting.md#7-alerts-ntfy) of running your own.

### Turning them on

Each user turns them on from the phone page (#172): **More → Notifications → Turn on**, then follow the steps.

1. The Worker makes a long random topic and sends a test message to it.
2. Install ntfy (App Store or Google Play). On Android tap **Subscribe in ntfy**; on an iPhone **Copy** the topic, then in ntfy tap +, paste, Subscribe. Allow notifications.
3. Once the test message has arrived, **I got it** turns them on.

Until then nothing else is sent, and an unconfirmed topic is forgotten after 7 days. **Send test message** checks it again, **Turn off** stops them, and **Connect another phone** shows the steps again. The topic is shown only on your own page, never in `/api/latest.json` or a log.

### Avalanche alerts

After each new run, first an **avalanche alert** (#187). It's sent when the danger at a spot you'd go to rises to 3 or more (`alerts.avalancheFrom`). A spot you'd go to is one of your picks today or tomorrow, or a spot it put out of them, like the dog's at level 3.

- It gives the level, the bulletin's problems in words, which modes it affects and where to check.
- It's sent once per rise (again only if it rises further), and forgotten once a valid bulletin puts it below 3.
- It's never sent from an ended bulletin or an out-of-date run.

### Pick alerts

Then one message per really good pick coming up: score 70+, medium or high confidence, the next three days the run scores, from tomorrow after 16:00 (`alerts` in `config/scoring.json`). It's sent once per mode, day and spot.

### Snowfall heads-up

A **snowfall heads-up** (#84) is sent when a range gets 15 cm or more in 48 h in the next days (`snowAlerts`). It says:

- how much over the whole storm around those 48 h, the forecast's days in a row with 1+ cm (#196: the models' range and the blended total, `❄️ Karkonosze: 47–57 cm Wed–Fri+`, the "+" and "still snowing" when it reaches the forecast's last day);
- how many of the short-range ensemble runs bring 15+ cm in the 48 h (#102, also in the menu bar's snowfall submenu);
- when;
- and the best pick per day after the storm.

It's sent once per snowfall (a long storm stays one), plus one update if the forecast grows by half. At most three ranges per run, the snowiest first.

### Plan-ahead heads-up

A **plan-ahead heads-up** (#146) further out, once a day after the ensemble is read: a range with a 60% or better chance of 20+ cm in two days, 4–14 days out (`planAhead.alert`), as a chance with its source. It's sent once per snowfall, plus once more if it rises to 80%. At most two a run, at normal priority.

## Suggesting a spot

(#274) **Suggest a spot** on More:

1. The name and country, Search.
2. The places found, with their region, height and map, and the catalogue spots already near them. Pick one, or **None fits** and a map link or **Use my location**.
3. A note, public on GitHub.
4. **Credit me on the request**: off unless you tick it and give a name, which is public.
5. Send files the request and links it, "Sent: request #N".

## The welcome card

A new user first sees a **welcome card** on Best (#224): what powdog is and three first steps. They are set your home base, turn on notifications (✓ once on), and add it to the home screen (left out when opened from there).

**Hide** puts it away for good, on every phone, and setting a home base does too.

## Your home base

Your home base is set with **Set home from my location** (on the welcome card, or on Best while none is set, or **Update from my location** on More). The phone asks for your location once, and it's saved rounded to about 1 km (#170).

## The page itself

It follows the phone's light or dark setting and uses its own font. Nothing is cached.

The page runs one small script, pinned by its hash, only to save the home base, send the notification steps, hide the welcome card, copy the topic, star a spot and suggest one (ADR 0015). A spot's page runs the same one for its star, and the tours map's module with MapLibre from powdog's own address, its page alone letting in the three map tile services.

## On the home screen

**Share → Add to Home Screen** (Android: **Install app**) puts it on the home screen with the powdog icon, opening full-screen like an app.
