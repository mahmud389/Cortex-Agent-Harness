import type { McpCallContext } from './mcpRouter.ts';
import { executeMcpToolCall, getAllMcpTools } from './mcpRouter.ts';

export type AiProviderId =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'huggingface'
  | 'cloudflare'
  | 'custom';

export type AiToolGroup = 'core' | 'studio' | 'vm' | 'sandbox' | 'browser' | 'deploy';

export interface AiStreamEvent {
  type:
    | 'session_start'
    | 'lifecycle_event'
    | 'tool_start'
    | 'tool_log'
    | 'tool_result'
    | 'artifact'
    | 'assistant_delta'
    | 'done'
    | 'error';
  at: string;
  data: Record<string, unknown>;
}

export interface AiChatMessageInput {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface ProviderConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  accountId?: string;
  customAuthHeader?: string;
}

interface NormalizedToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface ToolCallItem {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

const DEFAULT_MODELS: Record<AiProviderId, string[]> = {
  openai: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini', 'o4-mini'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  anthropic: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b', 'mixtral-8x7b-32768'],
  huggingface: [
    'Qwen/Qwen2.5-Coder-32B-Instruct',
    'meta-llama/Llama-3.3-70B-Instruct',
    'mistralai/Mistral-Small-24B-Instruct-2501',
  ],
  cloudflare: [
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/meta/llama-3.1-8b-instruct',
    '@cf/qwen/qwen2.5-coder-32b-instruct',
  ],
  custom: [],
};

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••' + clean.slice(-2);
  const prefix = clean.slice(0, Math.min(4, clean.indexOf('-') > 0 ? clean.indexOf('-') + 1 : 3));
  return `${prefix}••••${clean.slice(-4)}`;
}

function isBlockedHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host === '::1') {
      return true;
    }
  }
  return false;
}

export function validateExternalEndpointUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: 'Endpoint base URL is required.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid HTTPS endpoint URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Custom endpoint URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Endpoint URL must not embed credentials.' };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return { ok: false, error: 'Private or loopback endpoint URLs are blocked for security.' };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

function resolveOpenAiCompatibleBase(cfg: ProviderConfig): { ok: true; url: string } | { ok: false; error: string } {
  if (cfg.provider === 'openai') {
    if (cfg.baseUrl?.trim()) return validateExternalEndpointUrl(cfg.baseUrl);
    return { ok: true, url: 'https://api.openai.com/v1' };
  }
  if (cfg.provider === 'groq') return { ok: true, url: 'https://api.groq.com/openai/v1' };
  if (cfg.provider === 'huggingface') return { ok: true, url: 'https://router.huggingface.co/v1' };
  if (cfg.provider === 'cloudflare') {
    if (cfg.baseUrl?.trim()) return validateExternalEndpointUrl(cfg.baseUrl);
    const acct = (cfg.accountId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(acct)) {
      return { ok: false, error: 'Provide your Cloudflare Account ID (or full Workers AI OpenAI base URL).' };
    }
    return { ok: true, url: `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/v1` };
  }
  if (cfg.provider === 'custom') {
    return validateExternalEndpointUrl(cfg.baseUrl || '');
  }
  return { ok: false, error: `Provider ${cfg.provider} does not use an OpenAI-compatible base URL.` };
}

function buildAuthHeaders(cfg: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const customHeader = cfg.customAuthHeader?.trim();
  if (cfg.provider === 'custom' && customHeader && /^[a-zA-Z0-9-]+$/.test(customHeader)) {
    headers[customHeader] = cfg.apiKey;
  } else {
    headers['Authorization'] = `Bearer ${cfg.apiKey}`;
  }
  return headers;
}

function sanitizeProviderId(raw: unknown): AiProviderId | null {
  const allowed: AiProviderId[] = [
    'openai',
    'gemini',
    'anthropic',
    'groq',
    'huggingface',
    'cloudflare',
    'custom',
  ];
  return typeof raw === 'string' && allowed.includes(raw as AiProviderId)
    ? (raw as AiProviderId)
    : null;
}

