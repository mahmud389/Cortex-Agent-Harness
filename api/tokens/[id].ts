import type { IncomingMessage, ServerResponse } from 'node:http';
import { listBearerTokens, revokeBearerToken } from '../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'DELETE') {
    res.status(405).json({ error: 'Method not allowed. Use DELETE.' });
    return;
  }
  const id = typeof req.query?.['id'] === 'string' ? req.query['id'] : '';
  const ok = id ? revokeBearerToken(id) : false;
  res.status(200).json({ ok, tokens: listBearerTokens() });
}
