import type { IncomingMessage, ServerResponse } from 'node:http';
import { executeMcpToolCall, handleJsonRpcMessage } from '../server/mcpRouter.ts';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import { verifyPersonalBearerToken } from '../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const bearerMeta = verifyPersonalBearerToken(req.headers.authorization);
    const context = {
      source: firebaseUser ? 'firebase-auth' : bearerMeta ? 'bearer-mcp-client' : 'vercel-serverless',
      firebaseUser,
      bearerTokenLabel: bearerMeta?.label ?? null,
    };

    if (req.method === 'GET') {
      const status = await executeMcpToolCall('cortex.get_platform_status', {}, context);
      sendJson(res, 200, status.data);
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await handleJsonRpcMessage(body, context);
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed. Use GET or POST.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unexpected MCP server error',
    });
  }
}