export async function validateAiProviderKey(body: Record<string, unknown>): Promise<{
  status: number;
  data: Record<string, unknown>;
}> {
  const provider = sanitizeProviderId(body['provider']);
  if (!provider) {
    return { status: 400, data: { ok: false, error: 'Unsupported AI provider.' } };
  }
  const apiKey = typeof body['apiKey'] === 'string' ? body['apiKey'].trim() : '';
  if (!apiKey || apiKey.length < 6) {
    return { status: 400, data: { ok: false, error: 'Enter a valid API key.' } };
  }
  const cfg: ProviderConfig = {
    provider,
    apiKey,
    model: typeof body['model'] === 'string' ? body['model'].trim() : '',
    baseUrl: typeof body['baseUrl'] === 'string' ? body['baseUrl'].trim() : undefined,
    accountId: typeof body['accountId'] === 'string' ? body['accountId'].trim() : undefined,
    customAuthHeader:
      typeof body['customAuthHeader'] === 'string' ? body['customAuthHeader'].trim() : undefined,
  };
  const maskedKey = maskApiKey(apiKey);

  try {
    if (provider === 'gemini') {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) {
        return {
          status: 400,
          data: { ok: false, maskedKey, error: `Google Gemini rejected the key (HTTP ${resp.status}).` },
        };
      }
      const json = (await resp.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const models = (json.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter(Boolean)
        .slice(0, 30);
      return {
        status: 200,
        data: {
          ok: true,
          provider,
          maskedKey,
          models: models.length > 0 ? models : DEFAULT_MODELS.gemini,
          note: `Verified live with Google Gemini (${models.length || DEFAULT_MODELS.gemini.length} models).`,
        },
      };
    }

    if (provider === 'anthropic') {
      const resp = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) {
        return {
          status: 400,
          data: { ok: false, maskedKey, error: `Anthropic rejected the key (HTTP ${resp.status}).` },
        };
      }
      const json = (await resp.json()) as { data?: Array<{ id?: string }> };
      const models = (json.data || []).map((m) => m.id || '').filter(Boolean).slice(0, 30);
      return {
        status: 200,
        data: {
          ok: true,
          provider,
          maskedKey,
          models: models.length > 0 ? models : DEFAULT_MODELS.anthropic,
          note: `Verified live with Anthropic (${models.length || DEFAULT_MODELS.anthropic.length} models).`,
        },
      };
    }

    const base = resolveOpenAiCompatibleBase(cfg);
    if (!base.ok) return { status: 400, data: { ok: false, maskedKey, error: base.error } };
    const resp = await fetch(`${base.url}/models`, {
      headers: buildAuthHeaders(cfg),
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) {
      // Some HuggingFace / custom endpoints disallow GET /models while allowing POST /chat/completions
      if (provider === 'custom' && (resp.status === 404 || resp.status === 405)) {
        return {
          status: 200,
          data: {
            ok: true,
            provider,
            maskedKey,
            models: cfg.model ? [cfg.model] : [],
            note: 'Custom HTTPS endpoint reachable. Specify your model ID to run completions.',
          },
        };
      }
      return {
        status: 400,
        data: { ok: false, maskedKey, error: `Provider rejected key or URL (HTTP ${resp.status}).` },
      };
    }
    const json = (await resp.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      result?: Array<{ id?: string; name?: string }>;
    };
    const rawList = Array.isArray(json.data)
      ? json.data.map((m) => m.id || '')
      : Array.isArray(json.result)
        ? json.result.map((m) => m.name || m.id || '')
        : [];
    const models = rawList.filter(Boolean).slice(0, 40);
    return {
      status: 200,
      data: {
        ok: true,
        provider,
        maskedKey,
        models: models.length > 0 ? models : DEFAULT_MODELS[provider],
        note: `Verified live with ${provider.toUpperCase()} (${models.length || DEFAULT_MODELS[provider].length} models available).`,
      },
    };
  } catch (err) {
    return {
      status: 502,
      data: {
        ok: false,
        maskedKey,
        error: err instanceof Error ? err.message : 'Unable to reach provider endpoint.',
      },
    };
  }
}

function classifyToolGroup(name: string, moduleName?: string): AiToolGroup {
  const n = name.toLowerCase();
  const m = (moduleName || '').toLowerCase();
  if (n.startsWith('studio_') || m.includes('studio_ide')) return 'studio';
  if (n.startsWith('vm_') || n.startsWith('instabox.') || m.includes('vm')) return 'vm';
  if (n.includes('sandbox') || n === 'run_sandbox_terminal') return 'sandbox';
  if (n.includes('browser') || n.includes('playwright')) return 'browser';
  if (n.includes('vercel') || n.includes('github') || n.includes('deploy') || n.includes('project')) {
    return 'deploy';
  }
  return 'core';
}

function selectToolsForAgent(ctx: McpCallContext, enabledGroups: Set<AiToolGroup>): {
  defs: NormalizedToolDef[];
  totalRegistered: number;
  allNames: string[];
} {
  const all = getAllMcpTools(ctx);
  const allNames = all.map((t) => t.name);

  const prioritized = all.filter((t) => {
    const grp = classifyToolGroup(t.name, t.annotations?.module);
    return enabledGroups.has(grp);
  });

  // Always prefer rich-schema tools first and cap schema payload so LLMs stay fast & reliable
  const picked: NormalizedToolDef[] = [];
  const seen = new Set<string>();

  const pushTool = (name: string, description: string, inputSchema: Record<string, unknown>) => {
    if (seen.has(name)) return;
    seen.add(name);
    picked.push({
      name: sanitizeToolName(name),
      description: description.slice(0, 260),
      inputSchema: normalizeJsonSchema(inputSchema),
    });
  };

  // Virtual lifecycle & universal dispatch tools for true 300+ tool parity
  pushTool(
    'complete_task',
    'Emit a structured task completion report rendered as a celebratory UI card.',
    {
      type: 'object',
      required: ['title', 'summary'],
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        status: { type: 'string', enum: ['completed', 'partial', 'needs_attention'] },
        artifacts: { type: 'array', items: { type: 'string' } },
        previewUrl: { type: 'string' },
      },
    },
  );

  pushTool(
    'cortex_dispatch_any_tool',
    `Execute ANY of the ${all.length} registered Cortex MCP tools by exact name (including custom MCPs, VM, Studio IDE, Sandbox, Browser QA, GitHub, and Vercel).`,
    {
      type: 'object',
      required: ['toolName'],
      properties: {
        toolName: { type: 'string', description: 'Exact MCP tool name from the registry.' },
        args: { type: 'object', description: 'JSON arguments object for the tool.' },
      },
    },
  );

  for (const t of prioritized) {
    if (picked.length >= 42) break;
    const props = (t.inputSchema as { properties?: Record<string, unknown> })?.properties;
    const hasSchema = props && Object.keys(props).length > 0;
    if (!hasSchema && picked.length >= 26) continue;
    pushTool(t.name, t.description || t.name, t.inputSchema);
  }

  return { defs: picked, totalRegistered: all.length, allNames };
}

function sanitizeToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function buildReverseToolNameMap(ctx: McpCallContext): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of getAllMcpTools(ctx)) {
    map.set(sanitizeToolName(t.name), t.name);
  }
  return map;
}

function normalizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') {
    return { type: 'object', properties: {} };
  }
  const typeVal = schema['type'];
  if (typeVal === 'object') {
    return {
      type: 'object',
      properties:
        schema['properties'] && typeof schema['properties'] === 'object'
          ? schema['properties']
          : {},
      ...(Array.isArray(schema['required']) ? { required: schema['required'] } : {}),
    };
  }
  return { type: 'object', properties: {} };
}

function extractPreviewUrl(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  for (const key of ['previewUrl', 'url', 'shortUrl', 'previewPath', 'externalUrl']) {
    const val = obj[key];
    if (typeof val === 'string' && (val.startsWith('https://') || val.startsWith('http://') || val.startsWith('/api/') || val.startsWith('/p/'))) {
      return val;
    }
  }
  const nested = obj['project'] || obj['preview'] || obj['stream'];
  if (nested && typeof nested === 'object') {
    return extractPreviewUrl(nested);
  }
  return null;
}

function extractHtmlArtifact(data: unknown): { title: string; html: string } | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj['html'] === 'string' && obj['html'].includes('<')) {
    return { title: String(obj['name'] || obj['title'] || 'HTML Preview'), html: obj['html'] };
  }
  if (typeof obj['content'] === 'string' && /<!doctype html|<html/i.test(obj['content'])) {
    return { title: String(obj['path'] || 'HTML File'), html: obj['content'] };
  }
  return null;
}

