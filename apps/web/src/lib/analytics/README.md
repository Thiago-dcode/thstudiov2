# Product analytics (GA4)

What we measure: **acquisition → sign-up → activation (first portfolio published within 7 days) → paid.**

Two sources, each the authority for different things:

| Source                         | Authoritative for                                                                                                  | Where                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| **Postgres `user_milestones`** | Did a user reach a funnel step, and when. Cohorts, activation, time to publish, free → paid.                       | `docs/analytics/metrics.sql` (local, not in git) |
| **GA4**                        | Where users came from (source / medium / campaign), page journeys, client interactions (share, pricing, checkout). | GA4 property, explorations below                 |

Funnel milestones are **decided by the server** and stored in Postgres, then sent to GA **exactly once** by the browser that claims them. Client events fire **only on API-confirmed results**. Nothing runs without analytics consent, and nothing personal reaches GA.

---

## Files

| File                                          | Runs on     | Role                                                                                                                            |
| --------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `events.ts`                                   | both        | `AnalyticsEvents`: every event name and its exact params. The single source of truth. Also the `a11_ae` flash-cookie constants. |
| `track.ts`                                    | browser     | `trackEvent`, `setAnalyticsContext` (`gtag('set')`), `setUserProperties`, and the one transport (`send`). Never throws.         |
| `debug.ts`                                    | browser     | Local debug transport switch.                                                                                                   |
| `once.ts`                                     | browser     | Per-tab dedupe keys in sessionStorage (`a11:ga-once:`), in-memory fallback. Used through `trackOnce`.                           |
| `milestones.ts`                               | browser     | `requestMilestoneClaim()` / `onMilestoneClaimRequest()` (window event `a11:milestones-claim`).                                  |
| `milestone-reporter.tsx`                      | browser     | Claims milestones and sends them. Mounted by the gate.                                                                          |
| `google-analytics.tsx`                        | browser     | `GoogleAnalyticsGate`: consent, gtag bootstrap, page views, identity, login flash, reporter.                                    |
| `gtag.ts`                                     | browser     | gtag bootstrap, start/stop on consent, `sendPageView` (sanitized URL + `page_category`).                                        |
| `page-location.ts`                            | browser     | What GA may see of a URL (tokens, atelier slugs, query).                                                                        |
| `opt-out.ts`                                  | browser     | `?ga_optout=1` per-browser opt-out.                                                                                             |
| `enabled.ts`                                  | server-only | `getAnalyticsId()` (prod-only gate), `isAnalyticsDebugEnabled()`.                                                               |
| `user-id.ts`                                  | server-only | `getAnalyticsUserId(session)` (HMAC), `isInternalSession(session)`.                                                             |
| `app/api/analytics/milestones/claim/route.ts` | server      | The claim proxy (Route Handler) to `POST /api/v1/analytics/milestones/claim`.                                                   |
| `@repo/common-lib/utils/page-category`        | both        | `classifyPageCategory(pathname, locales)`.                                                                                      |
| `@repo/common-lib/constants/milestones`       | both        | Milestone names, keys, the 7-day window.                                                                                        |

---

## Event reference

**Source**: _client_ = fired by the browser after the API confirmed the action. _milestone_ = recorded by the api/worker in `user_milestones`, sent by `MilestoneReporter` when claimed (params also carry `achieved_at`, the ISO server timestamp).

Every event also inherits `page_location`, `page_referrer`, `page_category` from the last page view's `gtag('set')`, plus `user_id` / `traffic_type` when set.

### Acquisition and auth

| Event             | When it fires (and why there)                                                                                                                                                                                                  | Where                                                            | Params                                            | Source    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------- | --------- |
| `page_view`       | Every route change, manual (enhanced-measurement page changes are off). Sanitized URL. Deduped per location.                                                                                                                   | `gtag.ts` `sendPageView` (from the gate)                         | `page_location`, `page_referrer`, `page_category` | client    |
| `sign_up_started` | Email: the register action created the (unverified) account. Google: the register page's Google button got the provider URL back. Not on field focus (that counted bounces), and not from the login page (not signup intent).  | `register-form.tsx`, `oauth2-strategy.tsx` (`intent="register"`) | `method`: `email` \| `google`                     | client    |
| `sign_up`         | The account became real: first 2FA code verified (email), the wait-list pre-validated device path, or an OAuth callback that **created** the account. Never on form submit.                                                    | api `AuthService` → `user_milestones`                            | `method`: `email` \| `google`, `achieved_at`      | milestone |
| `login`           | Email: the login action returned a token, or 2FA succeeded for an existing (`!is_new`) account. Google: the callback for an **existing** account sets the `a11_ae` flash cookie; the gate reads it once, deletes it and fires. | `login-form.tsx`, `twoFa-form.tsx`, gate (flash)                 | `method`: `email` \| `google`                     | client    |

