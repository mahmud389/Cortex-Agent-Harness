import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  ScrollText,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { AgentLifecycleCard, type ParsedLifecycleEvent } from './AgentLifecycleCard';

type ProviderId =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'huggingface'
  | 'cloudflare'
  | 'custom';

type ToolGroup = 'core' | 'studio' | 'vm' | 'sandbox' | 'browser' | 'deploy';

interface ProviderMeta {
  id: ProviderId;
  name: string;
  placeholder: string;
  defaultModels: string[];
  needsBaseUrl?: boolean;
  needsAccountId?: boolean;
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    placeholder: 'sk-...',
    defaultModels: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini', 'o4-mini'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    placeholder: 'AIza...',
    defaultModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    placeholder: 'sk-ant-...',
    defaultModels: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  {
    id: 'groq',
    name: 'Groq',
    placeholder: 'gsk_...',
    defaultModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b'],
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    placeholder: 'hf_...',
    defaultModels: [
      'Qwen/Qwen2.5-Coder-32B-Instruct',
      'meta-llama/Llama-3.3-70B-Instruct',
      'mistralai/Mistral-Small-24B-Instruct-2501',
    ],
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    placeholder: 'cfut_... or API token',
    defaultModels: [
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      '@cf/meta/llama-3.1-8b-instruct',
      '@cf/qwen/qwen2.5-coder-32b-instruct',
    ],
    needsAccountId: true,
  },
  {
    id: 'custom',
    name: 'Custom API',
    placeholder: 'API key / Bearer token',
    defaultModels: [],
    needsBaseUrl: true,
  },
];

const TOOL_GROUPS: Array<{ id: ToolGroup; label: string }> = [
  { id: 'core', label: 'MCP Gateway' },
  { id: 'studio', label: 'Studio IDE' },
  { id: 'vm', label: 'VM Control' },
  { id: 'sandbox', label: 'Sandbox' },
  { id: 'browser', label: 'Browser QA' },
  { id: 'deploy', label: 'Deploy & Git' },
];

interface LiveToolInvocation {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
  durationMs?: number;
  result?: unknown;
}

interface ArtifactItem {
  id: string;
  label: string;
  kind: 'preview' | 'html';
  url?: string;
  content?: string;
}

interface PlaygroundEntry {
  id: string;
  role: 'user' | 'assistant' | 'lifecycle' | 'error';
  content?: string;
  tools?: LiveToolInvocation[];
  lifecycle?: ParsedLifecycleEvent;
  timestamp: string;
}

interface AiPlaygroundViewProps {
  getFreshIdToken: () => Promise<string | null>;
  totalTools: number;
}

