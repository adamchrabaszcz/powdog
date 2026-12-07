# 0007. Notifications through ntfy, with signed action links

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-12-07, avalanche alerts (#187): when the level at a watched spot (a user's pick of today or tomorrow in any mode, or a near miss the level put out) rises to `alerts.avalancheFrom` (3) or more, a message at the pick alerts' priority, sent before them. Once per rise, remembered per user and spot in KV (`avalanche-alerts:<user>`, written only when it changes), forgotten once a valid bulletin puts the spot below the bar; an ended or unrated bulletin changes nothing, so the evening's expiry never repeats it. The signed action links wait for trips (#5)

## Context
Alerts need to reach the phone and the Mac, and be readable on a Garmin watch that mirrors phone notifications. Native push needs an app. Buttons like "I'm going" and the evening rating must work without a login screen.

## Decision
Send notifications with ntfy (free, iOS and Android apps): each user has a private, random topic. Titles carry the essentials in the first ~40 characters, in plain text, so they read on a watch. Action buttons call the Worker with a signed token that works for one event only. All sending goes through one `notify(user, message)` function.

## Consequences
- No app to build; watches show the text, buttons work on the phone.
- The public ntfy server has rate limits; moving to web push or a self-hosted ntfy only changes `notify` (ADR 0010).
- Token signing keys are Worker secrets, never in the repository.