### Activation

| Event                       | When it fires (and why there)                                                                                                                                                                                                                                                                                                                  | Where                                       | Params                                                                                                          | Source    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------- |
| `profile_completed`         | The profile-status row just written has every `PROFILE_STATUS_FLAGS` flag true. Not from the admin backfill job.                                                                                                                                                                                                                               | api `ProfileStatusService.applyUpdate`      | `achieved_at`                                                                                                   | milestone |
| `artwork_uploaded`          | Only in the tab that started the upload, when that media's `CREATE_UPDATE_MEDIA` notification says `COMPLETED` (processed and moderated, not just accepted). Once per media id per tab (`trackOnce`).                                                                                                                                          | `media.provider.tsx`                        | `media_type`: `image` \| `video` \| `gif`, `ai_metadata_requested`: boolean                                     | client    |
| `first_artwork_uploaded`    | The worker marked the account's first media COMPLETED and unblocked. Replaces the old `media_count === 0` guess (fired before processing, could re-fire, could miss).                                                                                                                                                                          | worker `MediaProcessor`                     | `media_type`, `artwork_count` (completed media at that moment), `achieved_at`                                   | milestone |
| `ai_metadata_generated`     | `GENERATE_MEDIA_METADATA` arrives `COMPLETED` with a `seo_generated_at` different from the one held when **this tab** requested it. Once per (media, stamp).                                                                                                                                                                                   | `media.provider.tsx`                        | `media_type`, `trigger`: `upload` \| `single` \| `bulk`                                                         | client    |
| `portfolio_created`         | The create action returned the saved portfolio.                                                                                                                                                                                                                                                                                                | `create-update-portfolio.provider.tsx`      | `artwork_count` (item slots in the form), `is_published` (saved row active and not blocked)                     | client    |
| `portfolio_published`       | Create: the saved portfolio is live. Edit: it went hidden → live. Atelier toggle: the **success** response is `is_active` and the card was hidden and not blocked.                                                                                                                                                                             | same provider; `portfolio-atelier-card.tsx` | `publish_source`: `create` \| `edit` \| `toggle`, `artwork_count` (not on `toggle`: the list data has no count) | client    |
| `first_portfolio_published` | A portfolio of the user matches the listed predicate (`LISTED_PORTFOLIO_PREDICATE`, i.e. active and not blocked) after create, update or status change, for the first time ever.                                                                                                                                                               | api `PortfolioService`                      | `artwork_count` (media + collection items), `hours_since_signup`, `achieved_at`                                 | milestone |
| `first_collection_created`  | A collection of the user matches the listed predicate (`LISTED_COLLECTION_PREDICATE`: active, not blocked, at least one visible media) after create, update or status change, for the first time ever. A hidden or draft collection does not count: it records when first made visible (i.e. "first collection visible on the artist's page"). | api `CollectionService`                     | `artwork_count` (collection media), `hours_since_signup`, `achieved_at`                                         | milestone |

### Distribution

| Event                    | When it fires (and why there)                                                                                                                                                                                                   | Where                                                                        | Params                                                                                                                                                     | Source |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `portfolio_link_copied`  | The **owner** shared their own work: share-kit copy (link or badge), the artist-page Share button, the gallery copy/share. Only after the clipboard write or native share actually succeeded (a dismissed sheet sends nothing). | `copy-field.tsx`, `tracked-share-button.tsx`, `tracked-gallery-provider.tsx` | `surface`: `share_kit` \| `artist_page` \| `gallery`, `method`: `copy` \| `native`, `content_type`: `profile` \| `badge` \| `media` (`portfolio` reserved) | client |
| `share` (GA recommended) | Same buttons, used by anyone who isn't the owner (a visitor spreading the work).                                                                                                                                                | `tracked-share-button.tsx`, `tracked-gallery-provider.tsx`                   | `method`, `content_type`: `profile` \| `media` (`portfolio` reserved)                                                                                      | client |

