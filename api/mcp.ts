import type { IncomingMessage, ServerResponse } from 'node:http';
import { executeMcpToolCall, handleJsonRpcMessage } from '../server/mcpRouter.ts';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import {
  SESSION_COOKIE_NAME,
  getAppUrl,
  inspectPkceTokenExpired,
  verifyPersonalBearerToken,
  verifyPkceAccessToken,
} from '../server/oauthHelpers.ts';

function getCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Google-Access-Token');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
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
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Google-Access-Token');
    res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
    res.end();
    return;
  }

  const host = req.headers.host;
  const rawProto = (req.headers['x-forwarded-proto'] as string) || 'https';
  const proto = rawProto.split(',')[0].trim() || 'https';
  const baseUrl = host ? `${proto}://${host}` : getAppUrl();

  try {
    const authHeader = req.headers.authorization;
    const pkceClaims = verifyPkceAccessToken(authHeader);
    const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
    const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);

    const isAuthenticated = Boolean(pkceClaims || firebaseUser || bearerMeta);

    // RFC 9728 / MCP OAuth 2.1: Trigger PKCE login/refresh on unauthenticated or expired MCP clients
    if (!isAuthenticated) {
      const tokenExpired = inspectPkceTokenExpired(authHeader);
      res.setHeader(
        'WWW-Authenticate',
        tokenExpired
          ? `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", error="invalid_token", error_description="The access token expired. Use your refresh_token grant at ${baseUrl}/api/oauth/token.", scope="mcp:tools read:user repo vercel:deploy"`
          : `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="mcp:tools read:user repo vercel:deploy"`,
      );
      sendJson(res, 401, {
        error: tokenExpired ? 'invalid_token' : 'unauthorized',
        error_description: tokenExpired
          ? 'Access token expired. Refresh via grant_type=refresh_token at /api/oauth/token.'
          : 'Authentication required. Complete OAuth 2.1 + PKCE S256 authorization.',
        authorization_endpoint: `${baseUrl}/oauth/authorize`,
        token_endpoint: `${baseUrl}/api/oauth/token`,
        resource_metadata: `${baseUrl}/.well-known/oauth-protected-resource`,
      });
      return;
    }

    const rawFirebaseToken =
      firebaseUser && authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;

    const context = {
      source: pkceClaims
        ? 'pkce-oauth-client'
        : firebaseUser
          ? 'firebase-auth'
          : 'bearer-mcp-client',
      firebaseUser:
        firebaseUser ??
        (pkceClaims?.uid
          ? {
              uid: pkceClaims.uid,
              email: pkceClaims.email,
              name: null,
              emailVerified: true,
            }
          : bearerMeta?.ownerUid
            ? {
                uid: bearerMeta.ownerUid,
                email: bearerMeta.ownerEmail ?? null,
                name: null,
                emailVerified: true,
              }
            : null),
      bearerTokenLabel: bearerMeta?.label ?? null,
      pkceClaims,
      cookieSessionId: getCookie(req.headers.cookie, SESSION_COOKIE_NAME),
      baseUrl,
      firebaseIdToken: rawFirebaseToken,
      googleAccessToken:
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim() || null
          : null,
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
