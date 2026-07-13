/**
 * fpScriptInjector -?" EverShop frontStore middleware (all routes)
 *
 * Injects the bot-detector fp-collect.js script tag into every HTML response
 * rendered by EverShop. The script is served via the EverShop proxy route
 * GET /api/bot/fp-collect.js (same origin -?" no CORS issues).
 *
 * EverShop's render pipeline calls res.send(htmlString) directly.
 * This middleware overrides res.send() and patches the HTML string before it
 * is written to the socket -?" only for string bodies containing </head> or </body>.
 *
 * Ordering: runs before 'notFound', after 'auth' (default for plain-named files).
 */

import type { NextFunction, Response } from 'express';
import type { EvershopRequest } from '../../../../../types/request.js';

const SCRIPT_TAG =
  '<script src="/api/bot/fp-collect.js" defer crossorigin="anonymous"></script>';

export default function fpScriptInjector(
  request: EvershopRequest,
  response: Response,
  next: NextFunction
): void {
  // Only inject for front-store HTML pages -?" skip API/static paths
  const reqPath: string = request.path ?? '/';
  if (
    reqPath.startsWith('/api/') ||
    reqPath.startsWith('/static/') ||
    reqPath.startsWith('/public/') ||
    reqPath.includes('.')   // skip .js, .css, .png etc.
  ) {
    return next();
  }

  const originalSend = response.send.bind(response) as (body?: unknown) => Response;

  (response.send as unknown as (body?: unknown) => Response) = function (
    body?: unknown
  ): Response {
    if (
      typeof body === 'string' &&
      !body.includes('/api/bot/fp-collect.js') &&
      (body.includes('</head>') || body.includes('</body>'))
    ) {
      // Inject before </head> (preferred) or before </body> as fallback
      if (body.includes('</head>')) {
        body = body.replace('</head>', `${SCRIPT_TAG}\n</head>`);
      } else {
        body = body.replace('</body>', `${SCRIPT_TAG}\n</body>`);
      }
    }
    return originalSend(body);
  };

  next();
}