async function callOpenAiCompatibleTurn(
  cfg: ProviderConfig,
  messages: Array<Record<string, unknown>>,
  tools: NormalizedToolDef[],
  signal?: AbortSignal,
): Promise<{ text: string; toolCalls: ToolCallItem[] }> {
  const base = resolveOpenAiCompatibleBase(cfg);
  if (!base.ok) throw new Error(base.error);
  const payload: Record<string, unknown> = {
    model: cfg.model || DEFAULT_MODELS[cfg.provider][0] || 'gpt-4.1-mini',
    messages,
    temperature: 0.2,
  };
  if (tools.length > 0) {
    payload['tools'] = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));
    payload['tool_choice'] = 'auto';
  }
  const resp = await fetch(`${base.url}/chat/completions`, {
    method: 'POST',
    headers: buildAuthHeaders(cfg),
    body: JSON.stringify(payload),
    signal,
  });
  const rawText = await resp.text();
  if (!resp.ok) {
    throw new Error(`${cfg.provider.toUpperCase()} HTTP ${resp.status}: ${rawText.slice(0, 260)}`);
  }
  const json = JSON.parse(rawText) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };
  const msg = json.choices?.[0]?.message;
  const toolCalls: ToolCallItem[] = (msg?.tool_calls || []).map((tc, idx) => {
    let args: Record<string, unknown> = {};
    if (tc.function?.arguments) {
      try {
        const parsed = JSON.parse(tc.function.arguments);
        if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
      } catch {
        args = {};
      }
    }
    return {
      id: tc.id || `call_${Date.now()}_${idx}`,
      name: tc.function?.name || '',
      args,
    };
  });
  return {
    text: typeof msg?.content === 'string' ? msg.content : '',
    toolCalls: toolCalls.filter((t) => Boolean(t.name)),
  };
}

async function callGeminiTurn(
  cfg: ProviderConfig,
  systemInstruction: string,
  contents: Array<Record<string, unknown>>,
  tools: NormalizedToolDef[],
  signal?: AbortSignal,
): Promise<{ text: string; toolCalls: ToolCallItem[]; rawParts: Array<Record<string, unknown>> }> {
  const model = cfg.model || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: { temperature: 0.2 },
  };
  if (tools.length > 0) {
    body['tools'] = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        })),
      },
    ];
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.apiKey,
    },
    body: JSON.stringify(body),
    signal,
  });
  const rawText = await resp.text();
  if (!resp.ok) {
    throw new Error(`Gemini HTTP ${resp.status}: ${rawText.slice(0, 260)}`);
  }
  const json = JSON.parse(rawText) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  };
  const parts = json.candidates?.[0]?.content?.parts || [];
  let text = '';
  const toolCalls: ToolCallItem[] = [];
  parts.forEach((p, idx) => {
    if (typeof p.text === 'string') text += p.text;
    if (p.functionCall?.name) {
      toolCalls.push({
        id: `gem_${Date.now()}_${idx}`,
        name: p.functionCall.name,
        args: (p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {}) as Record<string, unknown>,
      });
    }
  });
  return { text, toolCalls, rawParts: parts as Array<Record<string, unknown>> };
}

