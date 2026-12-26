---
name: api-nest-module
description: >-
  Scaffold or wire a NestJS module under apps/api/src/v1/modules. Use when a
  module folder is missing, registering providers, exporting a repository, or
  adding a module to app.module.ts — without scaffolding unused CRUD files.
---

# API Recipe: Nest Module Scaffold

Use when a folder/module is missing and some other recipe needs to register providers.

`apps/api/src/v1/modules/<module>/`

## Generate the shell (new entity with a table)

Add the entity to `packages/database/gen.config.ts`, then:

```bash
pnpm --filter @repo/database gen:all --register          # or: dbcli gen:module <entity> --register
```

This scaffolds `<module>.module.ts` (`@Module({ providers: [<Module>Repository] })`) and `<module>.repository.ts` **once** (an existing file is skipped, never overwritten; you own them afterwards), and inserts one import and one `<Module>Module,` entry between the `// gen:imports:*` and `// gen:modules:*` markers in `apps/api/src/app.module.ts`. The module markers sit inside `API_V1_MODULES`, so a controller added later mounts under `api/v1`. Without `--register` it prints the two lines instead. It never creates a controller, service, DTO, processor or mail. Never edit the `generated/` folder it relies on.

## Add the rest by hand, only when requested

- `<module>.controller.ts` / `requests/*.request.ts` — HTTP recipe
- `<module>.service.ts` — service recipe
- `<module>.processor.ts` (a `QueueConsumer`, no queue module import) / `mails/*` — queue / mail recipes

Module rules:

- Register only required providers/imports/queues.
- Export a provider only if another module needs it.
- Wire into `app.module.ts` (or admin/auth) only when this module must be loaded; `--register` does it for `API_V1_MODULES`. A module that belongs elsewhere (admin, `ALL_APP_MODULES`) is moved by hand.

Reference module: `apps/api/src/v1/modules/wait-list/`. Copy structure from it; do not copy unused files (processor, mails, tasks) unless that recipe was requested.

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-repository/SKILL.md`
- `.agents/skills/api-http-endpoint/SKILL.md`
- `.agents/skills/api-service/SKILL.md`
- `.agents/skills/api-queue-processor/SKILL.md`
- `.agents/skills/api-mail/SKILL.md`
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
