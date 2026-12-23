# Contributing

Contributions are welcome: new spots and avalanche regions, better scoring, fixes. By contributing you agree that your work is published under the project's [MIT licence](LICENSE). Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [`SECURITY.md`](SECURITY.md), not public issues.

Where things are written down: `AGENTS.md` (the short version, also for coding agents), `docs/architecture.md` (structure), `docs/adr/` (decisions, numbered, never deleted).

## Workflow

1. Find or open an issue for the change (format below).
2. Branch from the latest `main`: `<type>/<short-topic>`, e.g. `fix/export-file-name`.
3. Make the change, focused on one thing, with its tests and the docs it makes wrong.
4. Run the checks (below), then open a pull request into `main`. CI must be green before merging. Claude reviews it once it's opened or marked ready; `@claude review` in a comment asks for another pass.
5. Pull requests are squash merged: the title becomes the commit on `main` and the description its body. So the title is a Conventional Commit and the description ends with `Closes #<issue>`.

### One issue per pull request

- Each change gets its own branch and pull request, even when several are asked for at once. Each starts from `main` and can be merged on its own.
- Work that takes several pull requests is a parent issue with a GitHub sub-issue per step; each pull request closes its sub-issue, and the parent closes itself when the last one does.
- If `main` moves and a pull request conflicts, merge `main` into the branch. No force-pushes.

### Definition of done

- [ ] it closes exactly one issue, and every "Done when" item there is met
- [ ] a test fails without the change and passes with it
- [ ] the checks pass locally and CI is green
- [ ] docs it makes wrong are updated
- [ ] a decision that is costly to reverse has an ADR in `docs/adr/`
- [ ] no personal data and no secrets
- [ ] the title is a Conventional Commit of the right type, and the description ends with `Closes #<issue>`

## Suggesting a spot

Signed in to the app: **More → Suggest a spot** (#274, ADR 0023): the name and country, Search, pick the place (or "None fits" and a map link or your location) and add a note; the Worker files the same issue form's request for you through the GitHub App `powdog-suggest`, without your email or name (unless you tick "Credit me on the request" and give a name, which is public), at most 3 a day each and 10 a day in all, and More links your requests under "Your suggestions". Or open the "Spot request" issue form: the spot's name, country, and what it is and why (lift or touring, any source links). No personal details: the repository is public. The top's coordinates are optional: "lat, lon" or a full map link from Google Maps, OpenStreetMap or Mapy.cz (on Google Maps, right-click the summit and click the first line, its coordinates, to copy them; short share links like maps.app.goo.gl don't work). Left empty, the bot looks the spot up by its name and asks which one if it finds several. A bot checks it (`.github/workflows/spot-check.yml`, ADR 0021): already in the catalogue or not, the place found where it says, and a proposed `config/spots.json` entry. Code then sources every field it can (`npm run spot-verify`, ADR 0022): the avalanche region from the EAWS region map and that day's bulletin, the base, lifts and piste km from LiftRadar (or the nearest trailhead, parking or village on OpenStreetMap for a touring spot), the sides from the pistes or the terrain, the ground from OpenStreetMap's land cover, the dog rule from the parks in `config/dog-rules.json` (`unknown` where none is known), and whether ICON-D2 covers the point; the comment shows the entry with a table of each field's source, and what's left in `verify`. It says "Checking…" at once and edits that comment into its result; the issue keeps one result label (`spot-checked`, `spot-duplicate` or `spot-unclear`), and a duplicate is closed. To check a request again, the owner comments `/spot`, or `/spot` followed by notes (better coordinates, the right summit), which the bot follows where they and the request disagree; a closed request, from `/spot` or the label added again, is reopened first. To correct a field of a checked request without a model run, the owner comments `/spot set <field>=<value> ...` (`.github/workflows/spot-set.yml`, ADR 0022), e.g. `/spot set ground=mixed exposure=N,W baseElevationM=900` or `/spot set name="Hala Długa"`: any field but `id`, `verify` and the point (`lat`, `lon`: a new point needs every field sourced again, so `/spot <lat, lon>` checks the request at it), by its name or another (`base`, `top`, `region`), written loosely (`900 m n.p.m.`, `12,5`, `north-east`, `północ`, `kosówka`, `on leash`, `tak`, `null`; the words are in `config/spot-set-words.json`). Code sets the values on the entry in the bot's last result comment, out of `verify`, with "owner (/spot set)" as their source, checks the entry again and replies with what it understood; a value it can't tell, or an entry that no longer passes, is refused with the reason and nothing changes. A later `/spot recheck` applies the owner's `/spot set` values again after the verifiers, so they stay. With the spot's pull request already open, `/spot set` also commits the same values to its branch (`feat/spot-<id>`, as the GitHub App, its hand edits kept) and comments there; the reply says whether it was updated. A checked request with nothing left to verify becomes a pull request by itself (`.github/workflows/spot-accept.yml`), opened by the GitHub App `powdog-spot-bot` so the checks and the review run on it; otherwise the owner comments `/spot accept` (or adds the `spot-accepted` label) to open it anyway, with what's left to verify listed, or closes the request. The pull request adds the entry from the bot's latest result comment (edit the entry there first to correct it), checked again against `main`, and `config/models.json`'s ICON-D2 gap when needed; merging it is the owner's. The bot checks the owner's requests and those the app files (`powdog-suggest[bot]`); others are read by hand.

## Commits: Conventional Commits

`<type>(<optional scope>)<optional !>: <summary>`, summary in the imperative, lowercase, no full stop.

| Type | For | Release |
| --- | --- | --- |
| `feat` | something new people can use | minor |
| `fix` | a bug fix | patch |
| `perf` | faster, same behaviour | patch |
| `docs`, `test`, `refactor`, `style`, `build`, `ci`, `chore` | everything else | none |

Scopes: `worker`, `model`, `notify`, `dashboard`, `menubar`.

A change people must adapt to gets a `!` after the type and a `BREAKING CHANGE:` footer saying what they need to do. It makes a major release.

## Issues and pull requests

The roadmap is the issue list. Issues use one format; the issue forms write it, and when you write the body yourself, use the same headings:

```markdown
### What and why
What should change and why, in plain words. For a bug: what happens, what should, and how to see it.

### Done when
- [ ] A short checklist that says when it is finished

### Blast radius
Optional. What else it touches or could break, and who would notice.

### Parent
Optional. #n, when it is one step of bigger work (also add it as a sub-issue there).
```

Titles are plain words, no type prefix. `.github/workflows/format.yml` checks both: an issue missing "What and why" or "Done when" gets a `needs-format` label and a comment until it's fixed; a pull request without a Conventional Commit title or a `Closes #<issue>` line fails the check.

## Releases

After CI passes on `main`, `.github/workflows/release.yml` tags the commit and publishes a GitHub release if the merges since the last one shipped something (`feat`, `fix`, `perf` or a breaking change). Everything it shipped gets the version's milestone and a "Released in" comment.

## Checks

```sh
npm ci
npm test
```

## Conventions

- GitHub Actions are pinned to a full commit SHA with the version in a comment; Dependabot proposes updates. Its pull requests are the one exception to "every pull request closes an issue"; rename their titles to this style when merging (`ci: bump checkout to v7.0.1`).
- Comments explain *why*, not *what*.
