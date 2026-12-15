import type { IncomingMessage, ServerResponse } from 'node:http';
import { executeMcpToolCall, handleJsonRpcMessage } from '../server/mcpRouter.ts';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import { verifyPersonalBearerToken } from '../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: Record<string, unknown>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const bearerMeta = verifyPersonalBearerToken(req.headers.authorization);
  const context = {
    source: firebaseUser ? 'firebase-auth' : bearerMeta ? 'bearer-mcp-client' : 'vercel-serverless',
    firebaseUser,
    bearerTokenLabel: bearerMeta?.label ?? null,
  };

  if (req.method === 'GET') {
    const status = await executeMcpToolCall('cortex.get_platform_status', {}, context);
    res.status(200).json(status.data);
    return;
  }

  if (req.method === 'POST') {
    const result = await handleJsonRpcMessage(req.body || {}, context);
    res.status(200).json(result);
    return;
  }

  res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
}
