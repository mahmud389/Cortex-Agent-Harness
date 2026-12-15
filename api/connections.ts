import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import {
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from '../server/oauthHelpers.ts';
import { EXTERNAL_MCPS, PRIMARY_MCPS } from '../server/registry.ts';

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed. Use GET.' });
    return;
  }
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    sendJson(res, 200, {
      primary_mcps: PRIMARY_MCPS,
      external_mcp_count: EXTERNAL_MCPS.length,
      github: verifyGithubPkceConnection(),
      vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
    });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Failed to load connections',
    });
  }
}
