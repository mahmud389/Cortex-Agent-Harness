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
} from '../../server/oauthHelpers.ts';

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  send: (body: string) => void;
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const q = req.query || {};
  const error = typeof q['error'] === 'string' ? q['error'] : undefined;
  const code = typeof q['code'] === 'string' ? q['code'] : undefined;
  const state = typeof q['state'] === 'string' ? q['state'] : undefined;
  const cookies = parseCookies(req.headers.cookie);
  const stateNonce = cookies[STATE_COOKIE_NAME];

  const clearStateCookie = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0`;

  const pending = consumeOAuthState(state, stateNonce);
  if (error || !code || !pending) {
    res.setHeader('Set-Cookie', clearStateCookie);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(400).send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth PKCE state'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        code_verifier: pending.codeVerifier,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      scope?: string;
      error?: string;
    };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error || 'Token exchange failed');
    }

    let login = 'github-user';
    try {
      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
        },
      });
      if (userResp.ok) {
        const userData = (await userResp.json()) as { login?: string };
        if (userData.login) login = userData.login;
      }
    } catch {
      // Non-fatal profile lookup failure
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveOAuthSession(sessionId, {
      accessToken: tokenData.access_token,
      provider: 'github',
      authMethod: 'pkce',
      scopes: tokenData.scope ? tokenData.scope.split(/[\s,]+/).filter(Boolean) : pending.scopes,
      login,
    });

    recordActivityEvent({
      source: 'github-oauth',
      tool: 'github.verify_pkce_connection',
      status: 'ok',
      summary: `GitHub PKCE OAuth verified for @${login}`,
      durationMs: 180,
    });

    res.setHeader('Set-Cookie', [
      clearStateCookie,
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${7 * 24 * 60 * 60}`,
    ]);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('OAuth callback error:', err);
    res.setHeader('Set-Cookie', clearStateCookie);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(500).send(renderOAuthCallbackHtml(false, 'Token exchange failed'));
  }
}
