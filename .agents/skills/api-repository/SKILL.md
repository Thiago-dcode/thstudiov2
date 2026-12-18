---
name: api-repository
description: >-
  Add TH Studio NestJS repository DB access for an entity. Use when creating a
  repository, adding query methods, formatters, or pagination in
  apps/api/src/v1/modules, without requiring a controller or service.
---

# API Recipe: Repository

Use when adding DB access. Needs schema/types. Does **not** require a controller or service.

- File: `apps/api/src/v1/modules/<module>/<module>.repository.ts`
- All queries, formatters, and pagination live here.
- Implement only the methods requested.
- Joins: load `.agents/skills/collision-prevention/SKILL.md` first (see also `.agents/skills/api-join-queries/SKILL.md`).

## New entity: generate the base, hand-write only custom methods

1. Add the entity line to `packages/database/gen.config.ts` (`.agents/skills/api-schema-types/SKILL.md`).
2. `pnpm --filter @repo/database gen:all --register`. It writes:
   - `modules/<module>/generated/<module>.repository.base.ts`: `abstract class Generated<Module>Repository extends BaseRepository`, bound to the entity's first table (or `repoTable`); per table `<X>_COLUMNS` / `<X>_COLUMNS_NO_TIMESTAMPS` (`as const`, typed against the generated schema, table-qualified) and `<X>Insert` / `<X>Update` types; `findById` (when the table has `id`) and `findByPublicId` (when it has `public_id`).
   - once, if missing: `<module>.repository.ts` (`@Injectable() class <Module>Repository extends Generated<Module>Repository { constructor() { super(); } }`) and `<module>.module.ts`.
3. Add **only the custom methods** you need to `<module>.repository.ts`: joins, visibility/ownership predicates, custom statements.

Rules:

- **Never edit `generated/`.** Regenerate it (`gen:all`) after every migration; `gen:all --check` exits 1 when it is stale.
- Use the generated `*_COLUMNS` consts for selects and the `Insert`/`Update` types for writes instead of retyping column lists.
- Never re-implement `findById` / `findByPublicId`; call the generated ones (`select` defaults to every column, timestamps included: pick fields before returning rows over HTTP).
- Existing hand-written repositories stay as they are; don't convert them as a side effect.

If the Nest module does not exist yet and the user only wanted a repository, `gen:all --register` creates the minimal module (repository provider only, no controller, queue, or CRUD). Follow `.agents/skills/api-nest-module/SKILL.md`.

If schema/types are missing, follow `.agents/skills/api-schema-types/SKILL.md` first (table schemas come from `gen:all` / `gen:types`, not from typing columns by hand).

## Deleted and hidden media

- Deleting media only marks it (`requested_to_delete_at`); the nightly cron removes storage, then the row. Every user-facing media read, count, join and write filters `requested_to_delete_at IS NULL`; only cleanup and physical byte totals include marked rows.
- Public reads use the shared `PUBLIC_MEDIA_PREDICATE` / `INDEXABLE_MEDIA_PREDICATE`. Don't hand-write a second visibility rule.

## Folder trees

- Recursive queries are owner-scoped and cannot loop (`UNION` or a depth cap).
- Reject a parent that is the folder itself or one of its descendants.
- The root (`is_root`) is never renamed, moved or deleted. A media with `folder_id IS NULL` is in the root.
- A read that must include the root creates it first (`ON CONFLICT DO NOTHING`).
- Every folder id from a request is matched against the caller's `user_id`, including targets and parents.

## Advisory locks (serialising work on one entity)

- Expose a lock as a repository method that takes the entity id and a callback, never as a lock service: `MediaRepository.withMediaLock(mediaId, fn)`, `MediaRepository.withStorageLock(userId, fn)`.
- Every namespace (the first key) is registered in `ADVISORY_LOCK_NAMESPACE` (`@repo/database`, `lib/client/advisory-lock-namespaces.ts`); the second key is the entity id. Add a new feature's namespace there, never a literal.
- Two kinds: **transaction-scoped** (`pg_advisory_xact_lock`, released at commit; use when `fn` is one transaction, like the storage quota check) and **session-scoped try-lock** (`client.withAdvisoryLock(namespace, key, fn)`: a dedicated pool connection, throws `AdvisoryLockBusyError` without running `fn` when held; use around long work that is not one transaction, like a worker media job). Keep lock order fixed (a media lock may be held while taking a storage lock, never the reverse).
- "Latest request wins" columns (`<x>_requested_seq` / `<x>_applied_seq`): claim with `UPDATE ... SET requested_seq = requested_seq + 1 ... RETURNING` (`claimCoverRequest`), and write the result with a conditional update that also sets `applied_seq` (`applyVideoCover`). Both seq columns are server-only fields.

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-schema-types/SKILL.md` — DB contract this repository uses
- `.agents/skills/api-nest-module/SKILL.md` — register the repository
- `.agents/skills/api-join-queries/SKILL.md` — joined selects
- `.agents/skills/collision-prevention/SKILL.md` — column aliasing on joins
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
