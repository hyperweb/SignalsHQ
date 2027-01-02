# Signals HQ

Hyperweb's managed lead generation desks, served from **app.signalshq.ca** instead of claude.ai. The old address, signals.hyperweb.ca, stays attached as an alias: pages redirect to the new address, while the API, Stripe webhook and runner helper keep answering there until everything points at the new one (see `OLD_HOSTS` in server.js).

The HQ and desk pages are the same pages that ran as Claude artifacts. A small runtime (`public/claude-shim.js`) gives them the `window.claude.use(...)` API they were built on, backed by this server:

| Page asks for | Served by |
| --- | --- |
| `db` (shared data, live updates) | Postgres, live updates over server-sent events |
| `user` (who's viewing, can they edit) | Email-link sign-in, roles in the `users` table |
| `sample` (asks Claude) | Anthropic API |
| `mcp` Firecrawl | Firecrawl API |
| `mcp` Crunchbase | Crunchbase API v4 (staff only). Includes the on-demand **Look up on Crunchbase** button on signal cards and leads, saved to `cbLookups`, a collection the server never shows partners or clients |
| `mcp` Mail | Signals HQ's own email through Resend (staff only): onboarding questions, replies, forwarded client emails. No personal mailbox |
| `mcp` Claude Code Remote | Not wired. Runner requests wait for its next pass |

## Who sees what

- **Hyperweb team** (`staff`): HQ, every desk, and People and access. Desks open in team view.
- **Agency partners and clients**: only the desks ticked for them, in client view. "View only" people can look but not change anything.
- Everyone signs in with a one-time link emailed from signin@signalshq.ca. No passwords.

## Deploy on DigitalOcean (one time)

1. **Database.** Databases > Create > PostgreSQL 17, region **Toronto (TOR1)**, smallest plan. Name it `signals-hq-db`.
2. **App.** Apps > Create App > GitHub > `hyperweb/SignalsHQ`, branch `main`. Then Settings > App Spec > Edit, and paste `.do/app.yaml`. This attaches the database, sets the region to Toronto and adds the domain.
3. **Secrets.** In the app's Settings > Environment Variables, fill in each `SECRET`:
   - `RUNNER_TOKEN`: any random string of 40+ characters (e.g. from a password manager). The Claude runner uses it.
   - `RESEND_API_KEY`: all email (see Email below).
   - `RESEND_WEBHOOK_SECRET`: the signing secret (`whsec_…`) of the Resend webhook for received email.
   - `ANTHROPIC_API_KEY`, `FIRECRAWL_API_KEY`, `CRUNCHBASE_API_KEY`.
4. **Domain.** The app lives at app.signalshq.ca (DNS managed in DigitalOcean; signals.hyperweb.ca still works and forwards people there). At the registrar for signalshq.ca, add a `CNAME` record: `app` pointing to the app's `ondigitalocean.app` address (shown under Settings > Domains). DigitalOcean issues the certificate on its own.
5. **First person.** In the app's Console tab, run:
   `node scripts/add-user.js carl@hyperweb.ca staff "Carl Messenger-Lehmann"`
   Then sign in at app.signalshq.ca and add everyone else from **People and access**.

Until `RESEND_API_KEY` is in, sign-in links are written to the app's runtime log instead of emailed.

## Email

Signals HQ runs its own email on its own domains through Resend. It never uses a personal or Hyperweb mailbox.

| What | From | Replies go to |
| --- | --- | --- |
| Sign-in links | `MAIL_FROM`, signin@signalshq.ca | hello@signalshq.ca |
| Lead alerts to desk people | `ALERTS_FROM`, alerts@signalshq.ca | hello@signalshq.ca |
| Onboarding questions to a new client | `ONBOARDING_FROM`, hello@signalshq.ca | `q-<thread>@reply.signalshq.ca`, read back into HQ onboarding |

**Receiving.** reply.signalshq.ca (`MAIL_REPLY_DOMAIN`) has its MX at Resend. Resend posts each message to `POST /api/inbound/resend` (webhook event `email.received`, signed with `RESEND_WEBHOOK_SECRET`). Messages are stored in the `mail` space, which only the Signals HQ team can read. Any address works:

- `q-<thread>@` replies to onboarding questions
- `clients@` forward a client's email here, then use Find forwarded emails in HQ onboarding
- `<desk>-alerts@` subscribe this to tender or news alerts, and set `{"address":"<desk>-alerts"}` on an Alert inbox source

hello@signalshq.ca and the rest of the root domain stay on Google Workspace.

**Lead alerts** (`lib/notify.js`). Every 5 minutes each desk is checked for new Promote or Review signals. They go to the desk's "Lead alerts go to" list (Setup) instantly, as a daily summary after 8 am Eastern (default) or weekly on Monday. The first pass on a desk only records what's there. Every email has a one-click stop link. `LEAD_ALERTS=on` sends; anything else writes what would go out to the runtime log.

**Runner.** `POST /api/runner/mail/send` `{to, subject, body, replyThreadId?}` sends onboarding email (first looks, questions) the same way.

## Moving the data over

`scripts/import.js` loads an export of the claude.ai pages' data (HQ plus each desk) and points desk links at this app. Claude produces the export, so the final move happens at cutover, after which the runner writes here instead.

```
RUNNER_TOKEN=... node scripts/import.js ./export --api https://app.signalshq.ca
```

## Runner API

The scheduled Claude runner reads and writes desk data with `Authorization: Bearer $RUNNER_TOKEN`:

| Call | Does |
| --- | --- |
| `GET /api/runner/spaces` | Lists `hq` and every `desk:<id>` |
| `POST /api/runner/query` `{space, coll, where?, orderBy?, limit?}` | Reads a collection, with each doc's `version` |
| `GET /api/runner/doc?space=&path=` | Reads one doc |
| `PUT /api/runner/doc` `{space, path, data, ifVersion?}` | Replaces a doc |
| `PATCH /api/runner/doc` `{space, path, data, ifVersion?}` | Merges into a doc. `{"__delete__": true}` removes a field |
| `DELETE /api/runner/doc?space=&path=&ifVersion=` | Deletes a doc |

`ifVersion` makes a write fail with 409 if someone changed the doc since it was read.

## Signal sources (managed apart from the desks)

**Signal sources** in the top bar (Hyperweb team only) is where every source is managed, whichever client it's for. Desks never hold source settings; they only receive what sources deliver.

| Piece | What it is |
| --- | --- |
| **Catalog** | One record per source: name, UTM code, listening method, config, kind (account, project or market moment), schedule and status |
| **Packs** | Bundles of sources, e.g. Core and the Arborist pack. Tick a pack for a desk and it gets every source in it |
| **Desk access** | Per desk: packs, territory (towns or regions), daily cap, pause. Per desk and source: From packs, On, Hyperweb only or Off, plus parameters (`areas`, `keywords`, `exclude`, a desk's own alert `address`) |
| **Pool** | Everything a source finds is stored once, de-duplicated, optionally screened by Claude against the source's keep rule, then routed |
| **Activity** | Every run, and where each item went |

**Status lifecycle.** Draft (not running; a manual run fills the pool only) → Testing (runs; delivers as *Hyperweb only*) → Live (clients see it) → Paused or Retired. Setting a source Live releases the held items nobody has acted on.

**Hyperweb only is enforced by the server.** Items marked `hqOnly` are filtered out of every page-data read for partners and clients, can't be changed by them, and never appear in the client tease.

**Listening methods** (configure, don't code): open-data feed (RSS/Atom, GeoJSON or OGC API, ArcGIS, JSON, CSV), page watch, registry compare, alert inbox (emails to an address on reply.signalshq.ca), Claude runner, manual or paid import. The scheduler checks every minute for due feed, page watch, registry and inbox sources; daily, weekly and monthly sources run at 5:40 am Eastern.

**Where items land on a desk.** Account and project signals go to the desk's `signals` collection with `sourceId`, `sourceCode` and `sourceName`, tagged on the card. Market moments go to a `moments` collection and show as their own lane at the top of the Signals tab. Accepting a signal copies `sourceId`, `sourceCode` and UTM values onto the lead, so the scorecard (found, delivered, held, accepted, won) runs per source.

**Seeding.** `npm run seed-sources` loads the Core and Arborist packs from the Maple Hill Tree research and gives the Maple Hill Tree desk both. Re-running it never changes a source's status.

**Runner sources.** The Claude runner asks what's due and pushes what it finds; Signals HQ does the rest:

```
python3 /tmp/shq.py sources-due
python3 /tmp/shq.py push-items facilities-hires @items.json --desk <desk id>
```

| Call | Does |
| --- | --- |
| `GET /api/runner/sources` | The catalog |
| `GET /api/runner/sources/due` | Runner sources that are due, with each desk's territory and parameters |
| `POST /api/runner/sources/:id/items` `{desk?, items, note?}` | Pool, screen and route items |

## Adding a company by hand

The Signals HQ team can use **Add a company** on a desk's Signals tab for one they found themselves. It saves to the desk's `signals` collection with `addedBy` and `via: "Added by hand"`, and the client sees it straight away. A web address already on the desk is blocked, with a button to show or reopen the signal that's there. The team can also change a New signal's rating on its card. Restoring a dismissed signal rated Dismiss moves it to Review, because lead alerts only include Promote and Review. Both controls are hidden from clients and in client view.

## Year in Review

**Year in Review** in the top bar (Signals HQ team only) builds a tap-through, phone-first story of a desk's year: signals found, leads identified, the radar of every contact, top reasons for dismissing, sources, towns, signal types, where leads are now, month by month, and three recommendations for next year. **All desks** builds the same story across every desk, with a desk-by-desk slide, for the team and partners.

- **Numbers** come straight from the desk's data (`signals`, `leads`, `workspace/profile`) for the calendar year, in Eastern time. Items held as *Hyperweb only* are never counted. Recommendations are plain rules over those numbers (`recommend()` in `lib/yearreview.js`), so nothing is made up.
- **Snapshots.** Each build is stored at `hq/yearReviews/<id>`; the client's link keeps showing what was sent. Building again replaces the unsent draft for that desk.
- **Sending** emails the link from hello@signalshq.ca to the desk's lead alert list (editable before sending), with an optional opening note.
- **The link** is public and unguessable (`/y/<id>`, noindex), so clients open it without signing in. The team sees a preview banner and their views aren't counted. Opens and the furthest slide reached show on the Year in Review page.
- **Sound:** the Signals HQ sound mark (a quiet hush and soft pings in step with the sweep), on by default after the first tap, with a mute button that's remembered.
- **On every desk:** in December (this year) and January (last year), each desk shows a large **Your Year in Review** button at the top. It builds that desk's story live, for anyone with access to the desk, at `/desk/<id>/year-in-review`. Partner and client opens are counted on the Year in Review page; the team's aren't. `YEAR_IN_REVIEW=always` keeps the button on all year, `off` hides it.
- Try it locally with fictional sample desks: `node scripts/demo-year-review.js` (refuses to run against a hosted database).

## Desk walkthrough

Clients and partners are offered a short guided walkthrough the first time they open a desk. They can skip it, turn walkthroughs off, or run it again from **Walkthrough** in the top bar. The Signals HQ team isn't offered it automatically.

- `public/walkthrough/desk.tour.js` holds the steps and wording. `walkthrough.js` and `.css` are the engine, shared with other products through the guided-walkthrough skill; don't put desk wording in them.
- Steps point at `data-tour="..."` markers in `pages/desk.html`. If a marker isn't on the page (no plan, no leads yet), that step is left out.
- **When the desk changes:** run `npm run check-tour`. It fails on a missing marker and lists what changed since the steps were last reviewed. For something clients should hear about, add a step with `since: <next version>` and raise `version`: people who've seen the old one get only the new steps.
- What each person has seen is in `user_tours`, kept with their account.

## Run locally

```
createdb signals
export DATABASE_URL=postgres://localhost/signals APP_URL=http://localhost:8080
npm install
node scripts/add-user.js you@hyperweb.ca staff "Your Name"
npm start
```

## Layout

```
server.js              routes: sign-in, pages, page data API, admin, runner API
lib/store.js           document store (set, merge-update, delete, queries, change events)
lib/auth.js            email-link sign-in, sessions, who can open which desk
lib/connectors.js      Firecrawl, Crunchbase and Claude calls made for the pages
lib/mail.js            outgoing email via Resend (or the log when it isn't set up)
lib/inbox.js           received email: webhook, storage, the Mail connector for HQ
lib/notify.js          lead alerts to desk people
lib/sources.js         signal source catalog, packs, desk access, routing, scheduler
lib/methods.js         listening methods: feed, page watch, registry, alert inbox
lib/views.js           sign-in, desk chooser, People and access, page wrapper
pages/hq.html          Signals HQ page
pages/desk.html        Signals Desk page (one copy serves every desk)
pages/sources.html     Signal sources page (catalog, packs, desk access, activity)
public/claude-shim.js  window.claude runtime for the pages
.do/app.yaml           DigitalOcean App Platform spec
```

## Plans, leads and billing

Each client desk can have a plan. A desk with no plan (Hyperweb's own desks) isn't metered.

| Plan | Leads a month | Price a month |
| --- | --- | --- |
| Starter | 10 | $950 |
| Growth | 25 | $2,000 |
| Scale | 50 | $3,500 |

**90-day pilots:** 30 leads over 90 days, paid once with setup included: **2026** at $3,500, **2027** at $5,000. Clients just see "90-day pilot". The Signals HQ team sets it from the desk (clients can't pick it). It never renews: at day 90 unused leads expire and nothing more can be accepted until the team sets a monthly plan. Converting early starts the new plan that day and carries the leftover leads for one month.

- **Accepting a signal uses one lead** (`leads/<signalId>` being created, from the desk, the API or the runner). A signal is only ever charged once. With no leads left the accept is refused (`out_of_leads`, HTTP 402) and the desk offers an upgrade or a top-up.
- **Draw order:** rolled-over leads, then this month's plan leads, then top-ups. Unused plan leads roll over for one month; top-up leads stay until used.
- **Top-ups:** $125 a lead in blocks of 5 or 10, always dearer than any plan's own rate, so the desk pushes the upgrade.
- **Upgrades** apply at once: the client pays the difference in monthly price and gets the extra leads straight away. **Smaller plans** apply at the next renewal.
- **Lead history** (`lead_ledger`): every lead added or used, with who and when. It is the acceptance audit trail and the balance.
- **Hyperweb team** (on the desk, Get more leads): set a plan without charging (including custom plans), credit back a replacement lead, or correct the balance with a reason. **People and access** lists every desk's plan and the purchases waiting to be invoiced.

### Stripe (card payments)

Without Stripe keys, purchases are added straight away and wait in People and access as To invoice (bill them in QuickBooks Online Canada). With Stripe:

1. `STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.js` creates the products and CAD prices (plans, setup fee $1,500, pilot setup $750, extra lead $125). Run it again with the live key when ready.
2. Stripe Dashboard > Developers > Webhooks > add `https://app.signalshq.ca/api/stripe/webhook` with: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`.
3. In the app's environment: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and either `STRIPE_AUTOMATIC_TAX=true` (if Stripe Tax is set up) or `STRIPE_TAX_RATE_ID` (an HST tax rate made in Stripe).
4. Turn on the Customer portal (Settings > Billing > Customer portal) so clients can update their card and see invoices.

Clients start a plan from the desk (Stripe Checkout, plan plus setup fee), top up through Checkout, and upgrade with a one-off invoice charged to their card. Stripe events turn payments into leads; a payment is only ever granted once.
