import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../../../server/firebaseAuth.ts';
import {
  deleteUserVercelToken,
  recordActivityEvent,
  saveUserVercelToken,
  verifyVercelClientIdConnection,
} from '../../../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: Record<string, unknown>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    res.status(401).json({ error: 'Sign in with Google first to manage your Vercel token.' });
    return;
  }

  if (req.method === 'DELETE') {
    deleteUserVercelToken(firebaseUser.uid);
    recordActivityEvent({
      source: 'oauth-center',
      tool: 'vercel.remove_user_token',
      status: 'warning',
      summary: `Removed Vercel token for ${firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
      durationMs: 1,
    });
    res.status(200).json({
      ok: true,
      vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
    });
    return;
  }

  if (req.method === 'POST') {
    const rawToken = typeof req.body?.['token'] === 'string' ? req.body['token'].trim() : '';
    if (!rawToken || rawToken.length < 10) {
      res.status(400).json({ error: 'Enter a valid Vercel personal access token.' });
      return;
    }

    try {
      const userResp = await fetch('https://api.vercel.com/v2/user', {
        headers: { Authorization: `Bearer ${rawToken}` },
      });
      if (!userResp.ok) {
        res.status(400).json({ error: 'Vercel rejected this token. Check that it is valid and active.' });
        return;
      }
      const payload = (await userResp.json()) as {
        user?: { username?: string; email?: string; name?: string };
      };
      const profile = {
        username: payload.user?.username ?? null,
        email: payload.user?.email ?? null,
        name: payload.user?.name ?? null,
      };
      saveUserVercelToken(firebaseUser.uid, rawToken, profile);
      recordActivityEvent({
        source: 'oauth-center',
        tool: 'vercel.set_user_token',
        status: 'ok',
        summary: `Vercel token verified for ${profile.username ? `@${profile.username}` : firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
        durationMs: 120,
      });
      res.status(200).json({
        ok: true,
        vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
        account: profile,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach Vercel API to verify token.' });
    }
    return;
  }

  res.status(405).json({ error: 'Method not allowed. Use POST or DELETE.' });
}
