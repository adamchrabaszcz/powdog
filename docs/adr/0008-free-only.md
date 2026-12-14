# 0008. Free only

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-11-29, GitHub Actions added to the free services (ADR 0012)
- Changed: 2026-12-14, LiftRadar added to the free services (ADR 0018)

## Context
powdog is a personal tool first. It should cost nothing to run, and adding a paid piece should be a conscious choice rather than drift.

## Decision
Use only free services and free tiers: Cloudflare Workers, KV, D1, Access and Workers AI; GitHub Actions for the scheduled collector (free for a public repository, ADR 0012); Open-Meteo; the EAWS feed; LiftRadar (ADR 0018); ntfy; SwiftBar. Every scheduled run, API call, KV write and D1 query is counted against those limits. A paid service, API or plan needs a new record that supersedes this one.

## Consequences
- Some choices are weaker than paid ones (the AI model, rate limits), and the code works around them (batching, shared digests).
- The review checks the free budget on every pull request (`AGENTS.md`).