export function AiPlaygroundView({ getFreshIdToken, totalTools }: AiPlaygroundViewProps) {
  const { t } = useI18n();
  const [provider, setProvider] = useState<ProviderId>('openai');
  const [apiKeys, setApiKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [maskedKeys, setMaskedKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [validated, setValidated] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [availableModels, setAvailableModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [selectedModels, setSelectedModels] = useState<Partial<Record<ProviderId, string>>>({});
  const [baseUrl, setBaseUrl] = useState('');
  const [accountId, setAccountId] = useState('');
  const [customAuthHeader, setCustomAuthHeader] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [showConfig, setShowConfig] = useState(true);
  const [validating, setValidating] = useState(false);
  const [configMsg, setConfigMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [enabledGroups, setEnabledGroups] = useState<ToolGroup[]>([
    'core',
    'studio',
    'vm',
    'sandbox',
    'browser',
    'deploy',
  ]);
  const [entries, setEntries] = useState<PlaygroundEntry[]>([]);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<Array<{ at: string; line: string }>>([]);
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'logs' | 'artifacts' | 'preview'>('logs');

  const abortRef = useRef<AbortController | null>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);

  const providerMeta = useMemo(
    () => PROVIDERS.find((p) => p.id === provider) || PROVIDERS[0],
    [provider],
  );

  const activeKey = apiKeys[provider] || '';
  const activeModels = availableModels[provider] || providerMeta.defaultModels;
  const activeModel = selectedModels[provider] || activeModels[0] || '';
  const isVerified = Boolean(validated[provider]);

  useEffect(() => {
    const el = feedContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [entries, running]);

  const activeArtifact = useMemo(
    () => artifacts.find((a) => a.id === activeArtifactId) || artifacts[artifacts.length - 1] || null,
    [artifacts, activeArtifactId],
  );

  const toggleGroup = (id: ToolGroup) => {
    setEnabledGroups((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
    );
  };

  const handleValidate = async () => {
    if (!activeKey.trim()) return;
    setValidating(true);
    setConfigMsg(null);
    try {
      const fbToken = await getFreshIdToken();
      const resp = await fetch('/api/ai/validate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(fbToken ? { Authorization: `Bearer ${fbToken}` } : {}),
        },
        body: JSON.stringify({
          provider,
          apiKey: activeKey.trim(),
          model: activeModel,
          baseUrl: baseUrl.trim() || undefined,
          accountId: accountId.trim() || undefined,
          customAuthHeader: customAuthHeader.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        maskedKey?: string;
        models?: string[];
        note?: string;
        error?: string;
      };
      if (data.maskedKey) {
        setMaskedKeys((prev) => ({ ...prev, [provider]: data.maskedKey }));
      }
      if (!resp.ok || !data.ok) {
        setValidated((prev) => ({ ...prev, [provider]: false }));
        setConfigMsg({ ok: false, text: data.error || 'Could not validate API key.' });
        return;
      }
      const models = Array.isArray(data.models) && data.models.length > 0 ? data.models : providerMeta.defaultModels;
      setAvailableModels((prev) => ({ ...prev, [provider]: models }));
      if (models.length > 0 && !models.includes(activeModel)) {
        setSelectedModels((prev) => ({ ...prev, [provider]: models[0] }));
      }
      setValidated((prev) => ({ ...prev, [provider]: true }));
      setConfigMsg({ ok: true, text: data.note || t('playground.validated') });
    } catch (err) {
      setConfigMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Validation request failed.',
      });
    } finally {
      setValidating(false);
    }
  };

  const handleClearKey = () => {
    setApiKeys((prev) => ({ ...prev, [provider]: '' }));
    setMaskedKeys((prev) => ({ ...prev, [provider]: '' }));
    setValidated((prev) => ({ ...prev, [provider]: false }));
    setConfigMsg(null);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
  };

  const handleRun = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || running) return;
    if (!activeKey.trim()) {
      setShowConfig(true);
      setConfigMsg({ ok: false, text: 'Enter your BYOK API key above first.' });
      return;
    }

    setPrompt('');
    setRunning(true);
    setInspectorOpen(true);
    setInspectorTab('logs');

    const userEntry: PlaygroundEntry = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: cleanPrompt,
      timestamp: new Date().toISOString(),
    };
    const assistantId = `a_${Date.now()}`;
    const assistantEntry: PlaygroundEntry = {
      id: assistantId,
      role: 'assistant',
      content: '',
      tools: [],
      timestamp: new Date().toISOString(),
    };

    const historyMessages = [
      ...entries
        .filter((e) => (e.role === 'user' || e.role === 'assistant') && e.content)
        .slice(-10)
        .map((e) => ({ role: e.role as 'user' | 'assistant', content: e.content || '' })),
      { role: 'user' as const, content: cleanPrompt },
    ];

    setEntries((prev) => [...prev, userEntry, assistantEntry]);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const fbToken = await getFreshIdToken();
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(fbToken ? { Authorization: `Bearer ${fbToken}` } : {}),
        },
        body: JSON.stringify({
          provider,
          apiKey: activeKey.trim(),
          model: activeModel || undefined,
          baseUrl: baseUrl.trim() || undefined,
          accountId: accountId.trim() || undefined,
          customAuthHeader: customAuthHeader.trim() || undefined,
          toolGroups: enabledGroups,
          messages: historyMessages,
        }),
        signal: ac.signal,
      });

      if (!resp.ok || !resp.body) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          let evt: { type: string; at: string; data: Record<string, unknown> };
          try {
            evt = JSON.parse(line);
          } catch {
            continue;
          }

          if (evt.type === 'session_start') {
            setEntries((prev) => [
              ...prev,
              {
                id: `lc_start_${Date.now()}`,
                role: 'lifecycle',
                timestamp: evt.at,
                lifecycle: {
                  kind: 'session_start',
                  sessionId: String(evt.data['sessionId'] || ''),
                  provider: String(evt.data['provider'] || ''),
                  model: String(evt.data['model'] || ''),
                  toolCount: Number(evt.data['toolCount'] || 0),
                  totalRegistered: Number(evt.data['totalRegistered'] || 0),
                  raw: evt.data,
                },
              },
            ]);
          } else if (evt.type === 'assistant_delta') {
            const delta = String(evt.data['text'] || '');
            setEntries((prev) =>
              prev.map((item) =>
                item.id === assistantId
                  ? { ...item, content: `${item.content || ''}${item.content ? '\n\n' : ''}${delta}` }
                  : item,
              ),
            );
          } else if (evt.type === 'tool_start') {
            const inv: LiveToolInvocation = {
              id: String(evt.data['id'] || Date.now()),
              tool: String(evt.data['tool'] || 'tool'),
              args: (evt.data['args'] as Record<string, unknown>) || {},
              status: 'running',
            };
            setEntries((prev) =>
              prev.map((item) =>
                item.id === assistantId
                  ? { ...item, tools: [...(item.tools || []), inv] }
                  : item,
              ),
            );
          } else if (evt.type === 'tool_log') {
            setLogs((prev) => [
              ...prev.slice(-149),
              { at: evt.at, line: String(evt.data['line'] || '') },
            ]);
          } else if (evt.type === 'tool_result') {
            const callId = String(evt.data['id'] || '');
            setEntries((prev) =>
              prev.map((item) => {
                if (item.id !== assistantId) return item;
                return {
                  ...item,
                  tools: (item.tools || []).map((tc) =>
                    tc.id === callId
                      ? {
                          ...tc,
                          status: evt.data['ok'] ? 'ok' : 'error',
                          durationMs:
                            typeof evt.data['durationMs'] === 'number'
                              ? evt.data['durationMs']
                              : undefined,
                          result: evt.data['result'],
                        }
                      : tc,
                  ),
                };
              }),
            );
          } else if (evt.type === 'artifact') {
            const artId = `art_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const art: ArtifactItem = {
              id: artId,
              label: String(evt.data['label'] || 'Artifact'),
              kind: evt.data['kind'] === 'html' ? 'html' : 'preview',
              url: typeof evt.data['url'] === 'string' ? evt.data['url'] : undefined,
              content: typeof evt.data['content'] === 'string' ? evt.data['content'] : undefined,
            };
            setArtifacts((prev) => [...prev, art]);
            setActiveArtifactId(artId);
            setInspectorTab('preview');
          } else if (evt.type === 'lifecycle_event') {
            const kind =
              evt.data['event'] === 'introduce_ai_agent'
                ? 'introduce_ai_agent'
                : 'complete_task';
            setEntries((prev) => [
              ...prev,
              {
                id: `lc_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                role: 'lifecycle',
                timestamp: evt.at,
                lifecycle: {
                  kind,
                  title: typeof evt.data['title'] === 'string' ? evt.data['title'] : undefined,
                  summary: typeof evt.data['summary'] === 'string' ? evt.data['summary'] : undefined,
                  provider: typeof evt.data['provider'] === 'string' ? evt.data['provider'] : undefined,
                  model: typeof evt.data['model'] === 'string' ? evt.data['model'] : undefined,
                  durationMs:
                    typeof evt.data['durationMs'] === 'number' ? evt.data['durationMs'] : undefined,
                  toolsUsed: Array.isArray(evt.data['toolsUsed'])
                    ? (evt.data['toolsUsed'] as string[])
                    : undefined,
                  artifacts: Array.isArray(evt.data['artifacts'])
                    ? (evt.data['artifacts'] as string[])
                    : undefined,
                  previewUrl:
                    typeof evt.data['previewUrl'] === 'string' ? evt.data['previewUrl'] : undefined,
                  raw: evt.data,
                },
              },
            ]);
          } else if (evt.type === 'done') {
            setEntries((prev) => [
              ...prev,
              {
                id: `lc_end_${Date.now()}`,
                role: 'lifecycle',
                timestamp: evt.at,
                lifecycle: {
                  kind: 'session_end',
                  sessionId: String(evt.data['sessionId'] || ''),
                  provider: String(evt.data['provider'] || ''),
                  model: String(evt.data['model'] || ''),
                  durationMs:
                    typeof evt.data['durationMs'] === 'number' ? evt.data['durationMs'] : undefined,
                  toolsUsed: Array.isArray(evt.data['toolsUsed'])
                    ? (evt.data['toolsUsed'] as string[])
                    : undefined,
                  artifacts:
                    typeof evt.data['artifactCount'] === 'number' && evt.data['artifactCount'] > 0
                      ? [`${evt.data['artifactCount']} artifact(s)`]
                      : undefined,
                  raw: evt.data,
                },
              },
            ]);
          } else if (evt.type === 'error') {
            setEntries((prev) => [
              ...prev,
              {
                id: `err_${Date.now()}`,
                role: 'error',
                content: String(evt.data['error'] || 'Unknown error'),
                timestamp: evt.at,
              },
            ]);
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setEntries((prev) => [
          ...prev,
          {
            id: `err_${Date.now()}`,
            role: 'error',
            content: err instanceof Error ? err.message : 'Playground stream failed.',
            timestamp: new Date().toISOString(),
          },
        ]);
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden bg-white dark:bg-black">
      {/* Top Bar */}
      <header className="px-3 sm:px-6 py-2 sm:py-3 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Sparkles size={14} className="text-black dark:text-white shrink-0" />
            <h1 className="text-[13.5px] sm:text-[15px] font-semibold tracking-tight text-black dark:text-white truncate">
              {t('playground.title')}
            </h1>
            {maskedKeys[provider] && (
              <span className="hidden sm:inline font-mono text-[11px] text-neutral-500 border border-neutral-200 dark:border-neutral-800 rounded px-1.5 py-0.5">
                {maskedKeys[provider]}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-[11px] sm:text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <KeyRound size={12} />
            <span className="hidden sm:inline">{providerMeta.name}</span>
            {showConfig ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-[11px] sm:text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Toggle inspector"
          >
            {inspectorOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            <span className="hidden md:inline">{t('playground.liveLogs')}</span>
          </button>
        </div>
      </header>

      {/* Collapsible BYOK Provider Bar */}
      {showConfig && (
        <section className="px-3 sm:px-6 py-2.5 sm:py-3.5 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa]/70 dark:bg-[#080809] space-y-2 sm:space-y-2.5 shrink-0">
          {/* Provider Strip */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {PROVIDERS.map((p) => {
              const active = provider === p.id;
              const ok = validated[p.id];
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setProvider(p.id);
                    setConfigMsg(null);
                  }}
                  className={`h-7 sm:h-8 px-2.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer whitespace-nowrap border ${
                    active
                      ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                      : 'bg-white dark:bg-[#0d0d0f] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600'
                  }`}
                >
                  <span>{p.name}</span>
                  {ok && <CheckCircle2 size={11} className={active ? 'text-emerald-400 dark:text-emerald-600' : 'text-emerald-500'} />}
                </button>
              );
            })}
          </div>

          {/* Key + Model Row */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
            <div className="md:col-span-5 relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={activeKey}
                onChange={(e) => {
                  const val = e.target.value;
                  setApiKeys((prev) => ({ ...prev, [provider]: val }));
                  setValidated((prev) => ({ ...prev, [provider]: false }));
                }}
                placeholder={`${providerMeta.name} ${providerMeta.placeholder}`}
                autoComplete="off"
                className="w-full h-8 sm:h-9 pl-2.5 pr-8 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11.5px] sm:text-xs font-mono text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-neutral-500"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-2 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                aria-label="Toggle API key visibility"
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>

            <div className="md:col-span-7 flex items-center gap-1.5 sm:gap-2">
              <div className="flex-1 min-w-0">
                <input
                  list={`models-${provider}`}
                  value={activeModel}
                  onChange={(e) =>
                    setSelectedModels((prev) => ({ ...prev, [provider]: e.target.value }))
                  }
                  placeholder={t('playground.model')}
                  className="w-full h-8 sm:h-9 px-2.5 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11.5px] sm:text-xs font-mono text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
                <datalist id={`models-${provider}`}>
                  {activeModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>

              <button
                type="button"
                onClick={() => void handleValidate()}
                disabled={validating || !activeKey.trim()}
                className="h-8 sm:h-9 px-3 rounded-lg bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-[11.5px] sm:text-xs font-medium inline-flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {validating ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    {t('playground.validating')}
                  </>
                ) : isVerified ? (
                  <>
                    <CheckCircle2 size={12} />
                    {t('playground.validated')}
                  </>
                ) : (
                  t('playground.validate')
                )}
              </button>
              {activeKey && (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-500 hover:text-red-500 flex items-center justify-center cursor-pointer shrink-0"
                  title={t('playground.clearKey')}
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Cloudflare / Custom endpoint fields */}
          {(providerMeta.needsAccountId || providerMeta.needsBaseUrl) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {providerMeta.needsAccountId && (
                <input
                  type="text"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="Cloudflare Account ID (e.g. a1b2c3d4...)"
                  className="h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
              )}
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={
                  providerMeta.needsAccountId
                    ? 'Optional custom Workers AI HTTPS base URL'
                    : 'https://api.example.com/v1'
                }
                className="h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
              />
              {providerMeta.needsBaseUrl && (
                <input
                  type="text"
                  value={customAuthHeader}
                  onChange={(e) => setCustomAuthHeader(e.target.value)}
                  placeholder={t('playground.customHeader')}
                  className="h-9 px-3 rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
              )}
            </div>
          )}

          {/* Tool Parity Toggles + Validation Note */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 max-w-full">
              <span className="text-[10.5px] font-medium text-neutral-500 mr-0.5 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                <Wrench size={10} />
                {t('playground.toolsParity')} ({totalTools || '300+'}):
              </span>
              {TOOL_GROUPS.map((g) => {
                const on = enabledGroups.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => toggleGroup(g.id)}
                    className={`h-6 px-2 rounded-md text-[10.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      on
                        ? 'border-neutral-400 dark:border-neutral-600 bg-neutral-100 dark:bg-neutral-900 text-black dark:text-white'
                        : 'border-neutral-200 dark:border-neutral-800 text-neutral-400'
                    }`}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
            {configMsg && (
              <span
                className={`text-[11px] font-medium ${
                  configMsg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                }`}
              >
                {configMsg.text}
              </span>
            )}
          </div>
        </section>
      )}

      {/* Main Split Stage: Agent Feed + Optional Live Inspector */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
        {/* Conversation & Tool Stream */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div
            ref={feedContainerRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 sm:px-6 py-3 sm:py-5 pb-4 md:pb-6 space-y-3 sm:space-y-4"
          >
            {entries.length === 0 ? (
              <div className="h-full min-h-0 flex flex-col items-center justify-center text-center max-w-xl mx-auto px-2 sm:px-4 py-3 sm:py-8 space-y-2 sm:space-y-3">
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0d0d0f] flex items-center justify-center shrink-0">
                  <Layers size={18} className="text-black dark:text-white" />
                </div>
                <h2 className="text-[15px] sm:text-lg font-semibold tracking-tight text-black dark:text-white">
                  {t('playground.emptyTitle')}
                </h2>
                <p className="text-[11.5px] sm:text-[13px] text-neutral-500 leading-relaxed max-w-md">
                  {t('playground.emptyBody')}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 pt-1">
                  {[
                    'Introduce yourself and check VM status',
                    'List my Cortex Studio workspaces and files',
                    'Run platform diagnostics and report completion',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setPrompt(sample)}
                      className="text-[11.5px] px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0c0c0e] text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-4">
                {entries.map((entry) => {
                  if (entry.role === 'lifecycle' && entry.lifecycle) {
                    return <AgentLifecycleCard key={entry.id} event={entry.lifecycle} />;
                  }
                  if (entry.role === 'error') {
                    return (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-red-300 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5"
                      >
                        <XCircle size={15} className="shrink-0 mt-0.5" />
                        <span className="break-words">{entry.content}</span>
                      </div>
                    );
                  }
                  if (entry.role === 'user') {
                    return (
                      <div key={entry.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-black dark:bg-white text-white dark:text-black px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          {entry.content}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={entry.id} className="space-y-2.5">
                      {entry.tools && entry.tools.length > 0 && (
                        <div className="space-y-1.5">
                          {entry.tools.map((tc) => (
                            <div
                              key={tc.id}
                              className={`rounded-lg border px-3 py-2 text-xs ${
                                tc.status === 'running'
                                  ? 'cortex-tool-shimmer-border border-sky-500/40 bg-sky-500/[0.05] text-sky-900 dark:text-sky-200'
                                  : tc.status === 'ok'
                                    ? 'border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0c0c0e]'
                                    : 'border-red-300/70 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  {tc.status === 'running' ? (
                                    <Loader2 size={12} className="animate-spin shrink-0 text-sky-500" />
                                  ) : tc.status === 'ok' ? (
                                    <CheckCircle2 size={12} className="shrink-0 text-emerald-500" />
                                  ) : (
                                    <XCircle size={12} className="shrink-0 text-red-500" />
                                  )}
                                  <span className="font-mono text-[11.5px] font-medium truncate text-black dark:text-white">
                                    {tc.tool}
                                  </span>
                                </div>
                                <span className="font-mono text-[10.5px] text-neutral-500 tabular-nums shrink-0">
                                  {tc.status === 'running'
                                    ? 'executing...'
                                    : tc.durationMs !== undefined
                                      ? `${tc.durationMs}ms`
                                      : tc.status}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {entry.content ? (
                        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0c] px-4 py-3 text-[13px] leading-relaxed text-neutral-900 dark:text-neutral-100 whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden">
                          {entry.content}
                        </div>
                      ) : running && entry.tools?.length === 0 ? (
                        <div className="space-y-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0c]">
                          <div className="h-3 w-3/4 rounded cortex-shimmer" />
                          <div className="h-3 w-1/2 rounded cortex-shimmer" />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Prompt Composer */}
          <div className="px-3 sm:px-6 py-2.5 md:py-3 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black shrink-0">
            <div className="max-w-3xl mx-auto flex items-center gap-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0c0c0e] p-1.5 sm:p-2 focus-within:border-black dark:focus-within:border-neutral-500 transition-colors">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleRun();
                  }
                }}
                rows={1}
                placeholder={t('playground.promptPlaceholder')}
                className="flex-1 min-h-[34px] bg-transparent px-2 py-1.5 text-[12.5px] sm:text-[13px] leading-snug text-black dark:text-white placeholder:text-neutral-400 resize-none focus:outline-none max-h-28 overflow-y-auto"
              />
              {running ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-red-600 text-white text-[11.5px] sm:text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Square size={12} />
                  <span>{t('playground.stop')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleRun()}
                  disabled={!prompt.trim()}
                  className="h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-lg bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-[11.5px] sm:text-xs font-medium inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <ArrowUp size={13} />
                  <span>{t('playground.send')}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Side Inspector Drawer (Streaming Logs, Artifacts, Instant Preview) */}
        {inspectorOpen && (
          <aside className="hidden lg:flex w-[380px] xl:w-[440px] min-h-0 overflow-hidden border-l border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#080809] flex-col shrink-0">
            <div className="h-10 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-1">
              {(
                [
                  { id: 'logs', label: t('playground.liveLogs'), icon: ScrollText },
                  { id: 'artifacts', label: `${t('playground.artifacts')} (${artifacts.length})`, icon: FileCode2 },
                  { id: 'preview', label: t('playground.preview'), icon: Globe },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = inspectorTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInspectorTab(tab.id)}
                    className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-neutral-200/80 dark:bg-neutral-800 text-black dark:text-white'
                        : 'text-neutral-500 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <Icon size={12} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3">
              {inspectorTab === 'logs' && (
                <div className="space-y-1.5 font-mono text-[11px]">
                  {logs.length === 0 ? (
                    <p className="text-neutral-500 font-sans text-xs">
                      Streaming tool execution logs appear here in real time.
                    </p>
                  ) : (
                    logs.map((l, i) => (
                      <div key={i} className="text-neutral-700 dark:text-neutral-300 leading-relaxed break-words">
                        <span className="text-neutral-400 mr-2 tabular-nums">
                          {new Date(l.at).toLocaleTimeString()}
                        </span>
                        {l.line}
                      </div>
                    ))
                  )}
                </div>
              )}

              {inspectorTab === 'artifacts' && (
                <div className="space-y-2">
                  {artifacts.length === 0 ? (
                    <p className="text-neutral-500 text-xs">
                      Generated HTML files and live preview URLs will appear here automatically.
                    </p>
                  ) : (
                    artifacts.map((art) => (
                      <button
                        key={art.id}
                        type="button"
                        onClick={() => {
                          setActiveArtifactId(art.id);
                          setInspectorTab('preview');
                        }}
                        className={`w-full text-left p-3 rounded-lg border text-xs cursor-pointer transition-colors ${
                          activeArtifact?.id === art.id
                            ? 'border-black dark:border-white bg-white dark:bg-black'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                        }`}
                      >
                        <div className="font-medium text-black dark:text-white truncate">{art.label}</div>
                        <div className="font-mono text-[10.5px] text-neutral-500 mt-0.5 truncate">
                          {art.kind === 'preview' ? art.url : 'Inline HTML artifact'}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}

              {inspectorTab === 'preview' && (
                <div className="h-full min-h-[300px] flex flex-col">
                  {!activeArtifact ? (
                    <p className="text-neutral-500 text-xs">
                      No live preview artifact yet. Run a task that creates a page or preview server.
                    </p>
                  ) : activeArtifact.kind === 'html' && activeArtifact.content ? (
                    <iframe
                      title={activeArtifact.label}
                      sandbox="allow-scripts allow-forms"
                      srcDoc={activeArtifact.content}
                      className="flex-1 w-full rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white"
                    />
                  ) : activeArtifact.url ? (
                    <iframe
                      title={activeArtifact.label}
                      sandbox="allow-scripts allow-forms allow-same-origin"
                      src={activeArtifact.url}
                      className="flex-1 w-full rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white"
                    />
                  ) : null}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
