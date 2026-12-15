import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../../../server/firebaseAuth.ts';
import {
  deleteUserVercelToken,
  recordActivityEvent,
  saveUserVercelToken,
  verifyVercelClientIdConnection,
} from '../../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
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

export default async function handler(req: VercelRequest, res: ServerResponse) {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    if (!firebaseUser) {
      sendJson(res, 401, { error: 'Sign in with Google first to manage your Vercel token.' });
      return;
    }

    if (req.method === 'DELETE') {
      deleteUserVercelToken(firebaseUser.uid);
      recordActivityEvent({
        source: 'oauth-center',
        tool: 'vercel.remove_user_token',
        status: 'warning',
        summary: `Removed Vercel token for ${firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
        durationMs: 1,
      });
      sendJson(res, 200, {
        ok: true,
        vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
      });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawToken = typeof body['token'] === 'string' ? body['token'].trim() : '';
      if (!rawToken || rawToken.length < 10) {
        sendJson(res, 400, { error: 'Enter a valid Vercel personal access token.' });
        return;
      }

      const userResp = await fetch('https://api.vercel.com/v2/user', {
        headers: {
          Authorization: `Bearer ${rawToken}`,
          Accept: 'application/json',
          'User-Agent': 'Cortex-MCP-Gateway',
        },
      });
      if (!userResp.ok) {
        const errText = await userResp.text().catch(() => '');
        sendJson(res, 400, {
          error: `Vercel rejected this token (HTTP ${userResp.status}). Check that it is valid and active.`,
          ...(errText ? { details: errText.slice(0, 200) } : {}),
        });
        return;
      }
      const payload = (await userResp.json()) as {
        user?: { username?: string; email?: string; name?: string };
      };
      const profile = {
        username: payload.user?.username ?? null,
        email: payload.user?.email ?? null,
        name: payload.user?.name ?? null,
      };
      saveUserVercelToken(firebaseUser.uid, rawToken, profile);
      recordActivityEvent({
        source: 'oauth-center',
        tool: 'vercel.set_user_token',
        status: 'ok',
        summary: `Vercel token verified for ${profile.username ? `@${profile.username}` : firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
        durationMs: 120,
      });
      sendJson(res, 200, {
        ok: true,
        vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
        account: profile,
      });
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed. Use POST or DELETE.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unexpected server error verifying Vercel token.',
    });
  }
}