Owner detection compares the session username with the page's username (case-insensitive) in the browser; the username itself is never sent.

### Monetization

| Event                             | When it fires (and why there)                                                                                                                                                                                                                                                                                                                                                           | Where                                                                          | Params                                                                                                                                                                           | Source    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `pricing_viewed`                  | The plan list mounted. Once per pathname per tab session.                                                                                                                                                                                                                                                                                                                               | `plans/components/pricing-viewed.tsx` (rendered by the server `plan-list.tsx`) | `surface`: `onboarding` \| `settings`, `current_plan`: plan `unique_identifier` or `none`                                                                                        | client    |
| `begin_checkout` (GA recommended) | The initiate-subscription action returned `ok`, before navigating (Stripe redirect or a direct plan change). An error sends nothing.                                                                                                                                                                                                                                                    | `plan-subscription.provider.tsx`                                               | `plan_id` (`free`\|`plus`\|`pro`), `billing_cycle` (`monthly`\|`quarterly`\|`yearly`\|`lifetime`), `value`, `currency`: `EUR`, `has_trial` (an active, unredeemed trial benefit) | client    |
| `subscription_started`            | The Stripe webhook saw a Stripe subscription `active` or `trialing` for the first time. Deduped by the Stripe subscription id (key `subscription_started:<id>`): renewals, trial → active, plan changes and upgrades all update that same subscription, so they never record again. Only a new Stripe subscription (a first purchase, or re-subscribing after churn) records a new row. | api `WebhookProcessor.handleSubscriptionUpdate`                                | `plan_id`, `billing_cycle`, `value`, `currency`: `EUR`, `is_trial`, `transaction_id` (Stripe sub id), `achieved_at`                                                              | milestone |

### Legacy (kept, now typed)

| Event                                           | When                                                            | Params                                                                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `waitlist_opened`                               | The wait-list dialog opened from a registration CTA.            | none                                                                                                                       |
| `waitlist_joined`                               | The wait-list action succeeded.                                 | `already_exists`                                                                                                           |
| `artist_invite_clicked`                         | A visitor clicked "create your portfolio" on an artist's pages. | `surface`: `header` \| `end_of_content` \| `contact_success` \| `footer`                                                   |
| `artist_contact_opened` / `artist_contact_sent` | Contact dialog opened by a non-owner / message sent.            | `surface`: `profile` \| `header_menu` \| `about` \| `empty_state` \| `service_list` \| `service_detail` \| `artist_footer` |

`signup_started` (the old field-touch event) is gone; historic data keeps it. The client-side `sign_up` on form submit is gone: `sign_up` is now only the milestone.

### `page_category`

From `classifyPageCategory(pathname, SUPPORTED_LOCALES)` (`packages/common-lib/src/utils/page-category.ts`). One leading locale segment (`/es`, `/pt`, `/en`, any case) is ignored.

| Value         | Paths                                                                             |
| ------------- | --------------------------------------------------------------------------------- |
| `marketing`   | `/`, `/about`, `/faqs`, `/for/*`, `/support`, `/wait-list/*`                      |
| `auth`        | `/auth/*`                                                                         |
| `onboarding`  | `/get-started/*`                                                                  |
| `app`         | `/atelier/*`                                                                      |
| `directory`   | `/artists`, `/portfolios`                                                         |
| `legal`       | `/legal/*`                                                                        |
| `artist_page` | a first segment that is username-shaped and not reserved (`/{username}/…`)        |
| `other`       | anything else (`/report`, `/email-preferences/*`, reserved but unmapped segments) |

Every key of `PAGE_CATEGORY_BY_SEGMENT` must be a reserved username (a common-lib test enforces it), so a category can never shadow an artist. New top-level routes join `RESERVED_USERNAMES` anyway; add them to the map if they belong to a category.

---

## Milestones: recording and the claim

**Recording.** `user_milestones` has one row per `(user_id, key)` (unique constraint). Keys are the milestone name, except `subscription_started:<stripe_subscription_id>`. Each recording point does `INSERT … ON CONFLICT (user_id, key) DO NOTHING`, so retries, queue re-runs and races can't duplicate. Every recorder call is wrapped: a failure logs `Milestone record failed` (`channel=user-milestones`, `operation=milestone-record`, `warn`) and **never** breaks the parent (2FA, OAuth, upload, portfolio save, webhook).

