import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import {
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from '../server/oauthHelpers.ts';
import { EXTERNAL_MCPS, PRIMARY_MCPS } from '../server/registry.ts';

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: IncomingMessage, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  res.status(200).json({
    primary_mcps: PRIMARY_MCPS,
    external_mcp_count: EXTERNAL_MCPS.length,
    github: verifyGithubPkceConnection(),
    vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
  });
}
