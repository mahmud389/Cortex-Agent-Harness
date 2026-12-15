import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../../server/firebaseAuth.ts';
import {
  disconnectProviderSession,
  recordActivityEvent,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from '../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: Record<string, unknown>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const provider = typeof req.body?.['provider'] === 'string' ? req.body['provider'] : '';
  if (provider) {
    disconnectProviderSession(provider, firebaseUser?.uid);
    recordActivityEvent({
      source: 'oauth-center',
      tool: 'disconnect_provider',
      status: 'warning',
      summary: `Disconnected "${provider}" session`,
      durationMs: 1,
    });
  }
  res.status(200).json({
    ok: true,
    github: verifyGithubPkceConnection(),
    vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
  });
}