**Claim.** `MilestoneReporter` (in the root layout's gate) calls `POST /api/analytics/milestones/claim` (Next Route Handler), which proxies to the api's `POST /api/v1/analytics/milestones/claim` with the session's bearer token. The api runs one statement:

```sql
UPDATE user_milestones SET claimed_at = now()
WHERE user_id = $1 AND claimed_at IS NULL AND achieved_at > now() - make_interval(days => 7)
RETURNING key, params, achieved_at
```

Only one caller ever gets a given row, so each milestone fires **once, in one tab**, across tabs, reloads and devices. The browser then sends `trackEvent(name, { ...params, achieved_at })`.

- **When it claims**: on mount, on route change (at most every 30 s), and on `requestMilestoneClaim()` (coalesced, one request in flight). Callers: a COMPLETED upload, a portfolio save or toggle, a collection save or toggle, and every socket notification (`user-notifications.provider.tsx`).
- **Only when** signed in, analytics consent granted and a working transport exists (gtag.js **loaded and running**, checked via `window.google_tag_manager` on mount, on consent grant and after `onLoad`, re-checked for up to 5 s; or debug). A blocked or stubbed gtag.js never claims. Otherwise **no request**: the rows stay unclaimed.
- **7-day window**: rows older than 7 days are never sent to GA. Postgres keeps them, so metrics don't lose anything.
- **Session scoped**: the api route takes no user id; an admin token claims only the admin's rows.
- **Why a Route Handler, not a server action**: an action called on mount can come back with a revalidated RSC tree and re-render the page. The handler returns JSON only, is `force-dynamic`, `Cache-Control: no-store`, never revalidates, and rejects a cross-origin `Origin` with 403.
- **Backfill**: the migration inserted already-claimed rows (`params.backfilled = true`, `claimed_at = now()`) for every existing user's past state, so nobody gets a bogus "first" event on their next edit. Backfilled rows are never sent to GA. See `docs/analytics/metrics.sql` (local only, gitignored) for which metrics keep them. `first_collection_created` was backfilled the same way by its own migration (`…-backfill-first-collection-created-milestone`), using the listed-collection predicate written out.

**Logs**: `Milestone recorded` (info, only on insert), `Milestone record failed` (warn), `Milestones claimed` (api, info, only when non-empty). The web route logs only failures: `Milestone claim rejected` (warn, cross-origin), `Milestone claim failed` (warn on api 4xx, error on 5xx/network). Channel `web`, operation `milestone-claim`. The two sides correlate on `user_id`.

---

## Privacy rules

- **No personal data in any hit**: no email, username, name, token, phone, raw `public_id` or internal numeric id, in params or in `gtag('set')`. URLs are rebuilt by `page-location.ts`: query keeps only `utm_*`; `/wait-list/<token>` and `/email-preferences/<token>` become `:token`; `/atelier/*/edit/<slug>` becomes `:slug` (private drafts); the hash is dropped. Artist usernames stay in public page paths (they are public, and the user decided to keep them).
- **User-ID**: `user_id = HMAC-SHA256(public_id, ANALYTICS_USER_ID_KEY)` as hex, first 32 characters, computed on the server (`user-id.ts`) and passed to the gate as a prop. `public_id` is linkable (it appears in public storage keys), so it is never sent raw. No key or no session → no User-ID (fail closed). It follows the session the layout rendered with: on logout, a forced logout or a session swap the gate sends `user_id: null` (only if one was set earlier on that page).
- **Edge cache**: `user_id` comes only from a valid session, and auth-cookie requests are never edge-cached, so the signed-out cached HTML is byte-identical with or without the key.
- **User property** `signed_in`: `'true'` / `'false'`.
- **`traffic_type: 'internal'`** (event-scoped, via `gtag('set')`) for ADMIN and SUPPORT sessions; cleared when the session isn't staff. GA's internal-traffic data filter matches this parameter.
- **Forbidden param names** (GA reads them as attribution or identity): `source`, `medium`, `campaign`, `term`, `content`, `user_id` (as an event param), `session_id`. That is why `portfolio_published` uses `publish_source`.
- **Consent**: gtag.js is requested only after the visitor grants `analytics` in the cookie banner (`a11_consent`). Advertising signals are always denied. Withdrawing consent stops hits in place and wipes `_ga*` cookies. `trackEvent` re-checks consent on every call. No consent → no claim request either.
- **Opt-out**: `?ga_optout=1` once per browser (localStorage), `?ga_optout=0` to undo. Use it on your own browsers.
- **`a11_ae` flash cookie**: set by the OAuth callback only for an **existing** account and only when the request's `a11_consent` already grants analytics. Value `login:google`, `Max-Age=60`, `Path=/`, `SameSite=Lax`, `Secure` in production, not httpOnly (the gate must read it). Read once, deleted, reported once.
- **Production only**: `getAnalyticsId()` returns the GA id only on the canonical origin (`isIndexableEnv()`), so local and preview builds never send to the production property.

---

## Adding an event

1. **Map entry** in `events.ts`: name (snake_case, stable) and the exact param types. Reuse an existing param name if it means the same thing (`method`, `surface`, `content_type`…). Check the forbidden names above. No personal data.
2. **Call site**: `trackEvent("name", { … })` where the **API has confirmed** the action (an action's `result.data`, a socket payload, a success response), never on intent alone. Need dedupe across reloads? Use `trackOnce("name:" + opaqueId, "name", { … })`: the key is only consumed when the hit actually went out, so a call made before consent can be retried (subscribe to `onAnalyticsReady`, as `PricingViewed` does). A Server Component can't call it: render a small new client component (like `PricingViewed`) with plain props; never add `"use client"` to an existing server component.
3. **Is it a funnel step that must be exact?** Make it a milestone instead: add the name to `MILESTONE_NAMES` (common-lib), its params to `MilestoneParams`, record it server-side with the wrapped recorder, and add the event to the map as `Milestone<…>`. Call `requestMilestoneClaim()` where the browser learns it may have happened.
4. **Custom definition** in GA (Admin → Data display → Custom definitions) if a param should be a report dimension or metric. Use the param name verbatim. Event-scoped unless it describes the user.
5. **Document it** in the tables above, and verify locally (below).

---

## Local verification

1. In the root `.env`: `ANALYTICS_DEBUG=1` and `CONSENT_PREVIEW=1`. Leave `NEXT_PUBLIC_GA_ID` unset (debug is off whenever a GA id is in use, and always on the canonical origin).
2. `pnpm dev`, open the site, **accept analytics** in the banner. Without consent nothing logs and nothing is claimed (that's the negative check).
3. DevTools console, filter `\[analytics\]`. Every hit logs one line: `[analytics] event <name> {params}`, `[analytics] set {…}`, `[analytics] set user_properties {…}`.
4. Journey: register + code (`sign_up_started`, then `sign_up`), upload an image (`artwork_uploaded`, `first_artwork_uploaded`; reload → nothing new), generate AI metadata (`ai_metadata_generated`), create an active portfolio (`portfolio_created`, `portfolio_published`, `first_portfolio_published`; toggle off/on → `portfolio_published` only), create an active collection (`first_collection_created`; toggle off/on or a second collection → nothing new), copy the share-kit link (`portfolio_link_copied`), open plans (`pricing_viewed`), start checkout (`begin_checkout`; after the Stripe CLI webhook, `subscription_started` on the next claim), log out (`set {user_id: null}`), two tabs (each milestone in one tab only).
5. Negative: reject consent (no lines, no `/api/analytics/milestones/claim` in the Network panel, rows stay unclaimed in `user_milestones`), block `googletagmanager.com` (app works, no errors), `?ga_optout=1` (nothing).

---

## GA4 property configuration

### Already applied (by Admin API)

| Setting                                | Value                                                                                                                                                                                                                                                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event data retention                   | **14 months**                                                                                                                                                                                                                                                                                                        |
| Enhanced measurement                   | **Page changes based on browser history: OFF** (the app sends page views by hand with sanitized URLs). Scrolls, outbound clicks, site search, form interactions, file downloads, video engagement stay on.                                                                                                           |
| Currency                               | **EUR**                                                                                                                                                                                                                                                                                                              |
| Key events                             | `sign_up`, `first_portfolio_published`, `subscription_started`, all counted **once per event**. Older key events (`first_artwork_uploaded`, `portfolio_created`, `waitlist_joined`, `artist_contact_sent`, …) were left as they were. `first_collection_created` is **not** a key event yet: manual task, see below. |
| Custom dimensions (event scope)        | `page_category`, `method`, `media_type`, `surface`, `plan_id`, `billing_cycle`, `publish_source`, `content_type`, `trigger`                                                                                                                                                                                          |
| Custom dimensions (user scope)         | `signed_in`                                                                                                                                                                                                                                                                                                          |
| Custom metrics (event scope, standard) | `artwork_count`, `hours_since_signup`                                                                                                                                                                                                                                                                                |
| Reporting identity                     | Blended (unchanged)                                                                                                                                                                                                                                                                                                  |

### Manual steps in the GA UI (no API)

Admin is the gear icon, bottom left. Property column.

1. **Unwanted referrals** (so Stripe Checkout and Google sign-in don't steal the session source):
   Admin → Data collection and modification → **Data streams** → the web stream → **Configure tag settings** → _Show all_ → **List unwanted referrals** → _Add condition_: match type **Referral domain contains** `checkout.stripe.com`; _Add condition_ (OR): **Referral domain contains** `accounts.google.com` → **Save**.
2. **Internal traffic rule** (staff sessions):
   Same tag settings → **Define internal traffic** → **Create** → Rule name `Staff sessions`, `traffic_type` value **`internal`**, IP address: match type **IP address equals** with a placeholder such as `0.0.0.0` (the UI requires one IP condition; the app sets `traffic_type` itself, so the IP is irrelevant) → **Create**.
3. **Internal traffic data filter**: Admin → Data collection and modification → **Data filters** → the predefined **Internal Traffic** filter (or _Create filter_ → _Internal traffic_): operation **Exclude**, parameter value `internal`, state **Testing** → **Save**. In Testing, matching hits are only tagged (dimension _Test data filter name_), not dropped.
   Verify after the deploy: sign in as an admin, browse, then in an exploration break down by _Test data filter name_ and confirm only staff hits match. Then set the filter to **Active** (this deletes matching data from then on, irreversibly).
4. **Developer traffic filter**: Data filters → **Create filter** → _Developer traffic_ → operation **Exclude**, state **Testing** → **Save**. (Matches hits sent with `debug_mode`/DebugView. Leave it in Testing unless DebugView sessions start polluting reports.)
5. **Explorations** (Explore → **Funnel exploration**; build each by hand):
   - **Acquisition: marketing → sign-up.** Steps: (1) `page_view` with parameter `page_category` = `marketing`; (2) `sign_up_started`; (3) `sign_up`. Open funnel **off**. Each step **Indirectly followed by**. Breakdown: _Session source / medium_ (and _Session campaign_). Segment out `traffic_type = internal` until the filter is active.
   - **Activation (7 days).** Steps: (1) `sign_up`; (2) `first_artwork_uploaded`; (3) `portfolio_created`; (4) `first_portfolio_published`; (5) `first_collection_created`; (6) `portfolio_link_copied`. Make funnel **elapsed time**: step 1 → last within **7 days**. Indirectly followed. Breakdown: _First user source / medium_ (activation by channel, via the User-ID-joined users). Optional extra step variant: `portfolio_published` with `publish_source` = `create` / `edit` / `toggle` to see which path publishes.
   - **Monetization.** Steps: (1) `pricing_viewed`; (2) `begin_checkout`; (3) `subscription_started`. Indirectly followed. Breakdown: `plan_id`, `billing_cycle`, `surface` (step 1).
6. **Key event `first_collection_created`**: Admin → Data display → Events (or Key events) → New key event → name `first_collection_created`, counting **once per event**. The event appears in the list only after the first hit, so creating it by name up front is the reliable path. The custom metrics `artwork_count` and `hours_since_signup` are already registered, so no new custom definition.
7. **Annotation** on the deploy date: "Analytics v2 events live" (Reports → any time-series card → annotations), if the orchestrator didn't add it.

---

## Metric definitions

Postgres is authoritative; GA is for channels and campaigns. Queries in `docs/analytics/metrics.sql`, a local file that is deliberately not in git. Staff accounts are excluded.

| Metric                           | Definition                                                                                                                                                                                                                                                                                                                                                                                           | Source                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Marketing visitor → registration | Users with a `page_view` where `page_category = marketing` ÷ those of them with `sign_up`. By session source / medium / campaign. Artist-page-only visitors are excluded by construction.                                                                                                                                                                                                            | GA (exploration 1)                                                                  |
| Registration → first upload      | `first_artwork_uploaded` users ÷ `sign_up` users, by signup cohort week.                                                                                                                                                                                                                                                                                                                             | Postgres §1                                                                         |
| **7-day activation (primary)**   | Share of a cohort with `first_portfolio_published.achieved_at − sign_up.achieved_at ≤ 7 days`.                                                                                                                                                                                                                                                                                                       | Postgres §2                                                                         |
| Median time to first publish     | `percentile_cont(0.5)` of that interval, among publishers.                                                                                                                                                                                                                                                                                                                                           | Postgres §3                                                                         |
| Sharing rate                     | Published users with a `portfolio_link_copied` ÷ published users.                                                                                                                                                                                                                                                                                                                                    | GA (User-ID)                                                                        |
| AI adoption                      | Active artists with ≥ 1 `llm_tokens_usage` row in the period ÷ active artists.                                                                                                                                                                                                                                                                                                                       | Postgres §5                                                                         |
| Free → paid                      | **Distinct** `user_id`s with any `subscription_started:*` row ÷ signups, by cohort. Never count rows: there is one row per Stripe subscription, so a user who re-subscribes after churning has several, and the backfilled rows (`params.backfilled = true`, already claimed, never sent to GA) are one per historic `plan_subscriptions` row with a Stripe id, which can include past plan changes. | Postgres §4                                                                         |
| 7 / 30-day meaningful retention  | Share of a cohort that, between day 1 and day 7 (or 30), completed a media item, created or updated a portfolio, or got a public portfolio visit. Not DAU.                                                                                                                                                                                                                                           | Postgres §6 (first two signals); GA for visits (`artist_page` views of their pages) |
| Activation by channel / campaign | GA first-user source / medium / campaign × `first_portfolio_published` within 7 days.                                                                                                                                                                                                                                                                                                                | GA (exploration 2). Postgres has no channel data.                                   |

---

## Prod rollout

1. **Migration first** (`infrastructure/scripts/dbcli-prod.sh migrate`), then deploy. Old code ignores the table; new code never meets a missing table (a missing table would 5xx the claim and mail admins as `critical`). Sign-ups in the minutes between migrate and deploy get no `sign_up` row.
2. Prod `.env`: `ANALYTICS_USER_ID_KEY` = 32 random bytes, hex (`openssl rand -hex 32`). User-ID stays off until it is set. Never rotate it casually: a new key splits every user in GA. Never set `ANALYTICS_DEBUG` in prod (it is ignored there anyway).
3. Purge Cloudflare after the deploy (the root layout changed).
4. Not between 2026-12-02 and 2026-12-04 (Product Hunt launch).
5. The `first_collection_created` backfill migration runs **before** the deploy, for the same reason: deploying first would let existing collectors record bogus, claimable rows that the backfill's `ON CONFLICT DO NOTHING` would then keep.
6. After the deploy: admin account → Realtime / DebugView for event names and params → activate the internal-traffic filter (step 3 above).

---

## Known limitations

- **Consent denied or a blocker active**: events are lost (by design). Milestones are **not** consumed: the reporter only claims once the real gtag.js has loaded, so a browser that blocks gtag.js leaves its rows unclaimed (they age out of the 7-day window). Exception: a blocker that lets gtag.js load but blocks the collect endpoint (some DNS block lists) still claims, and those hits are lost. Postgres still has every row.
- **Late claims**: a milestone claimed in a later session is attributed to that session (its `achieved_at` param keeps the real time). After 7 days unclaimed, it is never sent.
- **Forced logout on a soft navigation**: the root layout isn't re-rendered, so the gate keeps the old `user_id` until the next full load or server action (the same as `SessionProvider`).
- **`trackOnce` is per tab session**: a second visit to the same pricing path in that tab isn't counted again. A view made before consent is sent when consent is granted on that page; one made before consent on a page the visitor already left is lost.
- **`artwork_uploaded` / `ai_metadata_generated` aren't retried**: if consent arrives after the notification, that event is gone (the milestone isn't: it waits in Postgres).
- **`portfolio_published` from the toggle** has no `artwork_count`.
- **The breadcrumb Share button** shares the current URL (often a portfolio) but reports `content_type: profile`, as before this change.
- **`subscription_started` includes trials** (`is_trial: true`); there is no purchase, refund or churn event yet.
- **Explorations are manual** and must be rebuilt if deleted.
