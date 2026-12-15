import { INestApplication, Logger, LoggerService, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { AppConfig, parseEnv } from './core/config/app-config';
import { RequestContext, requestContextMiddleware } from './core/http/request-context';
import { JsonLogger } from './core/logging/json-logger';
import { MetricsService } from './core/observability/metrics.service';

/** LOG_FORMAT=json → structured, redacted JSON lines; otherwise Nest's console format filtered by LOG_LEVEL. */
export function loggerFor(source: NodeJS.ProcessEnv): LoggerService | Array<'error' | 'warn' | 'log' | 'debug'> {
  const env = parseEnv(source);
  if (env.LOG_FORMAT === 'json') return new JsonLogger(env.LOG_LEVEL, env.APP_ENV);
  const levels: Array<'error' | 'warn' | 'log' | 'debug'> = ['error', 'warn', 'log', 'debug'];
  return levels.slice(0, { error: 1, warn: 2, info: 3, debug: 4 }[env.LOG_LEVEL]);
}

/** Shared HTTP configuration for main.ts and the integration test harness. */
export async function createApp(opts: { logger?: false | LoggerService } = {}): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: opts.logger === undefined ? loggerFor(process.env) : opts.logger,
    bodyParser: false,
    rawBody: true,
  });
  configureApp(app);
  return app;
}

export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfig);
  const trust = config.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(trust) ? Number(trust) : trust.split(',').map((s) => s.trim()));
  app.disable('x-powered-by');
  app.use(requestContextMiddleware);
  app.use(accessLog(app.get(MetricsService)));
  app.use(securityHeaders);
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '256kb', strict: true });
  // Twilio webhooks post forms; only /v1/phone accepts them. Parsed here without importing express at runtime: the
  // production image carries only the backend's direct dependencies, and express is not one.
  app.use('/v1/phone', phoneFormBody);
  app.setGlobalPrefix('v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
      { path: 'internal/metrics', method: RequestMethod.GET },
    ],
  });
  const origins = config.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  if (origins.length) {
    app.enableCors({
      origin: origins,
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key', 'If-Match', 'X-Request-Id'],
      exposedHeaders: ['ETag', 'X-Request-Id', 'Retry-After', 'Idempotent-Replayed'],
    });
  }
  app.enableShutdownHooks();
}

const httpLogger = new Logger('Http');

/**
 * One structured access line and one metrics observation per request. Logs the matched ROUTE TEMPLATE (e.g.
 * /v1/checkouts/:checkoutId), never the raw URL or query string, so ids in paths and tokens in queries
 * (unsubscribe links, claim secrets) never reach logs or metric labels. Bodies, cookies and headers are not logged.
 */
function accessLog(metrics: MetricsService) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const routePath = (req as Request & { route?: { path?: string } }).route?.path;
      const route = typeof routePath === 'string' ? `${req.baseUrl ?? ''}${routePath}` : 'unmatched';
      metrics.observeRequest(req.method, route, res.statusCode, seconds);
      if (route === '/health/live' || route === '/health/ready' || route === '/internal/metrics') return;
      const line = {
        msg: 'http',
        method: req.method,
        route,
        status: res.statusCode,
        durationMs: Math.round(seconds * 1000),
        userId: RequestContext.current()?.userId,
      };
      if (res.statusCode >= 500) httpLogger.error(line);
      else httpLogger.log(line);
    });
    next();
  };
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
  next();
}

/** application/x-www-form-urlencoded bodies up to 32 KiB, as a flat string map (Twilio's webhook format). */
function phoneFormBody(req: Request, res: Response, next: NextFunction): void {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) return next();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > 32 * 1024) {
      if (!res.headersSent) res.status(413).end();
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (res.headersSent) return;
    req.body = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
    next();
  });
  req.on('error', next);
}
