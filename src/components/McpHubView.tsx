import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { McpIcon } from './McpIcon';
import type {
  AppView,
  BearerTokenMeta,
  CustomMcpServer,
  DisposableProject,
  EnvReadinessVar,
  GithubConnectionStatus,
  McpServerItem,
  SavedAppItem,
  VercelConnectionStatus,
} from '../types/cortex';
import { callMcpTool } from '../lib/mcpClient';
import { useFirebaseAuth } from '../context/FirebaseContext';
import {
  deleteConnectionRecord,
  deleteDisposableProjectDoc,
  deleteTokenMetaRecord,
  deleteUserCustomMcp,
  deleteUserSecret,
  saveDisposableProjectDoc,
  saveUserCustomMcp,
  saveUserSecret,
  syncConnectionRecord,
  syncTokenMetaRecord,
} from '../lib/firestoreSync';

interface McpHubViewProps {
  mcps: McpServerItem[];
  customMcps: CustomMcpServer[];
  disposableProjects: DisposableProject[];
  github: GithubConnectionStatus | null;
  vercel: VercelConnectionStatus | null;
  envVars: EnvReadinessVar[];
  tokens: BearerTokenMeta[];
  savedApps: SavedAppItem[];
  onNavigate: (view: AppView) => void;
  onOpenInSandbox?: (project: DisposableProject) => void;
  onRefresh: () => void;
  onSignOut: () => void;
  userName: string;
  userEmail: string;
  totalTools: number;
}

const INPUT_CLASS =
  'h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-black dark:focus:border-neutral-500 transition-colors';

