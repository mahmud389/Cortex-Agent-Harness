import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../../server/firebaseAuth.ts';
import {
  SESSION_COOKIE_NAME,
  createPkceAuthCode,
  getOAuthSession,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from '../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function parseSessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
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
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
    return;
  }
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    sendJson(res, 401, { error: 'Sign in with Google before authorizing an MCP client.' });
    return;
  }

  const body = await readJsonBody(req);
  const clientId = typeof body['client_id'] === 'string' ? body['client_id'] : 'mcp-client';
  const redirectUri = typeof body['redirect_uri'] === 'string' ? body['redirect_uri'] : '';
  const codeChallenge = typeof body['code_challenge'] === 'string' ? body['code_challenge'] : '';
  const state = typeof body['state'] === 'string' ? body['state'] : '';
  const scopes = Array.isArray(body['scopes'])
    ? (body['scopes'] as string[])
    : ['mcp:tools', 'read:user', 'repo', 'vercel:deploy'];

  if (!redirectUri || !codeChallenge) {
    sendJson(res, 400, { error: 'Missing redirect_uri or code_challenge.' });
    return;
  }

  const cookieSession = getOAuthSession(parseSessionCookie(req.headers.cookie));
  const gh = verifyGithubPkceConnection();
  const vc = verifyVercelClientIdConnection(undefined, firebaseUser.uid);

  const githubLogin =
    typeof body['github_login'] === 'string' && body['github_login'].trim()
      ? body['github_login'].trim()
      : cookieSession?.login || gh.account || null;
  const vercelUsername =
    typeof body['vercel_username'] === 'string' && body['vercel_username'].trim()
      ? body['vercel_username'].trim()
      : vc.account?.username || (vc.verified ? 'vercel-connected' : null);

  const code = createPkceAuthCode({
    clientId,
    redirectUri,
    codeChallenge,
    scopes,
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    githubLogin,
    vercelUsername,
  });

  const redirect = new URL(redirectUri);
  redirect.searchParams.set('code', code);
  if (state) redirect.searchParams.set('state', state);

  sendJson(res, 200, { ok: true, redirect_url: redirect.toString() });
}