async function callAnthropicTurn(
  cfg: ProviderConfig,
  systemInstruction: string,
  messages: Array<Record<string, unknown>>,
  tools: NormalizedToolDef[],
  signal?: AbortSignal,
): Promise<{ text: string; toolCalls: ToolCallItem[]; rawContent: Array<Record<string, unknown>> }> {
  const model = cfg.model || 'claude-sonnet-4-20250514';
  const body: Record<string, unknown> = {
    model,
    max_tokens: 2048,
    system: systemInstruction,
    messages,
  };
  if (tools.length > 0) {
    body['tools'] = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
  }
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  });
  const rawText = await resp.text();
  if (!resp.ok) {
    throw new Error(`Anthropic HTTP ${resp.status}: ${rawText.slice(0, 260)}`);
  }
  const json = JSON.parse(rawText) as {
    content?: Array<{
      type?: string;
      text?: string;
      id?: string;
      name?: string;
      input?: Record<string, unknown>;
    }>;
  };
  const content = json.content || [];
  let text = '';
  const toolCalls: ToolCallItem[] = [];
  content.forEach((blk, idx) => {
    if (blk.type === 'text' && typeof blk.text === 'string') text += blk.text;
    if (blk.type === 'tool_use' && blk.name) {
      toolCalls.push({
        id: blk.id || `ant_${Date.now()}_${idx}`,
        name: blk.name,
        args: (blk.input && typeof blk.input === 'object' ? blk.input : {}) as Record<string, unknown>,
      });
    }
  });
  return { text, toolCalls, rawContent: content as Array<Record<string, unknown>> };
}

