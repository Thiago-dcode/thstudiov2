---
name: api-migration
description: >-
  Create or alter TH Studio database tables/columns through dbcli. Use when adding
  a migration, creating a table, altering a column, or when the user mentions
  dbcli, packages/database migrations, Schema.table, or Alter.table.
---

# API Recipe: Migration

Use when adding or altering a table or column. Do **not** add a controller, service, processor, or CRUD because a migration exists.

Create and run migrations only through `dbcli`. Never hand-author files in `packages/database/src/migrations/`, and never run a `.ts` migration directly.

`dbcli` is migrations and `gen:*` only. Seeds and operational commands are in `opscli` (`@repo/ops`): `pnpm opscli db:seed`, `pnpm opscli db:seed -n <name>`.

From repo root:

```bash
pnpm --filter @repo/database dbcli make:migration create-<entity>-table
```

For a table that belongs to a `gen.config.ts` entity, add `--gen-types <entity>` (`make:migration create-<entity>-table --gen-types user-review`): the file then exports `gen = { entity }`, and a local `dbcli migrate` that applies it runs `gen:all <entity>` (no `--register`; it prints the register lines). Skipped in production and CI. An entity missing from the manifest only prints the line to add.

`dbcli` maps to `node dist/src/bin/cli.js`. Build first if `dist` is stale (`pnpm --filter @repo/database build`). Do not run `tsx src/bin/cli.ts`: the ledger would record `.ts` names that compiled `.js` rollback cannot resolve.

Pattern: `packages/database/src/migrations/2026-05-29-19-25-26-383-create-wait-list-table.ts`

- If a new enum/table constant is needed, update `packages/common-lib/src/constants/enums.ts` **first**.
- Import `TABLES_ENUM` from `@repo/common-lib/constants/enums`.
- `Schema.table(TABLES_ENUM.<TABLE>).withTimestamps(true).createIfNotExists([...])`.
- `Column.*` builders (`id`, `string/email`, `enum`, `foreignKey`, timestamps).
- Safe `down` with `dropIfExists()`.

A new table almost always needs the **schema/types** recipe next (DB contract). Stop after that unless the user also asked for a repository or HTTP layer.

**Schema types, repository bases and module shells are generated, not typed.** After the migration is built and applied locally (`pnpm --filter @repo/database dbcli migrate`), add the entity to `packages/database/gen.config.ts` (new tables only), run `pnpm --filter @repo/database gen:all --register`, and commit the generated files (`.agents/skills/api-schema-types/SKILL.md`). Run `gen:all` again after every `Alter` migration that changes a column; `gen:all --check` must exit 0. Never edit a `generated/` directory. (`make:types` is only an alias of `gen:types`.) Give an enum column `{ nullable: false }` when it is required: an omitted option means nullable, and the generated type will say `| null`.

## Altering an existing table: `Alter`

Use the chainable `Alter` builder (`import { Alter } from '../lib/facades'`) for column and constraint changes. Do **not** write `ALTER TABLE` by hand with `Schema.raw`. Actions only queue SQL. **`.run()` is required**: it sends everything as one `ALTER TABLE t a1, a2, ...;` statement, which Postgres applies atomically.

```ts
const up = async () => {
  await Alter.table(TABLES_ENUM.USERS)
    .addColumnIfNotExists('invited_at', 'TIMESTAMP', { default: 'LOCALTIMESTAMP' })
    .addColumnIfNotExists('invite_count', 'SMALLINT', { default: 0 })
    .run();
};

const down = async () => {
  await Alter.table(TABLES_ENUM.USERS)
    .dropColumnIfExists('invite_count')
    .dropColumnIfExists('invited_at')
    .run();
};
```

Pattern: `packages/database/src/migrations/2026-12-01-14-14-32-675-add-complete-account-invitation-to-users.ts`

- **Actions:**
  - columns: `addColumn` / `addColumnIfNotExists` (type + `ColumnBuilder` options: `default`, `nullable`, `after`), `dropColumn` / `dropColumnIfExists`, `alterColumnType(col, type, { using? })`, `setNotNull` / `dropNotNull`
  - constraints: `foreignKeyAdd`, `dropForeignKey`, `dropConstraint` / `dropConstraintIfExists`, `addCheckConstraint(name, expr)`
- `alterColumnType`, `setNotNull` and `dropNotNull` are Postgres-only and throw on MySQL.
- **Forgetting `.run()` is a silent no-op.** The builder is intentionally not thenable, so `await Alter.table(t).addColumn(...)` runs nothing. `alter-run-guard.test.ts` fails the suite on an unterminated chain.
- `run()` with no actions throws `AlterBuilderNoActionsException`. The queue is cleared when `run()` starts, even if it fails, so never reuse a builder to retry.
- Use `toSQL()` to inspect the statement without running it (tests, debugging).
- `columnExist(col)` is not an action. It queries immediately, for conditional steps.
- **Order:** Postgres runs the parts of one ALTER in its own fixed order, not text order. Only chain actions that don't depend on each other. When data must change in between (add column → backfill `UPDATE` → `SET NOT NULL`), use two `run()` calls around a raw `UPDATE`.
- **Indexes:** `await Alter.table(t).createIndex(cols, { name?, unique?, where?, ifNotExists? })` and `dropIndex(nameOrColumns, { unique? })`. They run **immediately** (Postgres can't create an index inside `ALTER TABLE`), throw if actions are still queued (`run()` first), and auto-name `idx_<table>_<cols>` / `uq_<table>_<cols>` (hashed past 63 chars) unless you pass `name`. A string given to `dropIndex` is the index **name**, an array is the **columns**. `where` (partial index) is Postgres-only.
- **Re-runnable `up()`:** the ledger row is written only after `up()` finishes and DDL isn't transactional, so use `createIfNotExists`, `columnExist` guards, `IF NOT EXISTS` and `ON CONFLICT DO NOTHING`.
- **Keep raw `Schema.raw` for anything else:** `UPDATE`/`DELETE` backfills, `CREATE TYPE`, `DO` blocks (e.g. Postgres has no `ADD CONSTRAINT IF NOT EXISTS`).
- **SQL functions as defaults:** a function used as a default must be listed in `SQL_FUNCTIONS` (`packages/common-lib/src/constants/database.ts`), or it gets quoted as a string literal.
- **Tests:** add the new migration's exact `up()`/`down()` SQL to `packages/database/src/lib/__tests__/migrations.alter-sql.test.ts`.

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-schema-types/SKILL.md` — matching schema/types after a table change
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
