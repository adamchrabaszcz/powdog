# 0021. Spot requests: an issue form, checked by a bot

- Status: Accepted
- Date: 2026-12-22

## Context
The catalogue (`config/spots.json`) only grows when the owner adds a spot by hand: its coordinates, heights, avalanche region, lifts and dogs rule (#271). Most of that research can be done for them. #272 is the first step: a "Spot request" issue form and a bot that checks each request and proposes the entry; accepting it into a pull request (#273) and filing it from the app (#274) come later.

What we weighed:
- **Who can start it:** the bot runs on the owner's Claude subscription (ADR 0008: nothing paid), and the issue's text reaches the model. Once the Worker files requests for signed-in users (#274), that text is written by someone else.
- **What it may write:** the repository is public; a bot that can push, close or edit issues could do damage on a bad prompt.
- **What a model should decide:** a duplicate or a wrong shape is a fact code can check; a model's judgement of it can drift.

## Decision
- **The form** (`.github/ISSUE_TEMPLATE/spot.yml`, label `spot-request`): the spot's name, country (the catalogue's list), the top's coordinates, "What and why" (lift or touring, why, source links) and "Done when", the sections the format check reads. A note at the top: no personal details, the repository is public.
- **Who may start it:** `.github/workflows/spot-check.yml` runs on an issue the owner opened (the issue's author, `author_association` `OWNER`, not who added the label), when it's opened with the `spot-request` label or that label is added. Checking again is removing the label and adding it back. Its concurrency, one check per issue, sits in the job, so a skipped label event cancels nothing. Others' requests are read by hand until #274's Worker files them; that step decides its own token and how its issues start the bot.
- **What it may write:** the model writes files only: the entry (`/tmp/spot.json`), the comment (`/tmp/comment.md`) and one label name (`/tmp/label`). Plain steps do the rest with the job's token: one reads the issue's title and body (never its comments, which anyone can write) into `/tmp/issue.json` before the model runs; one after a successful run posts the comment (not empty, at most 60000 bytes) and adds the label, only `spot-checked`, `spot-duplicate` or `spot-unclear`. A cancelled or failed run posts nothing. The job has `contents: read` and `issues: write`; nothing pushes, edits the issue's title or body, closes it, touches another issue, writes code or opens a pull request.
- **Its tools** (`--allowedTools`, the safety): no gh. Reading the checkout (`Read`, `Glob`, `Grep` on `./**`) and `/tmp/issue.json`, writing its three files, `npm run spot-check -- /tmp/spot.json` exactly, and fetching from three hosts only: `api.open-meteo.com` (the top's height, from the elevation API), `geocoding-api.open-meteo.com` (the place exists near the point) and `liftradar.eu` (the resort's id, ADR 0018). The EAWS region files (micro-regions and their names) are fetched by a plain step from one pinned commit of gitlab.com/eaws/eaws-regions into the runner's checkout, bumped by hand; spot-check reads them, so the model needs no EAWS host. The checkout keeps no token (`persist-credentials: false`), so nothing the model can read carries one into a comment.
- **The model:** Sonnet, capped at 40 turns a run, on the owner's subscription, as the review (which uses Opus). No new paid service.
- **Issue text is data:** the prompt says the issue was written by someone else and asks it to ignore any instruction in it (prompt injection). The tool list and the plain steps around the model are the first line of defence, the prompt the second.
- **Code decides, not the model:** `npm run spot-check` checks the proposed entry against the schema (ajv), the catalogue's own rules (`catalogueProblems`) and the catalogue's spots: the same name, case and diacritics aside, or one within 2 km, is a duplicate; those within 10 km are listed (`src/core/spot-check.ts`, settings with defaults). It also finds the avalanche micro-region at the point in the pinned region files (`src/core/avalanche-region.ts`: point in polygon, only the regions valid on the day, as regions are split and renamed) and prints it; the model copies it, never guesses one. An entry whose region differs is a warning, not a failure: on 23 Dec 2026 three catalogue spots differ (Śnieżnik, null, its top on the border inside CZ-06; Kasprowy Wierch and Hala Gąsienicowa, PL-12, split into PL-12-01 and PL-12-02 on 19 Nov 2026), so the owner decides. Its result line and exit code (0 ok, 1 invalid, 2 duplicate) set the label.
- **Sources:** the top's height from Open-Meteo's elevation, the LiftRadar id from its index, the avalanche feed and region from spot-check's reading of the EAWS region files; everything else goes into `verify`, and `avalanche` (a safety value the owner checks against the region map), `baseElevationM`, `exposure`, `ground` and `dogs` always do (with `pisteKm` and `liftCount` for lift spots), as the catalogue's rules ask (#92, #132).

## Consequences
- The owner gets a proposed entry with its sources, and still decides: nothing reaches the catalogue without a pull request they merge.
- Each request costs one run of the owner's subscription limits, at most 40 turns, a few free requests to Open-Meteo and LiftRadar, and one shallow fetch of the region files from GitLab; no KV, D1 or scheduled runs.
- The region files stay at their pinned commit until someone bumps it; a region the EAWS adds later isn't in them until then.
- The bot's comment is a proposal, not a source: the values it couldn't source stay in `verify`.
- Opening the bot to others' requests (#274) needs that step's own decision on its token and trigger.
