import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  UIPC_VM_INSTRUCTIONS,
  buildUipcLinks,
  getUipcSession,
  recordUipcEvent,
  serializeUipcSessionPublic,
  subscribeUipcSession,
  updateUipcSessionStream,
} from './uipcVmStore.ts';
import {
  captureInstaboxScreenshot,
  createInstaboxDesktopStream,
  registerInstaboxUserEmail,
  resolveInstaboxConfig,
} from './instaboxClient.ts';

function setEmbedCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', 'frame-ancestors *');
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  setEmbedCorsHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown },
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Handles all `/api/uipc/*` routes for both Vercel serverless (`api/router.ts`)
 * and local Express dev server (`server.ts`). Returns true if handled.
 */
export async function handleUipcRoute(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  pathname: string,
  searchParams: URLSearchParams,
  baseUrl: string,
): Promise<boolean> {
  if (!pathname.startsWith('/api/uipc')) return false;

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    setEmbedCorsHeaders(res);
    res.end();
    return true;
  }

  // GET /api/uipc/instructions
  if (pathname === '/api/uipc/instructions' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      name: 'UIPC VM (User Interface Presentation for Clients of Virtual Machine)',
      instructions: UIPC_VM_INSTRUCTIONS,
    });
    return true;
  }

  // Match /api/uipc/:id(/subroute)?
  const match = /^\/api\/uipc\/([a-zA-Z0-9_-]+)(?:\/(stream|screenshot|refresh-stream|event))?$/.exec(
    pathname,
  );
  if (!match) {
    sendJson(res, 404, { ok: false, error: 'Unknown UIPC VM endpoint.' });
    return true;
  }

  const sessionId = match[1];
  const subroute = match[2] || '';
  const token = searchParams.get('t') || searchParams.get('token') || null;
  const lookup = getUipcSession(sessionId, token);

  if (lookup.expired) {
    sendJson(res, 410, {
      ok: false,
      expired: true,
      error: 'This UIPC VM presentation session has closed or expired.',
    });
    return true;
  }
  if (!lookup.found || !lookup.session) {
    sendJson(res, 404, {
      ok: false,
      missingToken: !token,
      error: !token
        ? 'Missing capability token (?t=...) in the UIPC VM link. Ask the AI client to share the complete embedUrl returned by uipc_vm verbatim.'
        : 'UIPC VM session not found or token could not be verified. Ask the AI client to start a fresh session with uipc_vm and share the full embedUrl.',
    });
    return true;
  }

  const session = lookup.session;
  if (session.ownerUid && session.ownerEmail) {
    registerInstaboxUserEmail(session.ownerUid, session.ownerEmail);
  }
  const sessionVmCfg = resolveInstaboxConfig(session.ownerUid, session.ownerEmail);
  if (!sessionVmCfg.configured) {
    sendJson(res, 403, {
      ok: false,
      restricted: true,
      error: sessionVmCfg.reason || 'VM access is restricted for this UIPC session.',
    });
    return true;
  }

  // GET /api/uipc/:id — JSON metadata + recent actions (auto-mints live stream if reconstructed/expired)
  if (!subroute && method === 'GET') {
    const afterSeq = Number(searchParams.get('after') || 0);
    const streamExpMs = session.stream?.expiresAt ? Date.parse(session.stream.expiresAt) : NaN;
    const needsStream =
      !session.stream?.wsUrl ||
      !session.stream?.token ||
      (Number.isFinite(streamExpMs) && streamExpMs <= Date.now() + 30_000);
    if (needsStream && !(afterSeq > 0)) {
      try {
        const streamRes = await createInstaboxDesktopStream(session.machineId, session.ownerUid, {
          ttlSeconds: 3600,
          viewOnly: session.viewOnly,
        });
        if (streamRes.ok && streamRes.data) {
          updateUipcSessionStream(session.id, streamRes.data);
          session.stream = streamRes.data;
        }
      } catch {
        // Viewer automatically falls back to live PNG snapshots if stream is unavailable
      }
    }
    const links = buildUipcLinks(baseUrl, session);
    sendJson(res, 200, {
      ok: true,
      session: serializeUipcSessionPublic(session, Number.isFinite(afterSeq) ? afterSeq : 0),
      links: {
        embedUrl: links.embedUrl,
        screenshotUrl: links.screenshotUrl,
        eventsStreamUrl: links.eventsStreamUrl,
        iframeSnippet: links.iframeSnippet,
        markdownSnippet: links.markdownSnippet,
      },
      instructions: UIPC_VM_INSTRUCTIONS,
    });
    return true;
  }

  // GET /api/uipc/:id/screenshot — Live PNG image (great for markdown embeds & fallback polling)
  if (subroute === 'screenshot' && method === 'GET') {
    const forceFresh = searchParams.get('fresh') === '1';
    const cacheAgeMs = Date.now() - (session.lastScreenshotAt || 0);
    let base64 = session.lastScreenshotBase64;
    if (forceFresh || !base64 || cacheAgeMs > 2500) {
      const shot = await captureInstaboxScreenshot(session.machineId, session.ownerUid, session.display);
      if (shot.ok && shot.base64) {
        base64 = shot.base64;
        session.lastScreenshotBase64 = shot.base64;
        session.lastScreenshotAt = Date.now();
        if (shot.width && shot.height) {
          session.dimensions = { width: shot.width, height: shot.height };
        }
      }
    }
    if (!base64) {
      sendJson(res, 503, {
        ok: false,
        error: 'Live VM screenshot is warming up. Retry in a few seconds.',
      });
      return true;
    }
    const png = Buffer.from(base64, 'base64');
    res.statusCode = 200;
    setEmbedCorsHeaders(res);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.end(png);
    return true;
  }

  // GET /api/uipc/:id/stream — Server-Sent Events pushing real-time click ripples & actions
  if (subroute === 'stream' && method === 'GET') {
    res.statusCode = 200;
    setEmbedCorsHeaders(res);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('snapshot', serializeUipcSessionPublic(session, 0));

    const unsubscribe = subscribeUipcSession(session.id, (evt, updated) => {
      writeEvent('action', {
        event: evt,
        activeWindow: updated.activeWindow,
        cursor: updated.cursor,
        dimensions: updated.dimensions,
        hasScreenshot: Boolean(updated.lastScreenshotBase64),
        lastScreenshotAt: updated.lastScreenshotAt
          ? new Date(updated.lastScreenshotAt).toISOString()
          : null,
      });
    });

    const keepAlive = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(keepAlive);
        return;
      }
      res.write(`: ping ${Date.now()}\n\n`);
    }, 15_000);

    const cleanup = () => {
      clearInterval(keepAlive);
      unsubscribe();
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    return true;
  }

  // POST /api/uipc/:id/refresh-stream — Refresh ephemeral VNC stream URL/token
  if (subroute === 'refresh-stream' && method === 'POST') {
    const body = await readJsonBody(req);
    const viewOnly = typeof body['viewOnly'] === 'boolean' ? body['viewOnly'] : session.viewOnly;
    const streamRes = await createInstaboxDesktopStream(session.machineId, session.ownerUid, {
      ttlSeconds: 3600,
      viewOnly,
    });
    if (!streamRes.ok || !streamRes.data) {
      sendJson(res, 502, {
        ok: false,
        error: streamRes.error || 'Could not refresh VM desktop stream.',
      });
      return true;
    }
    session.viewOnly = viewOnly;
    updateUipcSessionStream(session.id, streamRes.data);
    sendJson(res, 200, {
      ok: true,
      stream: streamRes.data,
      session: serializeUipcSessionPublic(session, session.nextSeq - 1),
    });
    return true;
  }

  // POST /api/uipc/:id/event — Push live action/caption marker into the embed
  if (subroute === 'event' && method === 'POST') {
    const body = await readJsonBody(req);
    const summary = typeof body['summary'] === 'string' && body['summary'].trim()
      ? body['summary'].trim().slice(0, 280)
      : 'AI activity update';
    const action = typeof body['action'] === 'string' && body['action'].trim()
      ? body['action'].trim().slice(0, 48)
      : 'announce';
    const emitted = recordUipcEvent(
      {
        action,
        source: 'uipc',
        summary,
        status:
          body['status'] === 'warning' || body['status'] === 'error' || body['status'] === 'info'
            ? body['status']
            : 'ok',
        x: typeof body['x'] === 'number' && Number.isFinite(body['x']) ? Math.round(body['x']) : undefined,
        y: typeof body['y'] === 'number' && Number.isFinite(body['y']) ? Math.round(body['y']) : undefined,
      },
      { sessionId: session.id },
    );
    sendJson(res, 200, { ok: true, event: emitted[0] ?? null });
    return true;
  }

  sendJson(res, 405, { ok: false, error: `Method ${method} not allowed.` });
  return true;
}
