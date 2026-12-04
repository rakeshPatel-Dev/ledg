# Supabase Postgres + Auth Migration Plan

Status: Phases 1–6 implemented; Phase 7 cut over (production runs on Supabase; ops cleanup remains)
Date: 22 Nov 2026 (cutover 4 Dec 2026)
Branch: `main` (migration merged)
Scope: replace MongoDB/Mongoose with Supabase Postgres (Drizzle) and replace
better-auth with Supabase Auth.

There are no production users and no production data. This is a straight
replacement, not a data migration. No dual-write, no backfill, no password-reset
campaign, no compatibility layer.

**Budget: 6–8.5 working days.** The analytics SQL rewrite (Phase 4) and the auth
swap (Phase 5) are the two areas that can slip. Phases 2–4 and Phase 5 can run
in parallel if two people are working; the critical path is 1 → 2 → 3 → 4 → 6 → 7.

---

## 1. What changes and what doesn't

### Changes

| Area              | From                                | To                                                       |
| ----------------- | ----------------------------------- | -------------------------------------------------------- |
| Database          | MongoDB Atlas / local Mongo         | Supabase Postgres                                        |
| Data access       | Mongoose models + `.lean()`         | Drizzle ORM + SQL                                        |
| Auth provider     | better-auth (Mongo adapter)         | Supabase Auth                                            |
| Session transport | Cross-origin cookies + cookie cache | Bearer access token (JWT)                                |
| User identity     | better-auth id + separate app `_id` | One `uuid` from `auth.users`                             |
| IDs               | `ObjectId`                          | `uuid`                                                   |
| Money columns     | JS `number`                         | `numeric(12,2)`, mapped to `number` at the repo boundary |
| TTL cleanup       | Mongo TTL indexes                   | `pg_cron` jobs                                           |
| Health check      | `mongoose.connection.readyState`    | `select 1`                                               |

### Doesn't change

- Express 5 API and all 49 routes.
- Vite + React 19 client, React Router, TanStack Query, all pages/components.
- Domain logic: dues settlement, invitations, notifications, imports, idempotency,
  space access rules, voice parsing.
- The `client/src/shared` → `server/src/shared` sync script.
- Upstash Redis, Sentry, Resend (Resend becomes Supabase custom SMTP).
- API response shapes. Repositories keep their signatures; only internals change.

### Non-goals

- **No Next.js migration.** Supabase gives you a database and auth, not your
  domain logic. Moving to Next would re-home ~11.5k LOC of services and
  repositories for no user-facing gain. Revisit only under the criteria in
  Phase 8.
- **No RLS policies.** Only the Express API connects to Postgres. Authorization
  stays in `server/src/domains/spaces/access.ts`. RLS is only needed if the
  browser starts querying Supabase directly.
- **No Supabase Storage or Realtime.** Not needed for this migration.
- **No data migration.** There is nothing to move.

---

## 2. Current state

| Piece            | State                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Client           | Vite + React 19, 23.4k LOC, 14 pages                                                                                     |
| API              | Express 5, 49 routes, 11.5k LOC in `server/src/domains`                                                                  |
| App models       | 9: User, Space, Transaction, Debt, DebtSettlement, SpaceInvitation, Notification, NotificationPreference, IdempotencyKey |
| Auth collections | 4: better-auth `user`, `session`, `account`, `verification`                                                              |
| Model call sites | ~240                                                                                                                     |
| Aggregations     | 3 `$facet` pipelines in `analytics/repository.ts`                                                                        |
| Tests            | 4 files against real Mongo (`MONGODB_TEST_URI`) + 1 ObjectId helper test                                                 |
| CI               | Mongo 7 service in `.github/workflows/ci.yml`                                                                            |
| Scripts          | 5 Mongo-specific backfill/cleanup scripts + the seed script                                                              |

### Mongo coupling hotspots

These are the files that cannot be ported mechanically:

1. `server/src/domains/analytics/repository.ts` — `$facet`, `$dateToString` with
   `+05:45`, `$cond`, `$sum`. The dashboard, summary, category breakdowns,
   payment methods, and trend all live here.
2. `server/src/domains/spaces/idempotency.ts` — Mongo duplicate-key code `11000`,
   TTL index, `Mixed` response body.
3. `server/src/domains/spaces/access.ts` — `OBJECT_ID_RE` and `members.userId`
   array matching.
4. `server/src/domains/users/repository.ts` — `authUserFilter` regex that accepts
   either an ObjectId or a raw better-auth id.
5. `server/src/auth.ts` — Mongo adapter, `customSession`, cookie cache, sync hooks.
6. `server/src/common/utils/session.ts` — `Types.ObjectId` validation.
7. `server/src/app.ts` — better-auth handler mount and Mongo health check.

