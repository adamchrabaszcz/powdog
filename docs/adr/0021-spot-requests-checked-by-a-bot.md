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
- **Who may start it:** `.github/workflows/spot-check.yml` runs on an issue opened with the `spot-request` label, or on that label being added, and only when the issue's author is the owner (`author_association` `OWNER`). Checking again is removing the label and adding it back. Others' requests are read by hand until #274's Worker files them; that step decides its own token and how its issues start the bot.
- **What it may write:** one comment and one label (`spot-checked`, `spot-duplicate` or `spot-unclear`) on that issue. The job has `contents: read` and `issues: write` only; it can't push. It never edits the issue's title or body, never closes it, never touches another issue, writes no code and opens no pull request.
- **Its tools** (`--allowedTools`, the safety): `gh issue view`, `gh issue comment` and `gh issue edit --add-label` on that issue only, by its number in the tool list (view, comment, add a label), so a planted instruction can't reach another issue; `npm run spot-check`, writing under `/tmp`, reading the repository (`Read`, `Glob`, `Grep`), and fetching from five hosts only: `api.open-meteo.com` (the top's height, from the elevation API), `geocoding-api.open-meteo.com` (the place exists near the point), `liftradar.eu` (the resort's id, ADR 0018), `regions.avalanches.org` and `raw.githubusercontent.com` (the EAWS region map and its region files, ADR 0004).
- **The model:** Sonnet, capped at 40 turns a run, on the owner's subscription, as the review (which uses Opus). No new paid service.
- **Issue text is data:** the prompt says the issue was written by someone else and asks it to ignore any instruction in it (prompt injection). The tool list is the first line of defence, the prompt the second.
- **Code decides, not the model:** `npm run spot-check` checks the proposed entry against the schema (ajv), the catalogue's own rules (`catalogueProblems`) and the catalogue's spots: the same name, case and diacritics aside, or one within 2 km, is a duplicate; those within 10 km are listed (`src/core/spot-check.ts`, settings with defaults). Its result line and exit code (0 ok, 1 invalid, 2 duplicate) set the label.
- **Sources:** the top's height from Open-Meteo's elevation, the LiftRadar id from its index, the avalanche feed and region from the EAWS map; everything else goes into `verify`, and `baseElevationM`, `exposure`, `ground` and `dogs` always do (with `pisteKm` and `liftCount` for lift spots), as the catalogue's rules ask (#92, #132).

## Consequences
- The owner gets a proposed entry with its sources, and still decides: nothing reaches the catalogue without a pull request they merge.
- Each request costs one run of the owner's subscription limits, at most 40 turns, and a few free requests to Open-Meteo, LiftRadar and the EAWS map; no KV, D1 or scheduled runs.
- The bot's comment is a proposal, not a source: the values it couldn't source stay in `verify`.
- Opening the bot to others' requests (#274) needs that step's own decision on its token and trigger.
