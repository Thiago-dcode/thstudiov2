---
name: api-repository
description: >-
  Add TH Studio NestJS repository DB access for an entity. Use when creating a
  repository, adding query methods, formatters, or pagination in
  apps/api/src/v1/modules, without requiring a controller or service.
---

# API Recipe: Repository

Use when adding DB access. Needs schema/types. Does **not** require a controller or service.

- File: `apps/api/src/v1/modules/<entity>/<entity>.repository.ts`
- All queries, formatters, and pagination live here.
- Implement only the methods requested.
- Joins: load `.agents/skills/collision-prevention/SKILL.md` first (see also `.agents/skills/api-join-queries/SKILL.md`).

If the Nest module does not exist yet and the user only wanted a repository, create a minimal `<entity>.module.ts` that provides/exports the repository — no controller, queue, or CRUD. Follow `.agents/skills/api-nest-module/SKILL.md`.

If schema/types are missing, follow `.agents/skills/api-schema-types/SKILL.md` first.

## Deleted and hidden media

- Deleting media only marks it (`requested_to_delete_at`); the nightly cron removes storage, then the row. Every user-facing media read, count, join and write filters `requested_to_delete_at IS NULL`; only cleanup and physical byte totals include marked rows.
- Public reads use the shared `PUBLIC_MEDIA_PREDICATE` / `INDEXABLE_MEDIA_PREDICATE`. Don't hand-write a second visibility rule.

## Folder trees

- Recursive queries are owner-scoped and cannot loop (`UNION` or a depth cap).
- Reject a parent that is the folder itself or one of its descendants.
- The root (`is_root`) is never renamed, moved or deleted. A media with `folder_id IS NULL` is in the root.
- A read that must include the root creates it first (`ON CONFLICT DO NOTHING`).
- Every folder id from a request is matched against the caller's `user_id`, including targets and parents.

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-schema-types/SKILL.md` — DB contract this repository uses
- `.agents/skills/api-nest-module/SKILL.md` — register the repository
- `.agents/skills/api-join-queries/SKILL.md` — joined selects
- `.agents/skills/collision-prevention/SKILL.md` — column aliasing on joins
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
