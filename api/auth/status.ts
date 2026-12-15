import type { IncomingMessage, ServerResponse } from 'node:http';
import { getOAuthSession, verifyGithubPkceConnection, SESSION_COOKIE_NAME } from '../../server/oauthHelpers.ts';

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

function parseSessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export default function handler(req: IncomingMessage, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }
  const sid = parseSessionCookie(req.headers.cookie);
  const session = getOAuthSession(sid);
  const gh = verifyGithubPkceConnection();
  res.status(200).json({
    connected: Boolean(session) || gh.verified,
    github: gh,
  });
}
