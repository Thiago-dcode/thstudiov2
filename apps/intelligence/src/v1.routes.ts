import { Hono } from 'hono';
import { requireAuth, type AuthEnv } from './lib/middleware/auth.js';
import { portfoliosRoutes } from './modules/portfolios/portfolios.route.js';

/**
 * Every v1 module is mounted here; `app.ts` serves them under `/api/v1`. `requireAuth` stays first:
 * a route mounted above it would be public.
 */
export const v1Routes = new Hono<AuthEnv>()
  .use(requireAuth)
  .route('/portfolios', portfoliosRoutes);
