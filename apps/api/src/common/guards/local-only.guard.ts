import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Request } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Lets a request through only when it comes straight from this machine: a loopback socket and no
 * proxy headers. Behind nginx/Cloudflare the socket peer is the proxy and `X-Forwarded-For` is set,
 * so this rejects. It does not rely on NODE_ENV, which can't tell the environments apart.
 *
 * Meant for `@Public()` dev tooling (the email preview / cron trigger in `route-test`), so it can be
 * opened in a browser on localhost without a Bearer token.
 */
@Injectable()
export class LocalOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const peer = request.socket?.remoteAddress ?? '';
    const proxied =
      request.headers['x-forwarded-for'] !== undefined ||
      request.headers['x-real-ip'] !== undefined ||
      request.headers['cf-connecting-ip'] !== undefined;

    if (!LOOPBACK.has(peer) || proxied) {
      throw new ForbiddenException();
    }
    return true;
  }
}
