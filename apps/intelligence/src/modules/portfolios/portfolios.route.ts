import { Hono } from 'hono';
import { portfoliosController } from './portfolios.controller.js';

export const portfoliosRoutes = new Hono()
  .get('/:id', portfoliosController.findById)
  .post('/:id/translate', portfoliosController.translate);
