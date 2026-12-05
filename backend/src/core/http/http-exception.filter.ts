import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { DomainError } from './errors';
import { RequestContext } from './request-context';

const STATUS_CODES: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'SESSION_REQUIRED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

/** Renders every failure with the canonical error envelope; never leaks stack traces or SQL. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = RequestContext.requestId();
    let status = 500;
    let body: { code: string; message: string; details?: unknown[] } = {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    };

    if (exception instanceof DomainError) {
      status = exception.status;
      body = { code: exception.code, message: exception.message, details: exception.details };
      for (const [k, v] of Object.entries(exception.headers ?? {})) res.setHeader(k, v);
    } else if (exception instanceof ZodError) {
      status = 400;
      body = {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: exception.issues.slice(0, 50).map((i) => ({ field: i.path.join('.'), code: i.code, message: i.message })),
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      const message = typeof resp === 'string' ? resp : ((resp as { message?: unknown }).message ?? exception.message);
      body = {
        code: STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
        message: Array.isArray(message) ? message.join('; ') : String(message),
      };
      if (status === 400 && (exception as { type?: string }).type === 'entity.parse.failed') body.message = 'Malformed JSON body';
    } else if (isBodyParserError(exception)) {
      status = exception.status;
      body = { code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR', message: 'Malformed or oversized request body' };
    } else {
      this.logger.error(`[${requestId}] ${(exception as Error)?.stack ?? String(exception)}`);
    }

    if (status >= 500 && !(exception instanceof DomainError)) {
      body = { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' };
    }
    const payload: Record<string, unknown> = { code: body.code, message: body.message, requestId };
    if (body.details && body.details.length) payload.details = body.details;
    if (!res.headersSent) res.status(status).json({ error: payload });
  }
}

function isBodyParserError(e: unknown): e is { status: number; type: string } {
  return !!e && typeof e === 'object' && 'type' in e && 'status' in e && typeof (e as { status: unknown }).status === 'number';
}
