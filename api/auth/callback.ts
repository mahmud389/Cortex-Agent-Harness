import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  getRedirectUri,
  recordActivityEvent,
  renderOAuthCallbackHtml,
  saveOAuthSession,
  sealOAuthSessionCookie,
} from '../../server/oauthHelpers.ts';

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

function sendHtml(res: ServerResponse, status: number, html: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function getQueryParam(req: VercelRequest, name: string): string | undefined {
  const q = req.query?.[name];
  if (typeof q === 'string') return q;
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(name) ?? undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  const error = getQueryParam(req, 'error');
  const code = getQueryParam(req, 'code');
  const state = getQueryParam(req, 'state');
  const cookies = parseCookies(req.headers.cookie);
  const stateNonce = cookies[STATE_COOKIE_NAME];

  const clearStateCookie = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;

  const pending = consumeOAuthState(state, stateNonce);
  if (error || !code || !pending) {
    res.setHeader('Set-Cookie', clearStateCookie);
    sendHtml(res, 400, renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth PKCE state'));
    return;
  }

  try {
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim() || '';
    const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim() || '';
    const redirectUri = getRedirectUri('/auth/callback');

    if (!clientId || !clientSecret) {
      res.setHeader('Set-Cookie', clearStateCookie);
      sendHtml(
        res,
        500,
        renderOAuthCallbackHtml(
          false,
          'Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET in Vercel environment variables.',
        ),
      );
      return;
    }

    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Cortex-MCP-Gateway',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: pending.codeVerifier,
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      const detail = tokenData.error_description
        ? `${tokenData.error || 'error'}: ${tokenData.error_description}`
        : tokenData.error || `GitHub HTTP ${tokenResp.status}`;
      res.setHeader('Set-Cookie', clearStateCookie);
      sendHtml(res, 400, renderOAuthCallbackHtml(false, `GitHub token exchange failed — ${detail}`));
      return;
    }

    let login = 'github-user';
    try {
      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Cortex-MCP-Gateway',
        },
      });
      if (userResp.ok) {
        const userData = (await userResp.json()) as { login?: string };
        if (userData.login) login = userData.login;
      }
    } catch {
      // Non-fatal profile lookup failure
    }

    const finalScopes = tokenData.scope ? tokenData.scope.split(/[\s,]+/).filter(Boolean) : pending.scopes;
    const sessionId = crypto.randomBytes(32).toString('hex');
    const sessionPayload = {
      accessToken: tokenData.access_token,
      provider: 'github' as const,
      authMethod: 'pkce' as const,
      scopes: finalScopes,
      login,
    };
    saveOAuthSession(sessionId, sessionPayload);
    const sealedCookie = sealOAuthSessionCookie(sessionPayload);

    recordActivityEvent({
      source: 'github-oauth',
      tool: 'github.verify_pkce_connection',
      status: 'ok',
      summary: `GitHub PKCE OAuth verified for @${login}`,
      durationMs: 180,
    });

    res.setHeader('Set-Cookie', [
      clearStateCookie,
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sealedCookie)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${7 * 24 * 60 * 60}`,
    ]);
    sendHtml(res, 200, renderOAuthCallbackHtml(true, undefined, { provider: 'github', login, scopes: finalScopes }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected token exchange error';
    res.setHeader('Set-Cookie', clearStateCookie);
    sendHtml(res, 500, renderOAuthCallbackHtml(false, `Token exchange error: ${msg}`));
  }
}
