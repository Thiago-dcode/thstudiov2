import { HTTPException } from 'hono/http-exception';

const notImplemented = () =>
  new HTTPException(501, { message: 'Not Implemented' });

export const portfoliosService = {
  // TODO: load the portfolio.
  async findById(_id: string): Promise<unknown> {
    throw notImplemented();
  },

  // TODO: translate the portfolio.
  async translate(_id: string): Promise<unknown> {
    throw notImplemented();
  },
};
