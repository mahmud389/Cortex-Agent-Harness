import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createPkceAccessToken,
  verifyPkceAuthCode,
  verifyS256Challenge,
} from '../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBodyParams(req: VercelRequest): Promise<Record<string, string>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('application/json') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    } catch {
      return {};
    }
  }
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  params.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'invalid_request', error_description: 'Use POST.' });
    return;
  }

  const params = await readBodyParams(req);
  const grantType = params['grant_type'];
  const code = params['code'] || '';
  const codeVerifier = params['code_verifier'] || '';

  if (grantType !== 'authorization_code') {
    sendJson(res, 400, { error: 'unsupported_grant_type' });
    return;
  }
  if (!code || !codeVerifier) {
    sendJson(res, 400, { error: 'invalid_request', error_description: 'Missing code or code_verifier.' });
    return;
  }

  const claims = verifyPkceAuthCode(code);
  if (!claims) {
    sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid or expired authorization code.' });
    return;
  }
  if (!verifyS256Challenge(codeVerifier, claims.codeChallenge)) {
    sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE S256 verification failed.' });
    return;
  }

  const accessToken = createPkceAccessToken({
    uid: claims.uid,
    email: claims.email,
    scopes: claims.scopes,
    githubLogin: claims.githubLogin,
    vercelUsername: claims.vercelUsername,
  });

  sendJson(res, 200, {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: 7 * 24 * 60 * 60,
    scope: claims.scopes.join(' '),
  });
}
