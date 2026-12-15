import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createBearerToken,
  listBearerTokens,
  recordActivityEvent,
  revokeBearerToken,
} from '../server/oauthHelpers.ts';

interface VercelRequest extends IncomingMessage {
  body?: Record<string, unknown>;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'GET') {
    res.status(200).json({ tokens: listBearerTokens() });
    return;
  }

  if (req.method === 'POST') {
    const label = typeof req.body?.['label'] === 'string' ? req.body['label'] : 'MCP Client';
    const clientRaw = typeof req.body?.['client'] === 'string' ? req.body['client'] : 'Claude';
    const allowedClients = ['Claude', 'Gemini', 'ChatGPT', 'Custom'] as const;
    const client = allowedClients.includes(clientRaw as (typeof allowedClients)[number])
      ? (clientRaw as (typeof allowedClients)[number])
      : 'Custom';
    const created = createBearerToken(label, client);
    recordActivityEvent({
      source: 'token-vault',
      tool: 'create_mcp_token',
      status: 'ok',
      summary: `Issued Bearer token "${created.meta.label}" for ${created.meta.client}`,
      durationMs: 2,
    });
    res.status(200).json({
      plaintext: created.plaintext,
      meta: created.meta,
      tokens: listBearerTokens(),
    });
    return;
  }

  if (req.method === 'DELETE') {
    const id = typeof req.query?.['id'] === 'string' ? req.query['id'] : '';
    const removed = id ? revokeBearerToken(id) : false;
    res.status(200).json({ ok: removed, tokens: listBearerTokens() });
    return;
  }

  res.status(405).json({ error: 'Method not allowed.' });
}
