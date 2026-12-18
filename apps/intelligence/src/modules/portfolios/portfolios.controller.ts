import type { Context, Env } from 'hono';
import { portfoliosService } from './portfolios.service.js';

/** HTTP only: reads the request, calls the service, shapes the response. */
export const portfoliosController = {
  async findById(c: Context<Env, '/:id'>) {
    return c.json({
      data: await portfoliosService.findById(c.req.param('id')),
    });
  },

  async translate(c: Context<Env, '/:id/translate'>) {
    return c.json({
      data: await portfoliosService.translate(c.req.param('id')),
    });
  },
};
