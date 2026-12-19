import { auth } from './firebase';

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: T;
  error?: { code: number; message: string };
}

let inMemoryGoogleAccessToken: string | null = null;

export function setGoogleWorkspaceTokenMemory(token: string | null) {
  inMemoryGoogleAccessToken = token;
}

export function getGoogleWorkspaceTokenMemory(): string | null {
  return inMemoryGoogleAccessToken;
}

async function getHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    } catch {
      // Proceed without Authorization header if token refresh fails
    }
  }
  if (inMemoryGoogleAccessToken) {
    headers['X-Google-Access-Token'] = inMemoryGoogleAccessToken;
  }
  return headers;
}

export async function callMcpRpc<T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse<T>> {
  const headers = await getHeaders();
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params,
    }),
  });
  if (!res.ok) {
    throw new Error(`MCP request failed with status ${res.status}`);
  }
  return res.json() as Promise<JsonRpcResponse<T>>;
}

export async function callMcpTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; data: T }> {
  const resp = await callMcpRpc<{
    isError?: boolean;
    structuredContent?: T;
    content?: Array<{ type: string; text: string }>;
  }>('tools/call', { name, arguments: args });

  if (resp.error) {
    return {
      isError: true,
      data: { error: resp.error.message } as T,
    };
  }

  const structured = resp.result?.structuredContent;
  if (structured !== undefined) {
    return {
      isError: Boolean(resp.result?.isError),
      data: structured,
    };
  }

  const rawText = resp.result?.content?.[0]?.text || '{}';
  try {
    return {
      isError: Boolean(resp.result?.isError),
      data: JSON.parse(rawText) as T,
    };
  } catch {
    return {
      isError: Boolean(resp.result?.isError),
      data: { raw: rawText } as T,
    };
  }
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}