export function McpHubView({
  mcps,
  customMcps,
  disposableProjects,
  github,
  vercel,
  envVars,
  tokens,
  savedApps,
  onNavigate,
  onOpenInSandbox,
  onRefresh,
  onSignOut,
  userName,
  userEmail,
  totalTools,
}: McpHubViewProps) {
  const { user, getFreshIdToken } = useFirebaseAuth();
  const [selectedMcp, setSelectedMcp] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState<'CLAUDE' | 'GEMINI' | 'GPT'>('CLAUDE');
  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenClient, setTokenClient] = useState<'Claude' | 'Gemini' | 'ChatGPT'>('Claude');
  const [lastIssuedToken, setLastIssuedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [showVercelForm, setShowVercelForm] = useState(false);
  const [vercelTokenInput, setVercelTokenInput] = useState('');
  const [savingVercel, setSavingVercel] = useState(false);
  const [customMcpName, setCustomMcpName] = useState('');
  const [customMcpUrl, setCustomMcpUrl] = useState('');
  const [customMcpAuth, setCustomMcpAuth] = useState<'none' | 'bearer' | 'oauth' | 'pkce'>('bearer');
  const [customMcpToken, setCustomMcpToken] = useState('');
  const [customMcpMsg, setCustomMcpMsg] = useState<string | null>(null);
  const [newProjName, setNewProjName] = useState('');
  const [newProjTtl, setNewProjTtl] = useState(60);
  const [newProjMsg, setNewProjMsg] = useState<string | null>(null);
  const [projSearch, setProjSearch] = useState('');
  const [projFilter, setProjFilter] = useState<'all' | 'html' | 'multi' | 'expiring'>('all');
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const endpointUrl = `${window.location.origin}/api/mcp`;

  const handleAddCustomMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMcpName.trim() || !customMcpUrl.trim()) return;
    setCustomMcpMsg(null);
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    const resp = await fetch('/api/custom-mcps', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: customMcpName.trim(),
        url: customMcpUrl.trim(),
        authMode: customMcpAuth,
        bearerToken: customMcpAuth === 'bearer' ? customMcpToken.trim() : undefined,
      }),
    });
    const data = (await resp.json()) as { ok?: boolean; error?: string; custom_mcp?: CustomMcpServer };
    if (!resp.ok || !data.custom_mcp) {
      setCustomMcpMsg(data.error || 'Could not add custom MCP server.');
      return;
    }
    if (user) {
      void saveUserCustomMcp(user.uid, data.custom_mcp);
    }
    setCustomMcpName('');
    setCustomMcpUrl('');
    setCustomMcpToken('');
    setCustomMcpMsg(`Added "${data.custom_mcp.name}" (${data.custom_mcp.authMode}).`);
    onRefresh();
  };

  const handleRemoveCustomMcp = async (id: string) => {
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = {};
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    await fetch(`/api/custom-mcps/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
    if (user) void deleteUserCustomMcp(user.uid, id);
    onRefresh();
  };

  const handleCreateDisposableProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setNewProjMsg(null);
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    const resp = await fetch('/api/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: newProjName.trim(),
        ttlMinutes: Math.max(5, Math.min(43200, newProjTtl)),
        description: 'Created in Cortex MCP Hub',
      }),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      error?: string;
      persistence?: 'firestore' | 'firestore+stateless_link' | 'stateless_link' | 'in_memory_only';
      project?: DisposableProject;
    };
    if (!resp.ok || !data.project) {
      setNewProjMsg(data.error || 'Could not create project.');
      return;
    }
    let persistedToFirestore =
      data.persistence === 'firestore' || data.persistence === 'firestore+stateless_link';
    if (user && !persistedToFirestore) {
      try {
        await saveDisposableProjectDoc(user.uid, data.project);
        persistedToFirestore = true;
      } catch (err) {
        console.error('Fallback Firestore save failed:', err);
      }
    }
    const liveUrl = data.project.url || `${window.location.origin}/p/${data.project.id}`;
    setNewProjName('');
    setNewProjMsg(
      persistedToFirestore
        ? `Created & saved to Firestore: ${liveUrl}`
        : `Created (memory cache only): ${liveUrl}`,
    );
    onRefresh();
  };

  const handleDeleteProject = async (id: string) => {
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = {};
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    await fetch(`/api/projects/${encodeURIComponent(id)}/revoke`, { method: 'POST', headers });
    if (user) {
      try {
        await deleteDisposableProjectDoc(id);
      } catch {
        // Already deleted or server-side delete completed
      }
    }
    setConfirmRevokeId(null);
    setNewProjMsg(`Revoked & deleted project "${id}".`);
    onRefresh();
  };

  const filteredDisposableProjects = disposableProjects.filter((p) => {
    const minsLeft = Math.max(0, (Date.parse(p.expiresAt) - Date.now()) / 60000);
    if (projFilter === 'html' && !p.html?.trim()) return false;
    if (projFilter === 'multi' && p.files.length < 2) return false;
    if (projFilter === 'expiring' && minsLeft > 60) return false;
    const q = projSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.files.some((f) => f.path.toLowerCase().includes(q))
    );
  });

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const configJson = JSON.stringify(
    {
      mcpServers: {
        'cortex-backend': {
          type: 'http',
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${lastIssuedToken || 'YOUR_CTX_MCP_TOKEN'}`,
          },
        },
      },
    },
    null,
    2,
  );

  const handleCreateToken = async () => {
    const resp = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: tokenLabel || `${tokenClient} Desktop`,
        client: tokenClient,
      }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        plaintext?: string;
        token?: string;
        meta?: BearerTokenMeta;
      };
      setLastIssuedToken(data.plaintext || data.token || null);
      if (user && data.meta) {
        void syncTokenMetaRecord(user.uid, data.meta);
      }
      setTokenLabel('');
      onRefresh();
    }
  };

  const handleRevokeToken = async (id: string) => {
    await fetch(`/api/tokens/${id}`, { method: 'DELETE' });
    if (user) {
      void deleteTokenMetaRecord(user.uid, id);
    }
    onRefresh();
  };

  const handleVerifyBoth = async () => {
    setVerifyMessage('Verifying GitHub PKCE and Vercel Client ID...');
    const res = await callMcpTool<{
      github?: { verified: boolean };
      vercel?: { verified: boolean };
    }>('cortex.verify_connections', {
      verify_github_pkce: true,
      verify_vercel_client_id: true,
    });
    const ghOk = res.data?.github?.verified;
    const vcOk = res.data?.vercel?.verified;
    setVerifyMessage(
      `GitHub PKCE: ${ghOk ? 'Verified' : 'Needs PKCE Consent'} · Vercel: ${vcOk ? 'Connected' : 'Set VERCEL_TOKEN'}`,
    );
    onRefresh();
  };

  const handleSaveVercelToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = vercelTokenInput.trim();
    if (!clean) return;
    setSavingVercel(true);
    setVerifyMessage(null);
    try {
      const fbToken = await getFreshIdToken();
      if (!fbToken) {
        setVerifyMessage('Sign in with Google first to save your Vercel token.');
        return;
      }
      const resp = await fetch('/api/connections/vercel/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fbToken}`,
        },
        body: JSON.stringify({ token: clean }),
      });
      const rawText = await resp.text();
      let data: {
        ok?: boolean;
        error?: string;
        account?: { username?: string | null; email?: string | null };
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: `Server returned HTTP ${resp.status}.` };
      }
      if (!resp.ok || !data.ok) {
        setVerifyMessage(data.error || `Could not verify Vercel token (HTTP ${resp.status}).`);
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, 'vercel', clean);
        void syncConnectionRecord(user.uid, 'vercel', {
          authMethod: 'token',
          verified: true,
          accountLabel: data.account?.username || data.account?.email || 'vercel-user',
        });
      }
      setVercelTokenInput('');
      setShowVercelForm(false);
      const acct = data.account?.username ? `@${data.account.username}` : data.account?.email || 'your account';
      setVerifyMessage(`Vercel token verified and permanently linked to ${acct}.`);
      onRefresh();
    } catch (err) {
      setVerifyMessage(
        err instanceof Error
          ? `Could not verify Vercel token: ${err.message}`
          : 'Network error while verifying Vercel token.',
      );
    } finally {
      setSavingVercel(false);
    }
  };

  const handleDisconnect = async (provider: string) => {
    const fbToken = await getFreshIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    await fetch('/api/connections/disconnect', {
      method: 'POST',
      headers,
      body: JSON.stringify({ provider }),
    });
    if (user) {
      void deleteConnectionRecord(user.uid, provider);
      if (provider === 'vercel') void deleteUserSecret(user.uid, 'vercel');
    }
    onRefresh();
  };

  const selectedMcpObj = mcps.find((m) => m.id === selectedMcp) || null;
  const ghExpired = Boolean(github?.token_expired);
  const ghActive = Boolean(github?.verified && !ghExpired);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <p className="text-[11px] font-mono text-neutral-500 mb-1">
              Cortex · Model Context Protocol Panel
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-white">
              MCP Hub & App Creation
            </h1>
            <p className="text-xs text-neutral-500 mt-1 tabular-nums">
              {mcps.length}/16 MCP servers · {totalTools} active tools ready for Gemini, ChatGPT, Claude, or any PKCE AI client.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:border-black dark:hover:border-neutral-500 cursor-pointer whitespace-nowrap transition-colors"
            >
              <MessageSquare size={14} />
              Open Agent Chat
            </button>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800">
              <div className="text-right hidden sm:block">
                <div className="text-[11px] font-medium text-black dark:text-white leading-tight">
                  {userName}
                </div>
                <div className="text-[10px] text-neutral-500 leading-tight">{userEmail}</div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="text-neutral-500 hover:text-black dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                title="Sign out"
              >
                <LogOut size={13} />
              </button>
            </div>
          </div>
        </div>

        {/* 16 Connected MCP Hub Apps Grid */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-sm font-semibold text-black dark:text-white">
              Connected MCP Hub Apps (16/16)
            </h2>
            <span className="text-[11px] text-neutral-500">
              Click any app to inspect namespace & status
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {mcps.map((mcp) => {
              const active = selectedMcp === mcp.id;
              return (
                <button
                  key={mcp.id}
                  type="button"
                  onClick={() => setSelectedMcp(active ? null : mcp.id)}
                  className={`flex items-center gap-2.5 p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-neutral-100 dark:bg-neutral-900 border-black dark:border-white'
                      : 'bg-[#fafafa] dark:bg-black border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                  }`}
                >
                  <McpIcon id={mcp.id} size={17} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-black dark:text-white truncate">
                      {mcp.shortName}
                    </div>
                    <div className="text-[10.5px] text-neutral-500 truncate tabular-nums">
                      {mcp.isPrimary ? 'Primary · ' : ''}
                      {mcp.sampleTools.length} tool{mcp.sampleTools.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedMcpObj && (
            <div className="mt-4 pt-4 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-black dark:text-white">
                  {selectedMcpObj.name}{' '}
                  <span className="font-mono text-neutral-500 font-normal">
                    ({selectedMcpObj.namespace})
                  </span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                  {selectedMcpObj.description}
                </p>
                <div className="text-[11px] font-mono text-neutral-500 mt-1.5">
                  Auth: {selectedMcpObj.authMode} · Status: {selectedMcpObj.status}
                  {selectedMcpObj.envVarKey ? ` · Env: ${selectedMcpObj.envVarKey}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('explore')}
                className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer shrink-0"
              >
                Test in Tool Runtime
              </button>
            </div>
          )}
        </section>

        {/* Backend MCP Server & Auth Tokens */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <KeyRound size={16} className="text-black dark:text-white mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-black dark:text-white">
                Backend MCP Server & Account Auth Tokens
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Standard OAuth 2.1 (PKCE S256 + refresh_token) for Gemini, ChatGPT, and Claude connectors — or use personal Bearer tokens for CLI clients.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 max-w-md">
            <code className="flex-1 h-9 px-3 rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-neutral-200 flex items-center truncate">
              {endpointUrl}
            </code>
            <button
              type="button"
              onClick={() => copyText(endpointUrl, 'endpoint')}
              className="h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-black dark:text-white text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === 'endpoint' ? <Check size={13} /> : <Copy size={13} />}
              Copy
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={tokenLabel}
              onChange={(e) => setTokenLabel(e.target.value)}
              placeholder="Token label (e.g. Claude Desktop)"
              className={`flex-1 ${INPUT_CLASS}`}
            />
            <select
              value={tokenClient}
              onChange={(e) => setTokenClient(e.target.value as 'Claude' | 'Gemini' | 'ChatGPT')}
              className={INPUT_CLASS}
            >
              <option value="Claude">Claude</option>
              <option value="Gemini">Gemini</option>
              <option value="ChatGPT">ChatGPT</option>
            </select>
            <button
              type="button"
              onClick={handleCreateToken}
              className="h-9 px-4 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Plus size={14} />
              Create Token
            </button>
          </div>

          {lastIssuedToken && (
            <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-black dark:text-white">
                  Token issued (copy now — stored hashed on server):
                </div>
                <code className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 break-all">
                  {lastIssuedToken}
                </code>
              </div>
              <button
                type="button"
                onClick={() => copyText(lastIssuedToken, 'newtok')}
                className="px-2.5 py-1 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium cursor-pointer shrink-0"
              >
                {copiedKey === 'newtok' ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          {tokens.length > 0 && (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-md">
              {tokens.map((t) => (
                <div key={t.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-black dark:text-white">{t.label}</span>
                    <span className="text-neutral-500 ml-2 font-mono">{t.prefix} · {t.client}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeToken(t.id)}
                    className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer"
                    title="Revoke token"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Client Config Snippet Tabs */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1">
                {(['CLAUDE', 'GEMINI', 'GPT'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setConfigTab(tab)}
                    className={`px-3 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      configTab === tab
                        ? 'bg-black dark:bg-white text-white dark:text-black'
                        : 'text-neutral-500 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => copyText(configJson, 'cfg')}
                className="text-[11px] text-neutral-500 hover:text-black dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'cfg' ? <Check size={12} /> : <Copy size={12} />}
                Copy JSON
              </button>
            </div>
            <pre className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4 text-[11px] font-mono text-neutral-800 dark:text-neutral-300 overflow-x-auto leading-relaxed">
              {configJson}
            </pre>
          </div>
        </section>

        {/* Deployment Accounts (GitHub PKCE & Vercel Client ID) */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck size={16} className="text-black dark:text-white mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-black dark:text-white">
                  Deployment Accounts (GitHub PKCE & Vercel Token)
                </h2>
                <p className="text-xs text-neutral-500">
                  Live-validated GitHub OAuth 2.1 + PKCE session (with auto-refresh) and Vercel personal access token.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleVerifyBoth}
                className="px-3 py-1.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-xs font-medium text-black dark:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={12} />
                Verify Both
              </button>
              <button
                type="button"
                onClick={() => onNavigate('oauth')}
                className="px-3 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound size={12} />
                OAuth 2.0 Page
              </button>
            </div>
          </div>

          {verifyMessage && (
            <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white">
              {verifyMessage}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* GitHub Card */}
            <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4">
              <div className="flex items-center gap-2.5 mb-2">
                <McpIcon id="github" size={16} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-2">
                    GitHub
                    <span className="text-[10px] font-mono text-neutral-500">PKCE S256</span>
                  </div>
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                    {ghExpired
                      ? 'Token expired (401) · reconnect to refresh'
                      : ghActive
                        ? `Verified · ${github?.account || 'pkce-session'}${github?.refresh_available ? ' · auto-refresh' : ''}`
                        : 'PKCE consent required'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => onNavigate('oauth')}
                  className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-xs font-medium text-white dark:text-black hover:bg-neutral-800 dark:hover:bg-neutral-200 cursor-pointer"
                >
                  {ghActive || ghExpired ? 'Reconnect' : 'Connect PKCE'}
                </button>
                {(ghActive || ghExpired) && (
                  <button
                    type="button"
                    onClick={() => handleDisconnect('github')}
                    className="px-3 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </div>

            {/* Vercel Card */}
            <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4">
              <div className="flex items-center gap-2.5 mb-2">
                <McpIcon id="vercel" size={15} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-2">
                    Vercel
                    <span className="text-[10px] font-mono text-neutral-500">
                      {vercel?.auth_mode === 'user_token' ? 'Personal Token' : 'VERCEL_TOKEN'}
                    </span>
                  </div>
                  <div className="text-[11px] truncate text-neutral-600 dark:text-neutral-400">
                    {vercel?.verified
                      ? vercel.account?.username
                        ? `@${vercel.account.username}${vercel.account.email ? ` · ${vercel.account.email}` : ''}`
                        : `Connected · ${vercel.masked_client_id}`
                      : 'Enter your Vercel token to connect'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => setShowVercelForm((v) => !v)}
                  className="px-3 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-xs font-medium text-white dark:text-black cursor-pointer"
                >
                  {vercel?.verified ? 'Switch Token' : 'Set Token'}
                </button>
                {vercel?.auth_mode === 'user_token' ? (
                  <button
                    type="button"
                    onClick={() => handleDisconnect('vercel')}
                    className="px-3 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleVerifyBoth}
                    className="px-3 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Check Token
                  </button>
                )}
              </div>
              {showVercelForm && (
                <form onSubmit={handleSaveVercelToken} className="mt-3 pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={vercelTokenInput}
                    onChange={(e) => setVercelTokenInput(e.target.value)}
                    placeholder="Paste your Vercel token..."
                    autoComplete="off"
                    className={`flex-1 font-mono ${INPUT_CLASS}`}
                  />
                  <button
                    type="submit"
                    disabled={savingVercel || !vercelTokenInput.trim()}
                    className="px-3 py-1.5 rounded-md bg-black dark:bg-white disabled:opacity-50 text-xs font-medium text-white dark:text-black cursor-pointer shrink-0"
                  >
                    {savingVercel ? 'Verifying...' : 'Save'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>

        {/* Environment Readiness */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-black dark:text-white">
              Environment Variable Readiness
            </h2>
            <span className="text-xs font-mono text-neutral-500 tabular-nums">
              {envVars.filter((v) => v.configured).length}/{envVars.length} configured
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {envVars.map((v) => (
              <div
                key={v.key}
                className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-black dark:text-neutral-200 truncate">
                    {v.key}
                  </div>
                  <div className="text-[10px] text-neutral-500 truncate">{v.category}</div>
                </div>
                <span
                  className={`text-[10px] font-mono shrink-0 ${
                    v.configured ? 'text-black dark:text-white font-medium' : 'text-neutral-500'
                  }`}
                >
                  {v.configured ? 'Set' : v.required ? 'Missing' : 'Optional'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Custom MCP Servers */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Server size={16} className="text-black dark:text-white mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-black dark:text-white">
                Custom MCP Servers ({customMcps.length})
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Connect any external MCP endpoint with None, Bearer Token, OAuth, or PKCE. AI clients can also add Bearer MCPs via <span className="font-mono text-black dark:text-white">cortex.add_custom_mcp</span>.
              </p>
            </div>
          </div>

          <form onSubmit={handleAddCustomMcp} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={customMcpName}
              onChange={(e) => setCustomMcpName(e.target.value)}
              placeholder="Server name"
              className={`sm:col-span-3 ${INPUT_CLASS}`}
            />
            <input
              type="url"
              value={customMcpUrl}
              onChange={(e) => setCustomMcpUrl(e.target.value)}
              placeholder="https://your-mcp.example.com/mcp"
              className={`sm:col-span-4 font-mono ${INPUT_CLASS}`}
            />
            <select
              value={customMcpAuth}
              onChange={(e) => setCustomMcpAuth(e.target.value as 'none' | 'bearer' | 'oauth' | 'pkce')}
              className={`sm:col-span-2 ${INPUT_CLASS}`}
            >
              <option value="bearer">Bearer</option>
              <option value="pkce">PKCE</option>
              <option value="oauth">OAuth</option>
              <option value="none">No Auth</option>
            </select>
            <button
              type="submit"
              className="sm:col-span-3 h-9 px-3 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus size={13} />
              Add Custom MCP
            </button>
            {customMcpAuth === 'bearer' && (
              <input
                type="password"
                value={customMcpToken}
                onChange={(e) => setCustomMcpToken(e.target.value)}
                placeholder="Bearer token (stored server-side, masked in UI)"
                className={`sm:col-span-12 font-mono ${INPUT_CLASS}`}
              />
            )}
          </form>

          {customMcpMsg && (
            <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white">
              {customMcpMsg}
            </div>
          )}

          {customMcps.length > 0 && (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-md">
              {customMcps.map((m) => (
                <div key={m.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-black dark:text-white flex items-center gap-2 truncate">
                      <span>{m.name}</span>
                      <span className="text-[10px] font-mono text-neutral-500">· {m.authMode}</span>
                      {m.source === 'mcp' && (
                        <span className="text-[10px] font-mono text-neutral-500">· via AI</span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 truncate">
                      {m.url}{m.bearerHint ? ` · ${m.bearerHint}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMcp(m.id)}
                    className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer shrink-0"
                    title="Remove custom MCP"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Timed Disposable Projects */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Clock size={16} className="text-black dark:text-white mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-black dark:text-white">
                Disposable Projects ({disposableProjects.length})
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Timed projects stored with a shareable <span className="font-mono text-black dark:text-white">/p/:id</span> link (5 minutes minimum, 1 month maximum). Created by AI via <span className="font-mono text-black dark:text-white">cortex.create_project</span>.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateDisposableProject} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="Project name (e.g. demo-landing)"
              className={`flex-1 ${INPUT_CLASS}`}
            />
            <select
              value={newProjTtl}
              onChange={(e) => setNewProjTtl(Number(e.target.value))}
              className={INPUT_CLASS}
            >
              <option value={5}>5 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
              <option value={1440}>1 day</option>
              <option value={10080}>7 days</option>
              <option value={43200}>1 month (30d max)</option>
            </select>
            <button
              type="submit"
              className="h-9 px-4 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus size={13} />
              Create Project
            </button>
          </form>

          {newProjMsg && (
            <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white truncate">
              {newProjMsg}
            </div>
          )}

          {disposableProjects.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                <div className="relative flex-1">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={projSearch}
                    onChange={(e) => setProjSearch(e.target.value)}
                    placeholder="Search projects by name, ID, description, or filename..."
                    className={`w-full pl-8 ${INPUT_CLASS}`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: 'all' as const, label: 'All' },
                    { id: 'html' as const, label: 'HTML' },
                    { id: 'multi' as const, label: 'Multi-file' },
                    { id: 'expiring' as const, label: '<1h left' },
                  ].map((flt) => (
                    <button
                      key={flt.id}
                      type="button"
                      onClick={() => setProjFilter(flt.id)}
                      className={`h-8 px-2.5 rounded-md text-[11px] font-medium cursor-pointer border transition-colors ${
                        projFilter === flt.id
                          ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                          : 'bg-white dark:bg-black text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-800 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      {flt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="text-[11px] font-mono text-neutral-500 tabular-nums">
                Showing {filteredDisposableProjects.length} of {disposableProjects.length} project(s)
              </div>

              {filteredDisposableProjects.length === 0 ? (
                <div className="rounded-md border border-dashed border-neutral-200 dark:border-neutral-800 p-5 text-center text-xs text-neutral-500">
                  No projects match &ldquo;{projSearch}&rdquo; with the selected filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {filteredDisposableProjects.map((p) => {
                    const projectUrl = p.url || `${window.location.origin}/p/${p.id}`;
                    const minsLeft = Math.max(0, Math.round((Date.parse(p.expiresAt) - Date.now()) / 60000));
                    const isConfirming = confirmRevokeId === p.id;
                    return (
                      <div
                        key={p.id}
                        className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-black dark:text-white truncate">
                              {p.name}
                            </div>
                            <div className="text-[10.5px] font-mono text-neutral-500 truncate tabular-nums">
                              {p.id} ·{' '}
                              {minsLeft >= 1440
                                ? `${Math.floor(minsLeft / 1440)}d left`
                                : minsLeft >= 60
                                  ? `${Math.floor(minsLeft / 60)}h left`
                                  : `${minsLeft}m left`}{' '}
                              · {p.files.length} files
                            </div>
                          </div>
                          {isConfirming ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleDeleteProject(p.id)}
                                className="px-2 py-1 rounded bg-black dark:bg-white text-white dark:text-black text-[10px] font-mono font-medium cursor-pointer"
                              >
                                Revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="px-1.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-[10px] font-mono text-neutral-500 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(p.id)}
                              className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer shrink-0"
                              title="Revoke & delete project"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <a
                            href={projectUrl}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium"
                          >
                            <ExternalLink size={11} />
                            Open
                          </a>
                          <button
                            type="button"
                            onClick={() => copyText(projectUrl, `prj_${p.id}`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                          >
                            {copiedKey === `prj_${p.id}` ? <Check size={11} /> : <Copy size={11} />}
                            Copy URL
                          </button>
                          {onOpenInSandbox && (
                            <button
                              type="button"
                              onClick={() => onOpenInSandbox(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                            >
                              <Terminal size={11} />
                              Sandbox
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Saved Account Apps */}
        <section className="space-y-3 pb-6">
          <h2 className="text-sm font-semibold text-black dark:text-white">
            Saved Account Apps ({savedApps.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedApps.map((app) => (
              <div
                key={app.id}
                className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <McpIcon id="cortex" size={14} />
                      <span className="text-xs font-semibold text-black dark:text-white truncate">
                        {app.name}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-neutral-500">MCP</span>
                  </div>
                  <p className="text-[11.5px] text-neutral-600 dark:text-neutral-400 line-clamp-2">
                    {app.description}
                  </p>
                  <div className="text-[10.5px] font-mono text-neutral-500 mt-2 tabular-nums">
                    {app.filesCount} files · entry: {app.entry}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('files')}
                    className="px-2.5 py-1 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium cursor-pointer"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('explore')}
                    className="px-2.5 py-1 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('oauth')}
                    className="px-2.5 py-1 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Vercel
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('oauth')}
                    className="px-2.5 py-1 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    GitHub
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
