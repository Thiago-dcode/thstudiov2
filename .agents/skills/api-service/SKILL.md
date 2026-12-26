---
name: api-service
description: >-
  Add a NestJS service that orchestrates use-cases. Use when creating or updating
  an apps/api service, enqueueing via JobDispatcher, or moving logic out of a
  controller — never put SQL in the service.
---

# API Recipe: Service

Use when orchestrating use-cases. Inject the repository and/or queues. Do not put SQL here.

- Sync work: call the repository and return.
- Async/side-effect work: enqueue via `JobDispatcher` (see `.agents/skills/api-queue-processor/SKILL.md`). Do not do heavy work on the request path.

Controllers stay thin. Services orchestrate. Repositories own DB access.

## Ownership, state and races

- Check ownership in the method too, even if a pipe already did: compare `user_id` or scope the query by it. Id lists are all-or-nothing, validated before the first write (`assertOwnedIds` / `classifyOwnedIds`). DTO `@ModelExist` only proves a row exists.
- Check ownership before state, so a foreign id never learns whether a row is busy.
- Before changing media, refuse a busy one (`MediaHelper.isLoading`) with 409; in a batch, one busy item rejects the whole batch before any write.
- Claim a status with one conditional `UPDATE` (id, owner, not deleted, not busy), never read-then-write. If anything after the claim fails (notification, enqueue), release it (`restoreStatus`) and rethrow.
- Processors persist through `updateForUser`, which stays unguarded.
- 4xx messages are written for the user: say what is wrong and when to retry.

## Logging

A method with a side effect (Stripe, queue, mail, delete, auth state) logs through `.agents/skills/logging/SKILL.md`: build `this.requestService.log('<channel>', { operation: '<flow>' })` once, log the milestones and the failing `step` with ids in the options, pass `this.requestService.traceCarrier()` to `JobDispatcher`. Validation that throws a 4xx needs no log: the exception filter writes it.

## After implementing

If this is a middle change (not a typo fix), follow `.agents/skills/api-verification/SKILL.md`.

## Related skills

- `.agents/skills/api-repository/SKILL.md` — DB access
- `.agents/skills/api-http-endpoint/SKILL.md` — HTTP entry point
- `.agents/skills/api-queue-processor/SKILL.md` — async jobs
- `.agents/skills/api-nest-module/SKILL.md` — register the service
- `.agents/skills/full-api-module/SKILL.md` — composing this recipe with others
