import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { reportSystemIssue } from '../lib/aiAutoHealer.ts';
import { SsrfBlockedError } from '../lib/ssrf.ts';
import { logger } from '../logger.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId || 'unknown';

  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    const readable = details
      .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
      .join(' · ');
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: readable || 'Request validation failed',
        details,
        requestId,
      },
    });
    return;
  }

  if (err instanceof SsrfBlockedError) {
    res.status(400).json({
      error: {
        code: 'SSRF_BLOCKED',
        message: err.message,
        requestId,
      },
    });
    return;
  }

  logger.error({ err, requestId, path: req.path }, 'Unhandled server error');
  reportSystemIssue({
    severity: 'critical',
    category: 'route_exception',
    summary: `${req.method} ${req.path}: ${err instanceof Error ? err.message : 'Unexpected server exception'}`,
    autoAction: 'Returned clean HTTP 500 JSON response without crashing worker and triggered memory/subsystem sweep',
  });
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred',
      requestId,
    },
  });
}
