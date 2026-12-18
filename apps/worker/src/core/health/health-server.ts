import { createServer, type Server } from 'node:http';
import { type HealthConsumer, runHealthChecks } from './health-checks';

/**
 * The `/health` endpoint the compose healthcheck probes, on plain `node:http`: it is the worker's
 * only route, so a web framework would be a dependency for nothing. `GET /health` answers 200 when
 * every check is ok and 503 otherwise; anything else is an empty 404.
 */
export const startHealthServer = (port: number | string, redisUrl: string, consumers: HealthConsumer[]): Server => {
    const server = createServer((req, res) => {
        const path = req.url?.split('?')[0];
        if (req.method !== 'GET' || path !== '/health') {
            res.writeHead(404).end();
            return;
        }
        runHealthChecks(consumers)
            .then((checks) => {
                const healthy = Object.values(checks).every((check) => check === 'ok');
                // 503, not 200: the compose healthcheck treats any non-ok response as unhealthy.
                res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json; charset=utf-8' }).end(
                    JSON.stringify({ status: healthy ? 'ok' : 'unhealthy', service: 'worker', checks }),
                );
            })
            .catch((error: unknown) => {
                // runHealthChecks never rejects (each probe catches); this only guards the response.
                console.error('[worker] health: request failed:', error instanceof Error ? error.message : error);
                if (!res.headersSent) res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ status: 'unhealthy', service: 'worker' }));
            });
    });

    return server.listen(Number(port), () => {
        console.log(`[worker] listening on port ${port}`);
        console.log(`[worker] redis: ${redisUrl}`);
    });
};