Everything else is `find` / `findOne` / `create` / `updateOne` / `countDocuments`.

---

## 3. Target architecture

```
Browser (Vite SPA)
  ├── supabase-js  ──────────────► Supabase Auth (JWT)
  └── fetch + Bearer token ──────► Express API
                                      ├── jose JWKS verification
                                      ├── services (unchanged)
                                      ├── repositories (Drizzle)
                                      └── postgres.js ──► Supabase Postgres
                                                             ├── public.*
                                                             └── auth.users
```

### Decisions locked

| Decision          | Choice                                                                                                         | Why                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| ORM               | Drizzle + `postgres` (postgres.js)                                                                             | SQL-first, good TS types, no engine, easy partial indexes and CTEs                                           |
| Migrations        | Drizzle Kit, single chain in `server/drizzle/`                                                                 | One source of truth; hand-written SQL for auth FK/triggers/cron                                              |
| Connection        | `DATABASE_URL` pooler (`:6543`, transaction mode) with `prepare: false`; `DIRECT_URL` (`:5432`) for migrations | Supavisor transaction mode does not support prepared statements                                              |
| Auth              | Supabase Auth                                                                                                  | Removes better-auth and the dual-id sync entirely                                                            |
| Session transport | `Authorization: Bearer <access_token>`                                                                         | Client and API are separate origins; `@supabase/ssr` cookie flow is built for Next, not cross-origin Express |
| JWT verification  | `jose` + cached JWKS, 60s clock tolerance                                                                      | Avoids a network round trip per request                                                                      |
| App user row      | `public.users.id` = `auth.users.id`, FK with `on delete cascade`                                               | One UUID everywhere; cascade cleanup                                                                         |
| Profile bootstrap | Trigger creates the row; API generates username + default space idempotently                                   | Business logic stays in TypeScript                                                                           |
| Enum-like columns | `text` + `check` constraints                                                                                   | `ALTER TYPE ... ADD VALUE` is awkward inside Drizzle migrations; TS constants stay the source of truth       |
| Money             | `numeric(12,2)` with Drizzle `mode: "number"`                                                                  | Avoid float drift; keep the API surface unchanged                                                            |
| RLS               | Off                                                                                                            | API is the only DB client; the service role key never reaches the browser                                    |
| TTL               | `pg_cron` daily jobs                                                                                           | Replaces Mongo TTL indexes                                                                                   |

---

## 4. Target schema

All tables in `public`. IDs are `uuid` default `gen_random_uuid()`. Timestamps
are `timestamptz not null default now()`. Emails and usernames are stored
lowercase with check constraints; no `citext` dependency.

| Table                      | Key columns                                                                                                                                                                                               | Constraints / indexes                                                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                    | `id`, `email`, `name`, `full_name`, `username`, `image`, `email_verified`, `provider`                                                                                                                     | PK `id` → `auth.users(id)` cascade; unique `email`; unique `username` (nulls allowed); username `check` regex + length                                                 |
| `spaces`                   | `id`, `owner_id`, `name`, `type`, `monthly_budget`, `is_shared`, `status`, `deleting_at`                                                                                                                  | FK `owner_id` → `users` cascade; index `(owner_id, type)`; index `is_shared`; index `status`                                                                           |
| `space_members`            | `space_id`, `user_id`, `email`, `name`, `username`, `role`, `joined_at`                                                                                                                                   | PK `(space_id, user_id)`; FK both cascade; index `user_id`; `role` check `owner` or `member`                                                                           |
| `transactions`             | `id`, `space_id`, `category`, `type`, `amount`, `note`, `date`, `payment_method`, `source`, `due_id`, `created_by_user_id`, `created_by_name`, `created_by_email`, `created_by_username`                  | FK `space_id` cascade; FK `due_id` set null; no FK on `created_by_*` (snapshot survives user deletion); indexes below                                                  |
| `debts`                    | `id`, `user_id`, `space_id`, `direction`, `counterparty_name`, `counterparty_phone`, `counterparty_linked_user_id`, `principal`, `date`, `due_date`, `note`, `transaction_id`, `status`, `settled_amount` | FK `user_id` cascade; FK `space_id` cascade; FK `transaction_id` set null; indexes below                                                                               |
| `debt_settlements`         | `id`, `debt_id`, `user_id`, `space_id`, `amount`, `date`, `payment_method`, `note`, `transaction_id`                                                                                                      | FK `debt_id` cascade; FK `user_id` cascade; FK `space_id` cascade; index `(debt_id, date desc)`                                                                        |
| `space_invitations`        | `id`, `space_id`, `space_name`, `inviter_id`, `inviter_name`, `inviter_username`, `inviter_email`, `invitee_email`, `invitee_id`, `invitee_username`, `role`, `status`, `token_hash`, `expires_at`        | FK `space_id` cascade; FK `inviter_id` cascade; unique partial `(space_id, invitee_email) where status='pending'`; index `(invitee_email, status)`; index `token_hash` |
| `notifications`            | `id`, `user_id`, `type`, `title`, `message`, `read`, `data jsonb`                                                                                                                                         | FK `user_id` cascade; index `(user_id, created_at desc)`; index `(user_id, read)`                                                                                      |
| `notification_preferences` | `user_id`, `transaction_activity`, `invite_events`, `member_changes`                                                                                                                                      | PK/FK `user_id` cascade                                                                                                                                                |
| `idempotency_keys`         | `user_id`, `key`, `status_code`, `response_body jsonb`, `pending`                                                                                                                                         | PK `(user_id, key)`; FK `user_id` cascade; index `created_at`                                                                                                          |

