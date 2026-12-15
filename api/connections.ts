import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import {
  SESSION_COOKIE_NAME,
  getOAuthSession,
  getRedirectUri,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from '../server/oauthHelpers.ts';
import { EXTERNAL_MCPS, PRIMARY_MCPS } from '../server/registry.ts';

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

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed. Use GET.' });
    return;
  }
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const cookieSession = getOAuthSession(parseSessionCookie(req.headers.cookie));
    const baseGh = verifyGithubPkceConnection();
    const github =
      !baseGh.verified && cookieSession?.provider === 'github'
        ? {
            connected: true,
            verified: true,
            auth_method: 'pkce',
            pkce_verified: true,
            scopes: cookieSession.scopes,
            client_id_configured: Boolean(process.env['GITHUB_CLIENT_ID']?.trim()),
            redirect_uri: getRedirectUri('/auth/callback'),
            account: cookieSession.login || 'github-user',
          }
        : baseGh;

    sendJson(res, 200, {
      primary_mcps: PRIMARY_MCPS,
      external_mcp_count: EXTERNAL_MCPS.length,
      github,
      vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
    });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Failed to load connections',
    });
  }
}
