# 0020. Who may sign in: ask for access, the admin accepts

- Status: Accepted
- Date: 2026-12-22

## Context
Access lets only the owner sign in (ADR 0019); to open powdog up, someone has to decide who may (#260). The options:
- **Anyone with an email**, by Access's one-time code. Simple, but anyone can take a seat, and spam or a script can fill them.
- **An invite list** the owner keeps by hand in Access. Safe, but nobody can ask, and every email is typed in by hand.
- **A request step:** someone asks with their email, the admin accepts or turns them down.

What we weighed:
- **Spam and abuse:** a public form is the only public write; bots and floods must not fill D1 or the admin's phone.
- **The free Zero Trust plan's 50 seats:** everyone who signs in takes one, accepted or not (ADR 0008: free only).
- **Personal data:** each user adds an email, a home base and an ntfy topic to D1 (ADR 0009); a request adds an email.
- **Notification volume:** one message per request at most, bounded by the limits.
- **What's stored about you** has to say what a request keeps, and for how long.

How an accepted email gets past Access (#270): the Worker adds it to an Access group the policy includes, through Cloudflare's API; or Access lets anyone with a one-time code in and the Worker keeps a list of accepted users. The second needs no token, but everyone who signs in takes a seat, accepted or not.

## Decision
- **A request step:** anyone may ask at `/ask`, a public page outside Access linked from the landing page; the admin accepts or turns the request down on `/app/requests`, behind Access. Self-service without the admin is not in it.
- **An Access group holds the accepted emails** and the app's Access policy includes it, so only accepted people ever reach the sign-in and take a seat. Accepting adds the email to the group (read, then written back with its rules kept) and only then deletes the request, so a failure keeps it. Accepts run one at a time under a lock in D1: a second waits for the first (up to 10 s, else it answers "try again" and keeps its request), so two never write the group back over each other; the lock expires only for a run that crashed. The accepted person's user row is still made at their first sign-in. The seats are shown as a count on the admin's page, nothing blocked.
- **The token** is a Cloudflare API token with "Access: Organizations, Identity Providers, and Groups Write" on this account, the narrowest permission Cloudflare has for groups, a Worker secret (`ACCESS_API_TOKEN`); chosen over a Zero Trust list, which would need the broader Zero Trust write permission.
- **The admin** is one email, the `ADMIN_EMAIL` secret, signed in through the browser; anyone else, and every service token, gets a 404 on the admin's routes.
- **Guards on the form:** Cloudflare Turnstile (free) on every post, checked by the Worker, with no visitor address sent on; the Worker's own Origin (the page sends `referrer-policy: same-origin`, as `no-referrer` makes a form post's Origin `null`); the email's shape; one waiting request per email; at most 10 requests an hour and 50 waiting (core defaults). No honeypot, no limit per address. The page's own policy lets in Turnstile's script and frame and posts only to itself; the app's and the landing page's stay as they were (ADR 0015, 0019).
- **The same answer:** a new email, one waiting, a user's and the admin's all hear "thanks"; while the limits are full everyone hears "busy". The answer never says whether an email is known. Only a new one is stored and notified. Only stored (new) requests count toward the hourly limit, so right at its edge someone who solves Turnstile could tell a known email from a new one by whether the next answer turns "busy"; accepted as low risk (one Turnstile solve per probe, the counter at exactly the edge) rather than a counter in KV against the free writes.
- **What's stored:** a request keeps the email and when it asked, until the admin decides; accepted or turned down, it's deleted. The ask page and More's "What's stored about you" say so.
- **The admin is told by ntfy** (ADR 0007) on the owner's topic: "Someone asked for access", how many wait and a link to the requests; never the email.
- **Release order:** apply migration 0005, set the vars and secrets, deploy, then add the group to the app's Access policy. Until the widget, its secret and the admin are set, `/ask` says asking isn't open yet.

## Consequences
- Only the admin can let someone in; a second admin or other roles need a new decision.
- Removing someone who was accepted (from the group, and their data) is a later issue.
- The API token is a new secret to keep and renew; a leaked one could change the account's Access setup, so it's limited to this account and that permission.
- Each request is one D1 row for a short while and at most one ntfy message; all within the free tiers.