### Transaction indexes (port all, then drop redundant)

```
(space_id, date desc)
(space_id, type, date desc)
(space_id, source, date desc)
(type, date desc)
(space_id, category)
```

### Debt indexes

```
(user_id, status)
(user_id, counterparty_name)
(user_id, due_date)
(user_id, date desc)
```

### Mapping notes

- `space.members[]` → `space_members` rows. The owner is inserted as a member
  with `role = 'owner'`, matching current behavior in `createSpace`.
- `transaction.createdBy` → snapshot columns. The API still returns
  `createdBy: { userId, name, email, username }`.
- `debt.counterparty` → flat columns.
- `notification.data` → `jsonb`, typed with `$type<NotificationData>()`.
- `idempotency_keys.response_body` → `jsonb`.
- `ObjectId` → `uuid`. Invalid UUID input would raise Postgres `22P02`; add an
  `isUuid()` guard in `access.ts` and controllers rather than catching the
  driver error.
- Mongo `$or: [{ ownerId }, { "members.userId" }]` becomes an `exists`/join on
  `space_members`, or a single `union` of owned and member spaces. Prefer the
  join:

```sql
select s.*
from spaces s
where s.status <> 'deleting'
  and (
    s.owner_id = $1
    or exists (
      select 1 from space_members m
      where m.space_id = s.id and m.user_id = $1
    )
  )
order by s.created_at desc;
```

### SQL Drizzle won't own

Keep these in a hand-written migration in `server/drizzle/`:

1. FK `public.users.id` → `auth.users(id) on delete cascade`.
2. `handle_new_user()` trigger on `auth.users` insert.
3. `handle_user_updated()` trigger to sync email/name/image/email_verified/provider.
4. `pg_cron` jobs for notifications (90 days) and idempotency keys (24 hours).
5. The circular FKs (`transactions.due_id`, `debts.transaction_id`,
   `debt_settlements.transaction_id`) in `0002_constraints.sql`, because Drizzle
   cannot declare them inside the table definitions.

Drizzle cannot model Supabase's `auth` schema safely, so do not point
`drizzle-kit` at it.

Trigger sketch:

```sql
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.users (id, email, name, image, email_verified, provider)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data->>'avatar_url',
    new.email_confirmed_at is not null,
    new.raw_app_meta_data->>'provider'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();
```

---

## 5. Phases

### Phase 0 — Prep and guardrails (0.25–0.5 d)

- [x] Create branch `feat/supabase-postgres`; keep `main` deployable.
- [x] Create the Supabase project (`puhyhrirolcxymzgtoms`); it serves
      production. Local dev uses a local Postgres instance.
- [x] Enable `pg_cron` in the Supabase dashboard (no `citext`; emails and
      usernames are lowercased with check constraints). `0001_auth.sql` only
      schedules the TTL jobs when the extension already exists, so enable it
      before migrating or schedule the jobs afterward.
- [x] Collect `SUPABASE_URL`, anon key, service role key, `DATABASE_URL`
      (pooler, `:6543`), `DIRECT_URL` (`:5432`).
- [x] Add local dev path: `supabase start` (Postgres on `:54322`) or a Docker
      `postgres:16` container.
- [x] Add server scripts: `db:generate`, `db:migrate`, `db:studio`, `db:seed`.
- [ ] Record the current analytics outputs for a fixture dataset (Phase 4 parity
      baseline). A JSON dump per endpoint is enough.

**Done when:** the app still runs on Mongo, the Supabase project is reachable,
and `psql "$DIRECT_URL" -c 'select 1'` succeeds.

---

### Phase 1 — Schema and DB foundation (1 d)

- [x] Install: `drizzle-orm`, `postgres`, `jose`, `@supabase/supabase-js`.
- [x] Install dev: `drizzle-kit`.
- [x] Remove (after Phase 7, not now): `mongoose`,
      `@better-auth/mongo-adapter`, `better-auth` (server and client).
