---
name: collision-prevention
description: SQL column collision prevention guide for multi-table joins. Use when creating or modifying joined schemas, PROFILE_COLUMNS, FULL_COLUMNS, or formatters that aggregate rows from multiple tables.
---

# SQL Column Collision Prevention Guide

## The Problem

When joining multiple tables in SQL, column name collisions occur when different tables have columns with the same name (e.g. `id`, `created_at`, `user_id`).

## Rules to Follow

1. **Main table gets NO prefix** — its columns use original names.
2. **ONLY prefix columns that actually collide** between tables.
3. **Use short, memorable prefixes** (2-4 chars): `uad_`, `pp_`, `po_`, `pt_`, `a_`, `uc_`, `c_`, `m_`.
4. **NEVER intersect (`&`) two table schemas that share a key** — the shared key's type silently becomes an intersection. Either define the complete type explicitly, or build the joined side with `PrefixKeys` (see below) so no key appears twice.
5. **Select only the columns you need** — don't select entire tables.
6. **Output type must match selected columns** — use `Pick<>` to narrow.

## Correct Pattern

### 1. Define explicit schema with prefixed keys

```typescript
export type UserSessionSchemaWithUserAuthDevice = {
  id: number;         // main table
  token: string;
  user_id: number;
  // ...
  uad_id: number;     // COLLISION: both have 'id'
  uad_user_id: number;
  uad_created_at: Date;
  user_agent: string; // no collision, no prefix
};
```

### 2. Select columns with proper aliasing

```typescript
'user_auth_devices.id as uad_id',
'user_auth_devices.user_id as uad_user_id',
'user_auth_devices.user_agent',  // no alias needed
```

### 3. Use prefixed names in formatter

```typescript
user_auth_device: {
  id: userSession.uad_id,
  user_agent: userSession.user_agent,
}
```

### Deriving the type instead of retyping it

Table schemas are generated (`.agents/skills/api-schema-types/SKILL.md`). Derive the aliased columns from them with `PrefixKeys<T, P>` (`common-lib/types/database`), so an alias and its type cannot drift apart:

```typescript
export type UserReviewWithTranslationAndUserSchema =
  UserReviewSchema                                                        // main table, no prefix
  & PrefixKeys<Pick<UserReviewTranslationSchema, 'id' | 'review'>, 't_'>  // COLLISION: id, review
  & Pick<UserReviewTranslationSchema, 'lang' | 'review_id'>               // no collision
  & PrefixKeys<Pick<UserSchema, 'id'>, 'u_'>                              // COLLISION: id
  & Pick<UserSchema, 'username' | 'avatar' | 'name' | 'profession'>;
```

`&` is safe here only because every colliding key was renamed or left out, so no key appears in two members. Check that before intersecting. Never pick `created_at`/`updated_at` from two tables without prefixing one. The `t_id`-style names must match the SQL aliases exactly (`user_review_translations.id as t_id`).

## Naming Convention

| Tables Joined | Main Table | Joined Prefix (collisions only) |
|---------------|------------|----------------------------------|
| user_sessions + user_auth_devices | user_sessions | `uad_` |
| plans + plan_prices | plans | `pp_` |
| plans + plan_offers | plans | `po_` |
| users + addresses + user_categories + categories | users | `a_` / `uc_` / `c_` |
| portfolios + media | portfolios | `m_` |

## Common Mistakes to Avoid

- Using `&` to merge schemas with duplicate keys
- Prefixing ALL columns from joined tables (only prefix collisions!)
- Not selecting `created_at`/`updated_at` to avoid collisions (alias them instead!)
