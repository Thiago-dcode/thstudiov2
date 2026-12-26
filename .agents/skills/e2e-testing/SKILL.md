---
name: e2e-testing
description: >-
  Test a TH Studio flow end to end on the local stack: real login, real HTTP calls to the API,
  the queue job running, and the result checked row by row in Postgres through the MCP. Use when a
  change adds or alters an async flow (request -> queue job -> notification), anything that edits or
  deletes user data, or when the user asks to "test the full flow" with a real account. Builds on
  `api-testing` (curl + auth basics); read that first.
---

# End-to-end testing (local stack, real auth, Postgres MCP)

Unit specs mock the repositories, the queue and the clock. This skill proves the real wiring:
HTTP -> guards -> service -> queue (message service) -> consumer -> Postgres -> notification payload as the web reads it.

## Hard rules

1. **Local only.** `NODE_ENV=local`, API on `http://localhost:8080`, Postgres/Redis in Docker
   (`a11studio_postgres`, `a11studio_redis`). There is no dev environment. Never point this at prod.
2. **Credentials never go into the repo.** Not in skills, docs, memory, PRs, logs or commit messages.
   Ask the user for a local test account, or read it from a gitignored `.env*` file if the user added
   it there (suggested names: `E2E_USER_EMAIL`, `E2E_USER_PASSWORD`; they are not set by default).
   Pass them through the environment, and store the token in the scratchpad, not in the repo.
3. **A real account has real data.** Treat everything in it as the user's:
   - Snapshot every row you will change (SELECT first), and restore it exactly afterwards.
   - Create your own fixtures: folders named `e2e-*`, media titled `E2E-SYNTHETIC *`.
   - **Never run a delete flow against the account's real media.** Delete flows end in a hard-delete that
     removes storage objects. Use synthetic media (below).
   - Clean up everything you created, then compare final counts with your starting counts.
4. **Stop what you start.** A background `pnpm --filter api dev` leaves `node` listening on :8080 on
   Windows. Kill it by PID after checking the command line (see the `dev server orphans` memory note).

## Setup

```bash
# API up? (processors for the user-folder jobs run inside the API process; no worker needed.
# For any other queue, grep where its `QueueConsumer` (api) or handler map (`apps/worker/src/jobs/job-registry.ts`) lives.)
curl -s -m 5 http://localhost:8080/            # {"status":"ok"}

# If not: start it in the background and wait for readiness
pnpm --filter api dev > "$SCRATCH/api-dev.log" 2>&1        # run_in_background
for i in $(seq 1 60); do curl -s -m 3 http://localhost:8080/ | grep -q ok && break; sleep 4; done
```

Login and keep the token in the scratchpad (do not echo it):

```bash
curl -s -X POST http://localhost:8080/api/v1/auth/login -H "Content-Type: application/json" \
  -d "{\"email\":\"$E2E_USER_EMAIL\",\"password\":\"$E2E_USER_PASSWORD\"}" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);
      if(!j.data||!j.data.token){console.log(JSON.stringify(j.error||j.data));process.exit(1)}
      require("fs").writeFileSync(process.argv[1],j.data.token);console.log("user id",j.data.id)})' "$SCRATCH/token.txt"
```

If `need_twofa` is true the token is null: use `POST /auth/verify-2fa` (see `api-testing/reference.md`).
Login is throttled (5 per 10 s): do not loop.

A tiny wrapper saves typing (`$SCRATCH/api.sh METHOD /path [json]`, paths relative to `/api/v1`):

```bash
T=$(cat "$(dirname "$0")/token.txt"); M=$1; P=$2; B=$3
curl -s -w "\nHTTP %{http_code}\n" -X "$M" "http://localhost:8080/api/v1$P" \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" ${B:+-d "$B"}
```

Responses are wrapped: read `data`, and `error.status_code` / `error.message` on failure.

## Postgres through the MCP

Use `mcp__postgres__execute_sql` (load it with ToolSearch first). It runs **any** SQL, writes included, so:
SELECT to look, and only write for fixtures and cleanup of rows you own (always `WHERE user_id = <test user>`).

- Read the real columns before querying (`get_object_details`); do not guess. Known traps:
  `user_folders.folder_id` is the **parent** (there is no `parent_id`), `users.role_id` (no `role`),
  `media_categories(media_id, category_id)` is the category pivot.
- Jobs are async: query after `sleep 2`, not immediately. Check `status`, not just that a row exists.
- `docker exec -i a11studio_postgres psql ...` works when you need the shell, but pass SQL on stdin from a
  file. Inline quoting of `'` through `sh -c` breaks.
- Timestamps: the API stamps some columns from Node (`new Date()`) and others from Postgres (`now()`).
  Do not assert strict ordering between them to the millisecond.

## Synthetic media (for delete flows)

```sql
insert into media (public_id, title, user_id, seo_filename, folder_id, status, completed_at, is_active, media_type)
select gen_random_uuid()::text, 'E2E-SYNTHETIC ' || n, <user_id>, 'e2e-synthetic-' || n, <folder_id>,
       'COMPLETED', now(), false, 'IMAGE'
from generate_series(1, 4) n returning id;
```