- [x] Create `server/src/db/schema.ts` with all 10 tables, checks, and indexes.
- [x] Create `server/src/db/client.ts`:

```ts
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";

const sql = postgres(process.env.DATABASE_URL!, {
  prepare: false, // Supavisor transaction mode
  max: 10,
});

export const db = drizzle(sql, { schema });
export { sql };
```

- [x] Create `server/drizzle.config.ts` using `DIRECT_URL`.
- [x] Generate `server/drizzle/0000_init.sql`; review it by hand.
- [x] Add `server/drizzle/0001_auth.sql` with the FK, triggers, and cron jobs.
- [x] Add `server/drizzle/0002_constraints.sql` for the circular FKs.
- [x] Add the Postgres client alongside the Mongo connection. Keep
      `server/src/database/index.ts` on Mongo until Phase 7 so the app stays
      runnable during the port.
- [x] Replace the `/health` payload in `server/src/app.ts` with a probe that
      reports both `postgres` and `mongo`.
- [x] Add `server/src/scripts/seed-dev.ts` with two users, two spaces, and
      ~50 transactions covering income/expense, dues, and both shared and
      personal spaces.

**Done when:** `drizzle-kit migrate` applies cleanly to an empty database, the
seed runs twice without duplicate-key failures, and `/health` returns `ok`.

**Verified locally:** migrations and seed against Postgres 16 (Docker on port
5433); the auth trigger against a stub `auth.users` (insert creates the profile,
update syncs name/provider/email_verified, delete cascades).

---

### Phase 2 — Core data layer: users, spaces, transactions (1–1.5 d)

Port in this order. Keep repository function signatures stable so services and
controllers do not change.

- [x] `users`: `findById`, `findByEmail`, `findByUsername`, `createProfile`,
      `updateProfile`, `usernameExists`, `deleteProfile`.
- [x] `spaces`: `createSpace` (insert space + owner member row in one
      transaction), `findSpacesForUser`, `findSpaceIdsForUser`,
      `findSpaceById`, `updateSpace`, `deleteSpace`, member add/remove.
- [x] `transactions`: list with filters/pagination, create, update, delete,
      bulk insert (import), distinct categories, recent.
- [x] `spaces/access.ts`: replace `OBJECT_ID_RE` with `isUuid`; replace the
      `$or` with the owned-or-member query.
- [x] `spaces/idempotency.ts`: replace `11000` with `23505`, or use
      `onConflictDoNothing`; keep the lease/finalize/release semantics.
- [x] `common/utils/session.ts` and `common/utils/session.test.ts`: delete; IDs
      are already UUID strings.
- [x] Replace every `Types.ObjectId` in these domains with `string`.
- [x] Convert `numeric` columns to `number` in the repository return mapper;
      never leak strings to services or the API.

**Mechanical mapping**

| Mongo                                   | Drizzle                                |
| --------------------------------------- | -------------------------------------- |
| `.find(filter).lean()`                  | `db.select().from(t).where(...)`       |
| `.findOne(filter)`                      | `... .limit(1)` then `rows[0] ?? null` |
| `.findById(id)`                         | `eq(t.id, id)`                         |
| `.create(doc)`                          | `insert(t).values(doc).returning()`    |
| `.updateOne(filter, { $set })`          | `update(t).set(...).where(...)`        |
| `.findOneAndUpdate(..., { new: true })` | `update(...).returning()`              |
| `.countDocuments(filter)`               | `count()`                              |
| `.distinct(field, filter)`              | `selectDistinct({ field: t.field })`   |
| `.insertMany(docs)`                     | `insert(t).values(docs)`               |
| `$in`                                   | `inArray`                              |
| `$or`                                   | `or`                                   |
| `$ne`                                   | `ne`                                   |
| `expires`                               | `pg_cron`                              |

**Done when:** users, spaces, and transactions CRUD work end-to-end against
Postgres, including shared-space access and the idempotency lease.

---

### Phase 3 — Remaining domains (1 d)

- [x] `dues`: debts + settlements. Wrap settlement in `db.transaction()` so the
      debt update, settlement row, and linked transaction commit atomically.
      This is an improvement over the current Mongo flow.
- [x] `invitations`: port the partial unique index and token hash lookup.
- [x] `notifications`: port `data` as `jsonb`; port preferences; keep the
      90-day cleanup via `pg_cron`.
- [x] `import`: port bulk insert and preserve dedupe behavior.
- [x] `analytics` cache keys and invalidation: no change, but verify member
      IDs are strings.
- [x] Delete the 5 Mongo backfill/cleanup scripts. They repair data that no
      longer exists.
- [x] Remove every remaining `mongoose` import from `server/src/domains`.

**Done when:** all domains compile with no `mongoose` import. Service tests are
ported in Phase 6.

---

