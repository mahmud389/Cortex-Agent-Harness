import type { IncomingMessage, ServerResponse } from 'node:http';
import { getAppUrl, getEnvReadiness, getRedirectUri } from '../../server/oauthHelpers.ts';

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default function handler(req: IncomingMessage, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }
  res.status(200).json({
    app_url: getAppUrl(),
    redirect_uri: getRedirectUri('/auth/callback'),
    variables: getEnvReadiness(),
  });
}