export async function runAiPlaygroundStream(opts: {
  body: Record<string, unknown>;
  mcpCtx: McpCallContext;
  emit: (event: AiStreamEvent) => void;
  signal?: AbortSignal;
}) {
  const { body, mcpCtx, emit, signal } = opts;
  const startedAt = Date.now();
  const provider = sanitizeProviderId(body['provider']);
  if (!provider) {
    emit({ type: 'error', at: new Date().toISOString(), data: { error: 'Unsupported AI provider.' } });
    return;
  }
  const apiKey = typeof body['apiKey'] === 'string' ? body['apiKey'].trim() : '';
  if (!apiKey || apiKey.length < 6) {
    emit({ type: 'error', at: new Date().toISOString(), data: { error: 'Missing or invalid BYOK API key.' } });
    return;
  }
  const cfg: ProviderConfig = {
    provider,
    apiKey,
    model: typeof body['model'] === 'string' && body['model'].trim()
      ? body['model'].trim()
      : DEFAULT_MODELS[provider][0] || 'default',
    baseUrl: typeof body['baseUrl'] === 'string' ? body['baseUrl'].trim() : undefined,
    accountId: typeof body['accountId'] === 'string' ? body['accountId'].trim() : undefined,
    customAuthHeader:
      typeof body['customAuthHeader'] === 'string' ? body['customAuthHeader'].trim() : undefined,
  };

  const incomingMessages = Array.isArray(body['messages'])
    ? (body['messages'] as AiChatMessageInput[]).filter(
        (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
      )
    : [];
  if (incomingMessages.length === 0) {
    emit({ type: 'error', at: new Date().toISOString(), data: { error: 'Provide a prompt message.' } });
    return;
  }

  const rawGroups = Array.isArray(body['toolGroups']) ? body['toolGroups'] : ['core', 'studio', 'vm', 'sandbox', 'browser', 'deploy'];
  const enabledGroups = new Set<AiToolGroup>();
  for (const g of rawGroups) {
    if (g === 'core' || g === 'studio' || g === 'vm' || g === 'sandbox' || g === 'browser' || g === 'deploy') {
      enabledGroups.add(g);
    }
  }

  const { defs: tools, totalRegistered, allNames } = selectToolsForAgent(mcpCtx, enabledGroups);
  const reverseNameMap = buildReverseToolNameMap(mcpCtx);
  const toolsUsed: string[] = [];
  const artifacts: Array<{ label: string; kind: string; url?: string; content?: string }> = [];
  const sessionId = `pg_${Date.now().toString(36)}`;

  emit({
    type: 'session_start',
    at: new Date().toISOString(),
    data: {
      event: 'session_start',
      sessionId,
      provider,
      model: cfg.model,
      maskedKey: maskApiKey(apiKey),
      toolCount: tools.length,
      totalRegistered,
      enabledGroups: Array.from(enabledGroups),
    },
  });

  const sampleList = allNames.slice(0, 60).join(', ');
  const systemInstruction = [
    'You are the Cortex Platform AI Agent running inside Cortex AI Playground with full MCP tool parity.',
    `You have direct access to ${totalRegistered} Cortex MCP tools (VM terminal/desktop, Cortex Studio IDE workspaces/files, Node/Python Sandbox, Browser QA, GitHub, Vercel, and Custom MCPs).`,
    `If a tool you need is not directly declared, call cortex_dispatch_any_tool with its exact toolName. Registry sample: ${sampleList}`,
    'When finishing a multi-step engineering task, call complete_task with a concise summary and any artifacts/previewUrl so the user receives a rich UI completion report.',
    'Never print or ask for raw API keys.',
  ].join('\n');

  const executeTool = async (call: ToolCallItem): Promise<Record<string, unknown>> => {
    const callStarted = Date.now();
    let targetName = reverseNameMap.get(call.name) || call.name;
    let targetArgs = call.args || {};

    if (call.name === 'complete_task') {
      const payload = {
        event: 'complete_task',
        title: String(targetArgs['title'] || 'Task Completed'),
        summary: String(targetArgs['summary'] || 'Completed requested workflow.'),
        status: String(targetArgs['status'] || 'completed'),
        artifacts: Array.isArray(targetArgs['artifacts']) ? targetArgs['artifacts'] : [],
        previewUrl: typeof targetArgs['previewUrl'] === 'string' ? targetArgs['previewUrl'] : undefined,
        durationMs: Date.now() - startedAt,
        toolsUsed: Array.from(new Set(toolsUsed)),
      };
      emit({ type: 'lifecycle_event', at: new Date().toISOString(), data: payload });
      return { ok: true, reported: true, ...payload };
    }

    if (call.name === 'cortex_dispatch_any_tool') {
      const requested = typeof targetArgs['toolName'] === 'string' ? targetArgs['toolName'].trim() : '';
      const subArgs =
        targetArgs['args'] && typeof targetArgs['args'] === 'object'
          ? (targetArgs['args'] as Record<string, unknown>)
          : {};
      if (!requested) {
        return { ok: false, error: 'Missing toolName for cortex_dispatch_any_tool.' };
      }
      targetName = requested;
      targetArgs = subArgs;
    }

    toolsUsed.push(targetName);
    emit({
      type: 'tool_start',
      at: new Date().toISOString(),
      data: { id: call.id, tool: targetName, args: targetArgs },
    });
    emit({
      type: 'tool_log',
      at: new Date().toISOString(),
      data: { id: call.id, line: `→ Invoking ${targetName} via Cortex MCP Gateway` },
    });

    const outcome = await executeMcpToolCall(targetName, targetArgs, mcpCtx);
    const durationMs = Date.now() - callStarted;

    if (targetName === 'introduce_ai_agent') {
      emit({
        type: 'lifecycle_event',
        at: new Date().toISOString(),
        data: {
          event: 'introduce_ai_agent',
          provider,
          model: cfg.model,
          durationMs,
          raw: outcome.data,
        },
      });
    }

    const previewUrl = extractPreviewUrl(outcome.data);
    if (previewUrl) {
      artifacts.push({ label: `${targetName} preview`, kind: 'preview', url: previewUrl });
      emit({
        type: 'artifact',
        at: new Date().toISOString(),
        data: { label: `${targetName} preview`, kind: 'preview', url: previewUrl },
      });
    }
    const htmlArt = extractHtmlArtifact(outcome.data);
    if (htmlArt) {
      artifacts.push({ label: htmlArt.title, kind: 'html', content: htmlArt.html });
      emit({
        type: 'artifact',
        at: new Date().toISOString(),
        data: { label: htmlArt.title, kind: 'html', content: htmlArt.html },
      });
    }

    emit({
      type: 'tool_log',
      at: new Date().toISOString(),
      data: {
        id: call.id,
        line: `${outcome.isError ? '✕' : '✓'} ${targetName} finished in ${durationMs}ms`,
      },
    });
    emit({
      type: 'tool_result',
      at: new Date().toISOString(),
      data: {
        id: call.id,
        tool: targetName,
        ok: !outcome.isError,
        durationMs,
        result: outcome.data,
      },
    });

    return { ok: !outcome.isError, tool: targetName, durationMs, data: outcome.data };
  };

  try {
    const MAX_ROUNDS = 6;

    if (provider === 'gemini') {
      const contents: Array<Record<string, unknown>> = incomingMessages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const turn = await callGeminiTurn(cfg, systemInstruction, contents, tools, signal);
        if (turn.text) {
          emit({ type: 'assistant_delta', at: new Date().toISOString(), data: { text: turn.text } });
        }
        if (turn.toolCalls.length === 0) break;
        contents.push({ role: 'model', parts: turn.rawParts });
        const respParts: Array<Record<string, unknown>> = [];
        for (const tc of turn.toolCalls) {
          const result = await executeTool(tc);
          respParts.push({
            functionResponse: { name: tc.name, response: result },
          });
        }
        contents.push({ role: 'user', parts: respParts });
      }
    } else if (provider === 'anthropic') {
      const messages: Array<Record<string, unknown>> = incomingMessages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const turn = await callAnthropicTurn(cfg, systemInstruction, messages, tools, signal);
        if (turn.text) {
          emit({ type: 'assistant_delta', at: new Date().toISOString(), data: { text: turn.text } });
        }
        if (turn.toolCalls.length === 0) break;
        messages.push({ role: 'assistant', content: turn.rawContent });
        const toolResults: Array<Record<string, unknown>> = [];
        for (const tc of turn.toolCalls) {
          const result = await executeTool(tc);
          toolResults.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: JSON.stringify(result).slice(0, 12000),
          });
        }
        messages.push({ role: 'user', content: toolResults });
      }
    } else {
      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemInstruction },
        ...incomingMessages.map((m) => ({ role: m.role, content: m.content })),
      ];
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const turn = await callOpenAiCompatibleTurn(cfg, messages, tools, signal);
        if (turn.text) {
          emit({ type: 'assistant_delta', at: new Date().toISOString(), data: { text: turn.text } });
        }
        if (turn.toolCalls.length === 0) break;
        messages.push({
          role: 'assistant',
          content: turn.text || null,
          tool_calls: turn.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
          })),
        });
        for (const tc of turn.toolCalls) {
          const result = await executeTool(tc);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(result).slice(0, 12000),
          });
        }
      }
    }

    const totalMs = Date.now() - startedAt;
    emit({
      type: 'done',
      at: new Date().toISOString(),
      data: {
        event: 'session_end',
        sessionId,
        provider,
        model: cfg.model,
        durationMs: totalMs,
        toolsUsed: Array.from(new Set(toolsUsed)),
        artifactCount: artifacts.length,
      },
    });
  } catch (err) {
    emit({
      type: 'error',
      at: new Date().toISOString(),
      data: {
        error: err instanceof Error ? err.message : 'AI Playground execution error.',
      },
    });
  }
}
