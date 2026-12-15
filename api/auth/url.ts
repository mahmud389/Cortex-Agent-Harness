import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  STATE_COOKIE_NAME,
  createOAuthState,
  getRedirectUri,
} from '../../server/oauthHelpers.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_SCOPE = 'read:user repo';

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default function handler(req: IncomingMessage, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }

  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  if (!clientId) {
    res.status(400).json({
      error: 'GITHUB_CLIENT_ID is not configured on the server.',
      configured: false,
      redirect_uri: getRedirectUri('/auth/callback'),
    });
    return;
  }

  const { state, nonce, codeChallenge } = createOAuthState('github', ['read:user', 'repo']);
  res.setHeader(
    'Set-Cookie',
    `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`,
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  res.status(200).json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
}