### Phase 4 — Analytics SQL rewrite (1–1.5 d)

This is the highest-risk phase. Do not delete the Mongo implementation until
parity is proven.

- [x] Rewrite `server/src/domains/analytics/repository.ts` as typed SQL.
- [x] Dashboard: all-time totals, month totals, expense/income category
      breakdowns, payment methods, recent 5 transactions.
- [x] Summary: current vs previous totals, current/previous category
      breakdowns, payment methods, trend.
- [x] Trend granularity: `hour`, `day`, `month`.
- [x] **Keep the `Asia/Kathmandu` (+05:45) bucket boundary.** This is the parity
      trap. Mongo uses `$dateToString` with `timezone: "+05:45"`; SQL must use
      `date at time zone 'Asia/Kathmandu'`, not UTC.
- [x] Exclude `source = 'dues'` from category and payment-method breakdowns,
      matching current behavior.
- [x] Convert `sum()` results (strings) to numbers in the mapper.
- [x] Add a temporary parity script that runs the old Mongo path and the new SQL
      path against the same fixture and compares JSON. Delete the script after
      Phase 7.

Reference shape:

```sql
select
  to_char(date_trunc('day', date at time zone 'Asia/Kathmandu'), 'YYYY-MM-DD') as key,
  coalesce(sum(amount) filter (where type = 'income'), 0) as income,
  coalesce(sum(amount) filter (where type = 'expense'), 0) as expense
from transactions
where space_id = any($1)
  and date >= $2
group by 1
order by 1;
```

Prefer several focused queries over one `json_build_object` monster. The
current `$facet` exists to save round trips on Mongo; on Postgres, 4–6 indexed
queries in parallel are easier to read, test, and optimize.

**Done when:** the parity script reports zero differences on the fixture for
dashboard, summary (all ranges), category breakdowns, payment methods, and all
three trend granularities.

---

### Phase 5 — Supabase Auth (1–1.5 d)

#### Supabase project

- [x] Enable Email provider; require email confirmation.
- [ ] Configure custom SMTP with Resend; verify the sending domain.
- [ ] Update email templates (confirm signup, reset password, magic link).
- [x] Enable Google provider; reuse the existing OAuth client.
- [ ] Add the client origins to Authentication → URL Configuration → Redirect
      URLs (`http://localhost:5173/**` for dev and the production origin). Add
      the Supabase callback URL shown in the Google provider settings to the
      Google Cloud OAuth client's authorized redirect URIs.
- [ ] Decide the "Secure email change" setting (confirm from old and new
      address, or new only).
- [ ] Decide MFA policy (optional; Supabase supports TOTP out of the box).

#### Database

- [x] Add the `auth.users` FK, `handle_new_user`, and `handle_user_updated`
      triggers (Phase 1 migration).
- [x] `public.users` is created by the trigger with `id`, `email`, `name`,
      `image`, `email_verified`, and `provider`.
- [x] `username` stays null until the API bootstrap fills it.

#### Server

- [x] Add `server/src/lib/supabase-admin.ts` with the service role key.
      Server-only; never expose it to the client.
- [x] Rewrite `server/src/common/middlewares/authenticate.ts`:

```ts
import { createRemoteJWKSet, jwtVerify } from "jose";

const JWKS = createRemoteJWKSet(
  new URL(`${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`)
);

const { payload } = await jwtVerify(token, JWKS, {
  issuer: `${env.SUPABASE_URL}/auth/v1`,
  audience: "authenticated",
  clockTolerance: 60,
});
// payload.sub === public.users.id
```

- [x] Load the profile row for `payload.sub` (single PK lookup) and keep the
      existing `req.user` shape. Set `userId = id` for compatibility. Shape:
      `{ id, userId, name, username, email, image, emailVerified }`.
- [x] Keep `optionalAuthenticate` behavior.
- [x] Add an idempotent bootstrap called on first authenticated request:
      `ensureUserBootstrap(userId)` generates a username if missing and calls
      `ensureDefaultSpace`. Do not put this in a SQL trigger.
- [x] Delete `server/src/auth.ts`, the `/api/auth/*splat` mount and now-unused
      `authLimiter` in `app.ts`, `common/utils/session.ts`, and the better-auth
      dependencies.
- [x] Simplify `users/repository.ts`: remove `authUserFilter` and
      `resolveUserIdFromAuth`; replace `deleteUserWithData` with the pre-delete
      guard. `upsertUserFromAuth` remains as the no-trigger fallback.
- [x] Simplify `users/service.ts`: remove `syncAuthUserFields`, the entire
      username reconciliation machinery (`RECONCILE_ATTEMPTS`,
      `UsernameSyncRepairDoc`, `supportsTransactions`,
      `isTransactionUnsupportedError`, `reconcileAuthUsername`,
      `applyPendingUsernameRepair`), and the cookie-cache fallbacks. There is no
      second store to sync. Keep username generation, profile updates, and the
      delete guard.
- [x] Update `config/env.ts` required vars.

#### Account management routes

These currently write to better-auth's `account` and `session` collections
directly and cannot survive the swap unchanged.

- [x] `PATCH /me/email`: move to the client with
      `supabase.auth.updateUser({ email })`. Supabase sends a confirmation link;
      the `handle_user_updated` trigger syncs `public.users.email`. Remove the
      server route. Behavior change: email changes now require confirmation.
- [x] `POST /me/password`: move to the client. Re-authenticate with
      `signInWithPassword({ email, password: currentPassword })`, then
      `updateUser({ password: newPassword })`, then
      `signOut({ scope: "others" })` to preserve the current "log out other
      sessions" behavior. Remove the server route and the better-auth crypto
      code.
- [x] `GET /me/provider`: read the `provider` column populated by the trigger
      (`email` for password accounts, `google` for OAuth). Remove the `account`
      collection lookup.
- [x] `DELETE /me`: keep the owned-shared-space guard, then
      `supabase.auth.admin.deleteUser(id)`. The client calls this endpoint
      instead of `authClient.deleteUser()`.

#### Client

- [x] Add `@supabase/supabase-js`; remove `better-auth`.
- [x] Replace `client/src/lib/auth-client.ts` with a Supabase client:
      `persistSession: true`, `autoRefreshToken: true`,
      `detectSessionInUrl: true`.
- [x] Rewrite `client/src/lib/auth-provider.tsx` but **keep the `useAuth`
      shape** (`user`, `isLoaded`, `isSignedIn`, `refetch`, `signOut`) so pages
      do not change.
- [x] Hydrate `username` from `GET /me` after the session resolves; Supabase's
      `user` does not carry it.
- [x] Update `client/src/lib/api.ts` to attach
      `Authorization: Bearer <access_token>`; on 401, refresh the session once
      and retry. Remove `credentials: "include"` from both fetch calls.
- [x] Update the four auth touchpoints:
      `pages/sign-in.tsx`, `pages/sign-up.tsx`, `pages/profile.tsx`,
      `lib/auth-provider.tsx`.
- [x] `profile.tsx`: replace `authClient.deleteUser()` with `DELETE /me`.
- [x] `profile.tsx`: replace `getApi().me.updateEmail` with
      `supabase.auth.updateUser({ email })`.
- [x] `profile.tsx`: replace `getApi().me.changePassword` with the
      re-authenticate → `updateUser({ password })` → `signOut({ scope: "others" })`
      sequence.
- [x] Remove `updateEmail` and `changePassword` from `client/src/lib/api.ts`.
- [x] Sign-up: `supabase.auth.signUp` sends the confirmation email; remove the
      separate `sendVerificationEmail` call.
- [x] Sign-in: `signInWithPassword`; handle "email not confirmed" and call
      `supabase.auth.resend({ type: "signup", email })`.
- [x] Google: `signInWithOAuth({ provider: "google", options: { redirectTo } })`.
- [x] Add a forgot-password page and reset-password handler. The app does not
      have one today; Supabase makes it cheap and it is a real gap.

**Done when:** the server and client compile with no better-auth import, auth
middleware tests pass, and the end-to-end checklist below works once the dev
Supabase project is configured: sign-up → email confirm → bootstrap → default
space → sign-in → Google → email change → password change → sign-out →
password reset → account deletion.

---

### Phase 6 — Tests, CI, scripts (0.5–1 d)

- [x] Replace `MONGODB_TEST_URI` with `TEST_DATABASE_URL`.
- [x] Test setup: run migrations once, truncate all `public` tables in
      `beforeEach`. Keep DB tests single-threaded (`fileParallelism: false` or a
      dedicated project) to avoid cross-test interference.
- [x] Port the 4 Mongo-backed test files:
      `analytics/repository.test.ts`, `import/service.test.ts`,
      `spaces/service.test.ts`, `dues/service.test.ts`.
- [x] Add auth middleware tests: valid JWT, expired JWT, missing header,
      wrong issuer/audience. Mock JWKS or use a local Supabase instance.
- [x] Rewrite `server/src/scripts/seed-demo-data.ts` for Postgres.
- [x] Update `.github/workflows/ci.yml`: replace the Mongo service with
      `postgres:16`, run migrations, set `TEST_DATABASE_URL`.
- [x] Update `server/.env.example` and `client/.env.example`.
- [ ] Add a test that asserts every table has the expected indexes (optional but
      cheap; skipped — `server/drizzle/0003_indexes.sql` was verified manually
      against `pg_indexes`).

**Done when:** `npm run typecheck`, `npm run lint`, and `npm test` pass locally
and in CI with no Mongo service.

---

### Phase 7 — Cutover and cleanup (0.25–0.5 d)

- [x] Apply migrations to the hosted project (`puhyhrirolcxymzgtoms`): 5
      migrations, 10 public tables, 47 indexes, both `auth.users` triggers,
      `pg_trgm` and `pg_cron` enabled, and both TTL jobs scheduled.
- [x] Apply the migrations to production; one hosted project serves prod (no
      separate `ledg-prod` project).
- [x] Set prod env vars: `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`,
      `SUPABASE_ANON_KEY` (client), `SUPABASE_SERVICE_ROLE_KEY` (server),
      `CORS_ORIGIN`, Resend SMTP settings. `DATABASE_URL` still holds the
      direct URL; the server rewrites it to the pooler (`:6543`).
- [x] Deploy API, then client.
- [ ] Smoke test all 49 routes with a fresh account. Core flows pass (profile,
      spaces, transactions, analytics, dues, notifications); full sweep pending.
- [ ] Verify Sentry is receiving events and logs are clean (optional per
      `.env.example`; not verified).
- [ ] Remove `MONGODB_URI`, `MONGODB_DB_NAME`, `BETTER_AUTH_*` from Vercel
      environments (still set; needs dashboard access).
- [ ] Delete the Mongo Atlas cluster (no data to preserve; needs dashboard
      access).
- [x] Update `docs/architecture/ARCHITECTURE.md`,
      `docs/architecture/DATABASE_DESIGN.md`, `docs/architecture/API_DESIGN.md`,
      and `docs/README.md`.
- [x] Delete the parity script and any temporary Mongo code.
- [x] `grep -rE "mongoose|better-auth|MONGODB|BETTER_AUTH" server/src client/src server/.env.example client/.env.example`
      returns nothing. Historical notes in `docs/quality/` and `phases.md` are
      left as-is; the migration plan necessarily names the old stack.

**Production status (4 Dec 2026):** the API and client are deployed from
`main` (`5fd2b48`) and `/health` reports `{"status":"ok","db":{"postgres":true}}`.
Production smoke tests with a disposable account passed for profile, spaces,
transaction create/list, analytics, dues, and notifications. The hosted project
(`puhyhrirolcxymzgtoms`) is the production project; local dev uses a local
Postgres instance. Google sign-in needs a re-check: the exposed session and
OAuth tokens were revoked during the cutover, so sign in again and remove Ledg
from the Google account. Remaining ops cleanup is listed above (full route
sweep, Sentry, Vercel Mongo env vars, Atlas cluster).

**Done when:** prod runs entirely on Supabase, all smoke tests pass, and the
Mongo cluster is gone.

---

### Phase 8 — Deferred: Next.js (not in this migration)

Do not do this now. Revisit only if at least one is true:

- You need public, SEO-indexed marketing/content pages in the same codebase.
- You want a single deployment and same-origin cookie auth badly enough to
  rewrite the transport layer.
- The app's data-fetching model changes to something that benefits from server
  rendering (it currently does not; it is an auth-gated SPA).

If you do it later, the order is: Postgres first (this plan), then Next, then
move auth to `@supabase/ssr` cookies. Do not build the Supabase auth flow twice.

---

## 6. Environment variables

| Old                  | New                                             | Where                    |
| -------------------- | ----------------------------------------------- | ------------------------ |
| `MONGODB_URI`        | `DATABASE_URL` (pooler)                         | server                   |
| `MONGODB_DB_NAME`    | —                                               | removed                  |
| `BETTER_AUTH_URL`    | `SUPABASE_URL`                                  | server                   |
| `BETTER_AUTH_SECRET` | —                                               | removed                  |
| —                    | `DIRECT_URL`                                    | server (migrations only) |
| —                    | `SUPABASE_SERVICE_ROLE_KEY`                     | server only              |
| —                    | `VITE_SUPABASE_URL`                             | client                   |
| —                    | `VITE_SUPABASE_ANON_KEY`                        | client                   |
| `CORS_ORIGIN`        | unchanged                                       | server                   |
| `FRONTEND_ORIGIN`    | unchanged                                       | server                   |
| `RESEND_API_KEY`     | unchanged (also used as Supabase SMTP password) | server + Supabase        |
| `RESEND_FROM_EMAIL`  | unchanged                                       | server + Supabase        |

Keep `CORS_ORIGIN` and the CSRF origin check. Bearer tokens reduce CSRF risk,
but the origin check is cheap defense in depth.

---

## 7. Testing strategy

| Layer           | How                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Repositories    | Postgres test DB, truncate between tests                                                                 |
| Analytics       | Fixture dataset + parity test against the Mongo output before deletion                                   |
| Auth middleware | Signed test JWTs / mocked JWKS                                                                           |
| Services        | Existing Vitest suites, ported                                                                           |
| E2E smoke       | Manual checklist: sign-up, verify, sign-in, Google, CRUD, invite, dues settle, analytics, delete account |
| CI              | `postgres:16` service, migrations, typecheck, lint, test                                                 |

### Local Supabase CLI verification

The auth path was smoke-tested against a disposable local Supabase stack rather
than a cloud project:

```bash
supabase init
supabase gen signing-key --algorithm ES256 > supabase/signing_keys.json
# config.toml: signing_keys_path = "./signing_keys.json" (keys must be a JSON array)
supabase start
supabase status -o env
```

Point `DATABASE_URL`/`DIRECT_URL` at the local Postgres
(`postgresql://postgres:postgres@127.0.0.1:54322/postgres`), apply migrations,
then set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `supabase status`.
Auth emails land in Mailpit at `http://127.0.0.1:54324`; the local stack has
email confirmation disabled by default.

Verified locally: the sign-up trigger creates `public.users`, the first
authenticated request allocates the username and default space, profile and
username updates mirror into `user_metadata`, a space invite can be accepted,
account deletion is refused while the user owns a shared space with another
member, deleting a member recomputes `is_shared`, and deleting the auth user
cascades to the profile. Google OAuth, SMTP delivery, email confirmation, and
email change still need the dev project (Phase 7).

Do not use `supabase start` in CI unless you need the Auth server. It is slow.
Plain Postgres covers everything except an actual auth round trip.

---

## 8. Definition of done

- [x] No `mongoose`, `mongodb`, `better-auth`, `MONGODB_*`, or `BETTER_AUTH_*`
      references outside docs/history.
- [x] `npm run typecheck && npm run lint && npm test` pass.
- [ ] CI is green with Postgres and no Mongo service.
- [ ] All 49 routes return the same response shapes as before.
- [ ] Analytics parity test passes for dashboard, summary, categories, payment
      methods, and trend (hour/day/month).
- [ ] Auth flows work: sign-up, email verification, sign-in, Google, sign-out,
      email change, password change, password reset, account deletion, invite
      acceptance.
- [x] Shared-space access rules are unchanged (owner/member, deleting status).
- [x] Idempotency lease still blocks concurrent duplicate creates.
- [x] `DELETE /me` refuses when the user owns a shared space.
- [ ] Prod smoke test passes and the Mongo cluster is deleted.

---

## 9. Risks and mitigations

| Risk                                                      | Impact                                         | Mitigation                                                                                |
| --------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Analytics parity drift (timezone, `source='dues'`, nulls) | Wrong dashboards                               | Fixture parity script before deleting Mongo; keep `Asia/Kathmandu`                        |
| `numeric` returns strings                                 | Type/runtime bugs                              | Convert in repository mappers; test totals                                                |
| Supavisor + prepared statements                           | Runtime errors in prod                         | `prepare: false`; direct URL for migrations                                               |
| JWT clock skew / JWKS cache                               | Random 401s                                    | 60s tolerance; `jose` caches JWKS; 401 refresh-and-retry once                             |
| Test DB interference                                      | Flaky CI                                       | Single-threaded DB tests; truncate; separate test database                                |
| `auth.users` trigger drift                                | Missing profile rows                           | `on conflict do nothing`; bootstrap is idempotent and self-healing                        |
| Free-tier Supabase pauses                                 | Dev downtime                                   | Accept for dev; paid plan for prod                                                        |
| RLS false confidence                                      | Data exposure if browser ever queries directly | Keep RLS off and the service role key server-only; revisit before any direct client query |
| Scope creep into Next.js                                  | 2 extra weeks                                  | Phase 8 is explicitly deferred                                                            |

---

## 10. Rollback

- Phases 0–6 happen on a branch; `main` keeps running on Mongo.
- Keep the Mongo cluster and old env vars until Phase 7 smoke tests pass.
- Because there are no users or data, rollback after cutover is just
  redeploying the previous commit. There is no data reconciliation.
- After Phase 7, delete the cluster only when you are comfortable losing the
  old (empty) database.

---

## 11. Open questions

1. **Drizzle vs Kysely.** Recommendation: Drizzle. If the team prefers
   query-builder-only, Kysely works with the same schema and `postgres.js`.
2. **`pg_cron` vs app-level cleanup.** Recommendation: `pg_cron`; it survives
   serverless cold starts and does not depend on a request.
3. **Username at sign-up vs auto-generate.** Recommendation: keep
   auto-generate on bootstrap, matching current behavior. Add a "choose your
   username" step later if desired.
4. **Email verification required?** Recommendation: keep it required, matching
   current behavior.
5. **MFA now or later?** Recommendation: later. Supabase supports it, but it is
   not needed for this migration.