`COMPLETED` rows need `completed_at` (check constraint). Leave `url` and `thumbnail` null, so no storage key points
anywhere real. The hard-delete pass is a cron (`media-delete-cleanup`, 02:00 UTC) with no endpoint, so it cannot be
triggered on demand: after a delete test the synthetic rows sit tombstoned (`requested_to_delete_at` set). Remove them
with `delete from media where id in (...) and title like 'E2E-SYNTHETIC%'`.

## Recipe: an async batch flow (request -> job -> notification)

Folder batch edit and folder delete are the reference. The request inserts a `batch_media_updates` row
(`status = loading`) and enqueues; the job does the work, ends the row, and sends a `BATCH_MEDIA_UPDATE` notification
through the notification queue (`entity_id` = batch id) at start and at end. Payload (read live from the batch row):
`{ action, folderName, quantity, status, error_message }`.

For each case, assert in this order:

1. **HTTP**: status and envelope. Batch endpoints answer `202 { queued: true }` in well under a second.
2. **Request wrote only the batch row** (no media changed yet, no notification yet).
3. **Batch row** after `sleep 2`: `status`, `count`, `error_message`, `processed_at is not null`,
   `folder_name`, `action`, `include_children`.
4. **Data**: the media / folders really changed (and only the ones that should).
5. **Notification row** (`type = 'BATCH_MEDIA_UPDATE'`, one per batch; its `updated_at` after `created_at` means the end
   update hit the same row) **and its payload through the API**:
   `GET /users/:id/notifications?type=BATCH_MEDIA_UPDATE&order_by=created_at&order=DESC`
   (`order_by` accepts only `created_at | updated_at | read_at | type`).
6. **Side effects that must NOT happen**: for a batch delete, the count of `DELETE_MEDIA` notifications is unchanged.

Cases worth running (all verified on 2026-12-09):

| Case | Expect |
| --- | --- |
| Edit a folder, `include_children=false` | batch `success`, `count` = live media directly in the folder; media in subfolders untouched |
| Same with `include_children=true` | `count` includes the whole tree |
| Edit a folder with no media | batch `error`, `error_message = NO_MEDIA`, `count 0` |
| Unknown folder uuid | `404 Folder not found`, no batch row |
| `update: {}` | `400 Nothing to update`, no batch row |
| Another user's id in the path | `401`, no batch row |
| Delete empty folder, `delete_items=true` | `200 status:"queued"`, batch `DELETE`/`success`/`0`, `folder_id` null, `folder_name` kept, folder gone |
| Delete tree with synthetic media | batch `success`, `count` = all media in the tree, folders gone, media tombstoned with `folder_id` null, **one** notification, `DELETE_MEDIA` count unchanged |
| Delete with `delete_items=false` | immediate `200 status:"deleted"`, **no** batch row (unchanged path) |
| Batch stuck in `loading` > 1 h (insert one with `created_at = now() - interval '2 hours'` plus a notification) | payload reads `status:"error"`, `error_message:"STALE"` |

Not reproducible locally: `TOO_MANY_MEDIA` (needs more than `MAX_MEDIA_FOLDER_UPDATE` = 500 live media in one folder
tree; covered by `user-folder-media.processor.spec.ts`), `UPDATE_FAILED` / `DELETE_FAILED` / `ENQUEUE_FAILED` (need an
injected fault; covered by the processor and request specs), and the nightly hard-delete.

## Gotchas

- **Stale rows after a migration rollback.** `user_notifications` is unique on `(type, entity_id)`. If a table behind
  `entity_id` was dropped and recreated, its ids restart at 1 and collide with orphaned notifications from the old
  table: a new batch would silently update an old notification instead of creating one. Before testing, check
  `select last_value, is_called from batch_media_updates_id_seq` and delete orphaned `BATCH_MEDIA_UPDATE` rows.
- **The local DB can lag the migration source.** `dbcli migrate` records a file as applied; editing that file later does
  not re-run it. If an enum or column is missing, roll back and re-apply (`--steps=<n>`, local only; see the
  `dbcli migration workflow` memory note).
- **Queued results do not carry counts.** Delete answers `media_count: 0` while queued; the job computes the count.
- **Line endings.** On Windows, scripts that rewrite source files can flip them to CRLF. Compare
  `git diff --stat` with `git diff --ignore-all-space --stat` and count CR bytes with `tr -cd '\r' < file | wc -c`
  (`grep -c $'\r'` over-counts in Git Bash).

## Cleanup checklist (do all of it, then report)

- [ ] Real rows you changed are back to their snapshot (SELECT and compare)
- [ ] Fixture folders (`e2e-*`) deleted through the API (`delete_items=false` for empty/kept ones)
- [ ] Synthetic media removed
- [ ] Your `batch_media_updates` rows and their `BATCH_MEDIA_UPDATE` notifications removed
- [ ] Final counts (folders, media, notifications per type) equal the starting counts
- [ ] The API you started is stopped (PID checked first), scratch token deleted

## Report

Per case: request, HTTP status, batch row, data change, notification payload, verdict. End with anything unexplained
(say so rather than guessing) and anything you could not run.
