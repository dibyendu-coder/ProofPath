import { readFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import type { HealthResponse } from '../shared/contracts.js';
import { createIntakeHandler, sendIntakeError } from './intake.js';
import {
  createAnalyzeHandler,
  sendAnalysisError,
} from './analysis/analyze-opportunity.js';

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
};

const policy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function apiFailure(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(JSON.stringify({ status: 'failed', code, message }));
}

export function createApp(
  clientDirectory: string,
  intake = createIntakeHandler(),
  analyze = createAnalyzeHandler(),
) {
  const server = createServer(
    async (request: IncomingMessage, response: ServerResponse) => {
      const requestId = randomUUID();
      const started = performance.now();
      response.setHeader('X-Request-ID', requestId);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Referrer-Policy', 'no-referrer');
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader('Content-Security-Policy', policy);
      response.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=()',
      );
      let pathname: string;
      try {
        pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      } catch {
        response.writeHead(400);
        response.end();
        return;
      }
      if (process.env.NODE_ENV === 'production' && pathname.startsWith('/api/'))
        response.once('finish', () => {
          const route = ['/api/intake', '/api/analyze', '/api/health'].includes(
            pathname,
          )
            ? pathname
            : 'unknown_api';
          console.info(
            JSON.stringify({
              event: 'http',
              requestId,
              route,
              method: request.method,
              status: response.statusCode,
              durationMs: Math.round(performance.now() - started),
            }),
          );
        });

      if (pathname === '/api/intake') {
        try {
          await intake(request, response);
        } catch (error) {
          sendIntakeError(response, error);
        }
        return;
      }

      if (pathname === '/api/analyze') {
        try {
          await analyze(request, response);
        } catch (error) {
          sendAnalysisError(response, error);
        }
        return;
      }

      if (pathname === '/api/health') {
        if (request.method === 'GET') {
          const payload: HealthResponse = { status: 'ok' };
          response.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          response.end(JSON.stringify(payload));
        } else
          apiFailure(
            response,
            405,
            'method_not_allowed',
            'Use GET for the health check.',
            { Allow: 'GET' },
          );
        return;
      }

      if (pathname.startsWith('/api/')) {
        apiFailure(
          response,
          404,
          'not_found',
          'This API route does not exist.',
        );
        return;
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        response.end();
        return;
      }

      const isPage =
        pathname === '/' || pathname === '/verify' || pathname === '/verify/';
      if (
        !isPage &&
        !pathname.startsWith('/assets/') &&
        pathname !== '/favicon.svg' &&
        pathname !== '/og-proofpath.webp'
      ) {
        response.writeHead(404);
        response.end();
        return;
      }

      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(isPage ? '/index.html' : pathname);
      } catch {
        response.writeHead(400);
        response.end();
        return;
      }

      const filePath = resolve(clientDirectory, `.${decodedPath}`);
      const relativePath = relative(clientDirectory, filePath);
      if (
        relativePath.startsWith(`..${sep}`) ||
        relativePath === '..' ||
        relativePath.startsWith(sep)
      ) {
        response.writeHead(404);
        response.end();
        return;
      }

      try {
        if (!(await stat(filePath)).isFile()) throw new Error('Not a file');
        const body = await readFile(filePath);
        response.writeHead(200, {
          'Content-Type':
            contentTypes[extname(filePath)] ?? 'application/octet-stream',
          'Cache-Control': pathname.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'no-store',
        });
        response.end(request.method === 'HEAD' ? undefined : body);
      } catch {
        response.writeHead(404);
        response.end();
      }
    },
  );
  server.headersTimeout = 10_000;
  server.requestTimeout = 20_000;
  return server;
}
