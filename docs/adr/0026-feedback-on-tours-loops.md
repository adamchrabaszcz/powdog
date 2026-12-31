# 0026. Tours: feedback on loops, ridden and problems

- Status: Accepted
- Date: 2026-12-31

## Context
The tours loops are modelled from terrain (ADR 0024); nobody has said yet whether one rides (#365, part of #334). Riders know: this loop is how we go, that one ends in a fence. That knowledge should reach the map, and the owner, without turning modelled lines into advice, and without the model trusting it blindly (#461 will use it later; not here).

What we weighed:
- **Which loop a mark is about:** loops are renumbered every build, so not the id. Names carry across rebuilds by line (#443) and are unique per mode per spot (#457), but a naming rules reset (`NAMES_VERSION`) renames every loop once, and a line can drift under a kept name.
- **Safety:** a count of riders reads like a recommendation; a dangerous report must not wait for review.
- **Abuse and the free tiers:** any signed-in user can write; D1 writes and the admin's phone are limited (ADR 0008).
- **Personal data:** who rode what, and what they wrote.

## Decision
- **Identity: spot, mode and loop name, and the line.** Each mark stores the loop's name in the build the browser had, and its descent as the browser drew it from the loaded file's `loop-main` (simplified to 25 m like the names file, at most 400 points, [lon, lat] to 5 decimals, every point within 15 km of the spot's catalogue point, else a 400). A mark whose name isn't in the live build stays in D1 and is shown nowhere on the map; after a names reset, old marks match no loop until their loops get those names again. #461 will only trust a mark whose stored line matches one of its own loops, never the name alone.
- **What others see** (signed in, as the map is): under the loop's title in its details, "✓ N" (how many marked it ridden) and a chip per open problem reason with its count ("⚑ 2 no way through"). No names, notes or dates. The user's own marks fill the ✓ and ⚑ buttons. Not in the list's rows. Signed out, or the marks unread, no buttons and no counts.
- **Safety:** a "dangerous" report shows at once as a red ⚠ chip with its count, no review. The ✓ count is never placed beside the avalanche facts; the footer "modelled from terrain … · not a ridden track" becomes "… · ✓ N ridden it, not a sign it's safe today" only when N > 0. Avalanche information is never hidden or softened.
- **One of each per user per loop:** ✓ toggles (`PUT` sets, `DELETE` undoes); a new problem from the same user on the same loop replaces the old one and opens it again; `DELETE` undoes it. Ridden takes an optional month (YYYY-MM, not in the future, shown to the user only). A problem takes one reason from a fixed list (no way through, not where people ride, ride-out doesn't work, way up wrong, closed or protected, dangerous, other) and an optional note of up to 300 characters, stored as typed and escaped wherever shown.
- **The review:** each new problem report sends the admin one ntfy message (ADR 0007, the owner's topic as access requests): the spot's name, the loop's name and the reason, never the note or the user. The admin's page (`/app/requests`, beside the access requests) and `GET /api/admin/loop-reports` list the open problems with spot, mode, loop, reason, note and date, and "loop gone" where the live build's names (`config/tours-names.json`, bundled with the manifest) no longer have that loop; **Done** (`PUT /api/admin/loop-reports {id}`) closes one, and a closed problem no longer counts in the chips. A rebuild closes nothing. The admin is `ADMIN_EMAIL` in the browser (ADR 0020).
- **Limits:** 30 marks per user and 300 for everyone per UTC day, ridden and problems together, counted by `created_at` and reserved in one conditional `INSERT … SELECT` as spot suggestions do (ADR 0023), a 429 saying which. The numbers are core's defaults (ADR 0011).
- **Not in the scores:** marks feed neither the model nor the scores here.

## Consequences
- **Free budget:** opening a map reads the spot's marks once, two D1 queries (everyone's counts, the user's own); a mark set or undone is one D1 write and the same two reads for the answer; a problem adds one ntfy message, bounded by the limits. No scheduled run, no KV write.
- **Personal data:** `loop_marks` (migration 0007) keeps the user, the loop, its line, the kind, a reason and note, a month, when, and when the admin closed it; scoped by user, deleted with the account (`ON DELETE CASCADE`), listed in "What's stored about you". Others get counts only; the admin sees problems and notes, never who sent them.
- The Worker now bundles `config/tours-names.json` (about 60 KB) to tell "loop gone"; it reads only the names.
- Limits count rows standing, so a mark undone no longer counts: undoing and sending a problem again sends another message. Accepted for now, bounded by who can sign in (ADR 0020).
