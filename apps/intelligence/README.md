# @repo/intelligence

> **Under development, outside the monorepo gates.** Its `build`, `lint` and `test` scripts are named
> `wip:build`, `wip:lint` and `wip:test`, so `turbo run build|lint|test` (`pnpm deploy`, CI) skips it.
> Run them with `pnpm --filter @repo/intelligence wip:test` (etc.). Rename them back to re-enable it.

A small [Hono](https://hono.dev) service on Node.js.

```sh
pnpm --filter @repo/intelligence dev     # watch mode, http://localhost:8082/health
pnpm --filter @repo/intelligence test
pnpm --filter @repo/intelligence lint    # eslint + type check
pnpm --filter @repo/intelligence build && pnpm --filter @repo/intelligence start
```

| Variable            | Default  |                                                             |
| ------------------- | -------- | ----------------------------------------------------------- |
| `INTELLIGENCE_PORT` | `8082`   | Port the server listens on                                  |
| `JWT_SECRET`        | required | Checks user tokens. Must be the same value `apps/api` uses. |

Settings come from the root `.env`. Postgres (`DB_*`) and Redis (`REDIS_URL`) must be running, or the app won't start.

Every `/api/v1` route needs `Authorization: Bearer <token>`, with a token from an `apps/api` login whose session is still live. Anything else gets a 401. This app never issues tokens. Handlers take `Context<AuthEnv, '/:id'>` (from `src/lib/middleware/auth.ts`) and read the user with `c.get('user')`, which is `{ id }`. Being signed in is not ownership: handlers must check that themselves.

- `src/core/app.ts` builds the app: health check, `/api/v1`, 404 and error handling.
- `src/v1.routes.ts` mounts each module's routes behind `requireAuth`. Register new modules here, below it.
- `src/modules/<name>/` holds a module: route → controller → service.
- `src/core/bootstrap.ts` connects Postgres and Redis, opens the port and handles shutdown. `src/main.ts` runs it and exits 1 if it fails.
- `src/lib/logging.ts` builds loggers: `intelligenceLogger(channel, { operation })`. Lines go to the shared Redis buffer, and the worker writes them to `storage/logs/intelligence/`.
- `src/lib/middleware/` holds Hono middleware: `request-log.ts` (trace id and access line, registered in `src/core/app.ts`) and `auth.ts` (user token, registered in `src/v1.routes.ts`).
- `src/lib/config/ai.config.ts` gives the AI SDK model: `getAiModel()`. It needs `OPENAI_API_KEY` and `OPENAI_MODEL`.
- `src/lib/services/translation.service.ts`: `translate({ schema, content, languages })` returns `{ EN: {...}, ES: {...} }`, each matching the Zod `schema`.
- `src/lib/redis.ts` holds the Redis client: `getRedis()`. For Postgres, use `@repo/database`.
- Tests go in a `__tests__` folder next to the code they cover, e.g. `src/__tests__/app.spec.ts`.
- The package is ESM, so relative imports need the `.js` extension.
