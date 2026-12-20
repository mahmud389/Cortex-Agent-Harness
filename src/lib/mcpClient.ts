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
    content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  }>('tools/call', { name, arguments: args });

  if (resp.error) {
    return {
      isError: true,
      data: { error: resp.error.message } as T,
    };
  }

  const imageBlock = resp.result?.content?.find(
    (c) => c.type === 'image' && typeof c.data === 'string' && c.data.length > 0,
  );
  const imgDataUrl = imageBlock
    ? `data:${imageBlock.mimeType || 'image/png'};base64,${imageBlock.data}`
    : undefined;

  const structured = resp.result?.structuredContent;
  if (structured !== undefined) {
    if (imgDataUrl && structured && typeof structured === 'object') {
      const enriched = {
        ...(structured as Record<string, unknown>),
        ...(!(structured as Record<string, unknown>)['data_url'] ? { data_url: imgDataUrl } : {}),
        ...(!(structured as Record<string, unknown>)['screenshot_data_url']
          ? { screenshot_data_url: imgDataUrl }
          : {}),
      };
      return {
        isError: Boolean(resp.result?.isError),
        data: enriched as T,
      };
    }
    return {
      isError: Boolean(resp.result?.isError),
      data: structured,
    };
  }

  const textBlock = resp.result?.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  const rawText = textBlock?.text || '{}';
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (imgDataUrl) {
      if (!parsed['data_url']) parsed['data_url'] = imgDataUrl;
      if (!parsed['screenshot_data_url']) parsed['screenshot_data_url'] = imgDataUrl;
    }
    return {
      isError: Boolean(resp.result?.isError),
      data: parsed as T,
    };
  } catch {
    return {
      isError: Boolean(resp.result?.isError),
      data: {
        raw: rawText,
        ...(imgDataUrl ? { data_url: imgDataUrl, screenshot_data_url: imgDataUrl } : {}),
      } as T,
    };
  }
}

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}
