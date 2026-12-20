import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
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
  Wand2,
} from 'lucide-react';
import { McpIcon } from './McpIcon';
import type {
  AppView,
  BearerTokenMeta,
  CatalogProviderSecretMeta,
  CustomMcpServer,
  DisposableProject,
  EnvReadinessVar,
  GithubConnectionStatus,
  McpServerItem,
  SavedAppItem,
  VercelConnectionStatus,
} from '../types/cortex';
import { callMcpTool, isTrustedOAuthOrigin } from '../lib/mcpClient';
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
  catalogSecrets: Record<string, CatalogProviderSecretMeta>;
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

interface ProbeResultUI {
  ok: boolean;
  normalizedUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  authMode: 'none' | 'bearer' | 'oauth' | 'pkce';
  nameGuess: string;
  supportsDcr: boolean;
  supportsPkceS256: boolean;
  scopesSupported: string[];
  initialTools?: Array<{ name: string; description: string }>;
  note: string;
  error?: string;
}

export function McpHubView({
  mcps,
  customMcps,
  disposableProjects,
  github,
  vercel,
  catalogSecrets,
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
  const {
    user,
    getFreshIdToken,
    workspaceAccessToken,
    workspaceConnecting,
    workspaceError,
    connectGoogleWorkspace,
    disconnectGoogleWorkspace,
  } = useFirebaseAuth();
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
  const [customMcpAuth, setCustomMcpAuth] = useState<'auto' | 'none' | 'bearer' | 'oauth' | 'pkce'>('auto');
  const [customMcpToken, setCustomMcpToken] = useState('');
  const [customMcpMsg, setCustomMcpMsg] = useState<string | null>(null);
  const [probingCustom, setProbingCustom] = useState(false);
  const [addingCustom, setAddingCustom] = useState(false);
  const [probePreview, setProbePreview] = useState<ProbeResultUI | null>(null);
  const [expandedCustomTools, setExpandedCustomTools] = useState<Record<string, boolean>>({});
  const [customBusyId, setCustomBusyId] = useState<string | null>(null);
  const [customClientIdFormId, setCustomClientIdFormId] = useState<string | null>(null);
  const [customClientIdInput, setCustomClientIdInput] = useState('');
  const [customClientSecretInput, setCustomClientSecretInput] = useState('');
  const [customBearerFormId, setCustomBearerFormId] = useState<string | null>(null);
  const [customBearerInput, setCustomBearerInput] = useState('');
  const [catalogKeyInput, setCatalogKeyInput] = useState('');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogTestResult, setCatalogTestResult] = useState<{ mcpId: string; text: string; isError?: boolean } | null>(null);
  const [newProjName, setNewProjName] = useState('');
  const [newProjTtl, setNewProjTtl] = useState(60);
  const [newProjMsg, setNewProjMsg] = useState<string | null>(null);
  const [projSearch, setProjSearch] = useState('');
  const [projFilter, setProjFilter] = useState<'all' | 'html' | 'multi' | 'expiring'>('all');
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const endpointUrl = `${window.location.origin}/api/mcp`;

  const getAuthHeaders = async (json = true): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (json) headers['Content-Type'] = 'application/json';
    const fbToken = await getFreshIdToken();
    if (fbToken) headers['Authorization'] = `Bearer ${fbToken}`;
    return headers;
  };

  const handleProbeCustomMcp = async () => {
    if (!customMcpUrl.trim()) {
      setCustomMcpMsg('Paste an MCP domain or URL first (e.g. mcp.higgsfield.ai/mcp).');
      return;
    }
    setProbingCustom(true);
    setCustomMcpMsg(null);
    setProbePreview(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch('/api/custom-mcps/probe', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: customMcpUrl.trim() }),
      });
      const data = (await resp.json()) as ProbeResultUI;
      setProbePreview(data);
      if (data.nameGuess && !customMcpName.trim()) setCustomMcpName(data.nameGuess);
      if (data.authMode) setCustomMcpAuth(data.authMode);
      if (data.error && !data.reachable && !data.ok) {
        setCustomMcpMsg(data.error);
      }
    } catch (err) {
      setCustomMcpMsg(err instanceof Error ? err.message : 'Auto-detect failed.');
    } finally {
      setProbingCustom(false);
    }
  };

  const handleAddCustomMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMcpUrl.trim()) {
      setCustomMcpMsg('Paste an MCP link or domain (no https:// required).');
      return;
    }
    setAddingCustom(true);
    setCustomMcpMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch('/api/custom-mcps', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: customMcpName.trim() || undefined,
          url: customMcpUrl.trim(),
          authMode: customMcpAuth,
          autoDetect: true,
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
      setCustomMcpAuth('auto');
      setProbePreview(null);
      const m = data.custom_mcp;
      const statusText =
        m.status === 'connected'
          ? `Connected · ${m.toolCount ?? 0} tool(s) exposed as custom.${m.slug}.*`
          : m.authMode === 'pkce' || m.authMode === 'oauth'
            ? 'Detected OAuth/PKCE — click "Sign In" on the card below to authorize and discover tools.'
            : 'Added — click "Set Token" to authenticate and discover tools.';
      setCustomMcpMsg(`Added "${m.name}" (${m.authMode}). ${statusText}`);
      onRefresh();
    } catch (err) {
      setCustomMcpMsg(err instanceof Error ? err.message : 'Network error adding custom MCP.');
    } finally {
      setAddingCustom(false);
    }
  };

  const handleStartCustomOAuth = async (
    mcp: CustomMcpServer,
    override?: { clientId?: string; clientSecret?: string },
  ) => {
    setCustomBusyId(mcp.id);
    setCustomMcpMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch(`/api/custom-mcps/${encodeURIComponent(mcp.id)}/auth/url`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          clientId: override?.clientId?.trim() || undefined,
          clientSecret: override?.clientSecret?.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        url?: string;
        error?: string;
        needsClientId?: boolean;
        redirectUri?: string;
      };
      if (!resp.ok || !data.url) {
        if (data.needsClientId) {
          setCustomClientIdFormId(mcp.id);
          setCustomMcpMsg(
            `${data.error || 'OAuth Client ID required.'} Callback URL: ${data.redirectUri || `${window.location.origin}/auth/callback`}`,
          );
        } else {
          setCustomMcpMsg(data.error || 'Could not start OAuth sign-in.');
        }
        return;
      }

      const popup = window.open(
        data.url,
        `cortex_cmcp_oauth_${mcp.id}`,
        'width=560,height=720,menubar=no,toolbar=no',
      );
      if (!popup) {
        setCustomMcpMsg('Popup was blocked by your browser. Allow popups for this site and click Sign In again.');
        return;
      }

      setCustomMcpMsg(`Waiting for authorization in popup for "${mcp.name}"...`);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.removeEventListener('message', onMsg);
          window.clearInterval(poll);
          resolve();
        };
        const onMsg = (event: MessageEvent) => {
          if (!isTrustedOAuthOrigin(event.origin)) return;
          const payload = event.data as { type?: string; ok?: boolean; error?: string } | null;
          if (!payload || payload.type !== 'OAUTH_AUTH_RESULT') return;
          if (payload.ok) {
            setCustomClientIdFormId(null);
            setCustomClientIdInput('');
            setCustomClientSecretInput('');
            setCustomMcpMsg(`Authorized "${mcp.name}" and synced its tools.`);
          } else {
            setCustomMcpMsg(payload.error || `Authorization failed for "${mcp.name}".`);
          }
          onRefresh();
          finish();
        };
        const poll = window.setInterval(() => {
          if (popup.closed) {
            onRefresh();
            finish();
          }
        }, 500);
        window.addEventListener('message', onMsg);
      });
    } catch (err) {
      setCustomMcpMsg(err instanceof Error ? err.message : 'OAuth sign-in failed.');
    } finally {
      setCustomBusyId(null);
    }
  };

  const handleSaveCustomBearer = async (mcpId: string, token: string) => {
    const clean = token.trim();
    if (!clean) return;
    setCustomBusyId(mcpId);
    setCustomMcpMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch(`/api/custom-mcps/${encodeURIComponent(mcpId)}/token`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: clean }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; custom_mcp?: CustomMcpServer };
      setCustomBearerFormId(null);
      setCustomBearerInput('');
      if (data.ok && data.custom_mcp) {
        setCustomMcpMsg(
          `Connected "${data.custom_mcp.name}" — exposed ${data.custom_mcp.toolCount ?? 0} tool(s).`,
        );
      } else {
        setCustomMcpMsg(data.error || 'Token saved, but server rejected connection.');
      }
      onRefresh();
    } finally {
      setCustomBusyId(null);
    }
  };

  const handleSyncCustomMcp = async (mcp: CustomMcpServer) => {
    setCustomBusyId(mcp.id);
    setCustomMcpMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch(`/api/custom-mcps/${encodeURIComponent(mcp.id)}/sync`, {
        method: 'POST',
        headers,
      });
      const data = (await resp.json()) as { ok?: boolean; toolCount?: number; error?: string };
      setCustomMcpMsg(
        data.ok
          ? `Synced "${mcp.name}" — ${data.toolCount ?? 0} tool(s) available as custom.${mcp.slug}.*`
          : data.error || `Sync failed for "${mcp.name}".`,
      );
      onRefresh();
    } finally {
      setCustomBusyId(null);
    }
  };

  const handleRemoveCustomMcp = async (id: string) => {
    const headers = await getAuthHeaders(false);
    await fetch(`/api/custom-mcps/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
    if (user) void deleteUserCustomMcp(user.uid, id);
    if (selectedMcp === `custom:${id}`) setSelectedMcp(null);
    onRefresh();
  };

  const handleSaveCatalogProviderKey = async (providerId: string) => {
    const clean = catalogKeyInput.trim();
    if (!clean) return;
    setCatalogBusy(true);
    setCatalogTestResult(null);
    try {
      const headers = await getAuthHeaders(true);
      const resp = await fetch(`/api/connections/providers/${encodeURIComponent(providerId)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: clean }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        machines?: Array<{ id: string; name?: string; state?: string }>;
      };
      if (!resp.ok || !data.ok) {
        setCatalogTestResult({ mcpId: providerId, text: data.error || 'Could not save key.', isError: true });
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, providerId, clean);
      }
      setCatalogKeyInput('');
      if (providerId === 'instabox') {
        const count = Array.isArray(data.machines) ? data.machines.length : 0;
        setCatalogTestResult({
          mcpId: providerId,
          text: `Verified personal InstaBox key (${count} VM${count === 1 ? '' : 's'} connected to your account).`,
        });
      } else {
        setCatalogTestResult({ mcpId: providerId, text: 'Personal credential saved to your account.' });
      }
      onRefresh();
    } finally {
      setCatalogBusy(false);
    }
  };

  const handleDeleteCatalogProviderKey = async (providerId: string) => {
    setCatalogBusy(true);
    try {
      const headers = await getAuthHeaders(false);
      await fetch(`/api/connections/providers/${encodeURIComponent(providerId)}`, { method: 'DELETE', headers });
      if (user) {
        void deleteUserSecret(user.uid, providerId);
      }
      setCatalogTestResult({ mcpId: providerId, text: 'Disconnected from your account.' });
      onRefresh();
    } finally {
      setCatalogBusy(false);
    }
  };

  const handleTestGoogleTool = async (mcpId: string, toolName: string) => {
    setCatalogBusy(true);
    setCatalogTestResult(null);
    try {
      const res = await callMcpTool<Record<string, unknown>>(toolName, {
        max_results: 5,
        page_size: 5,
      });
      if (res.isError) {
        const err = typeof res.data?.['error'] === 'string' ? res.data['error'] : 'Request failed.';
        const reauth = Boolean(res.data?.['reauth_required']);
        setCatalogTestResult({
          mcpId,
          text: reauth ? `${err} Click "Reconnect Google" to refresh access.` : err,
          isError: true,
        });
      } else if (toolName === 'gmail_list_messages') {
        const msgs = Array.isArray(res.data?.['messages']) ? res.data['messages'] : [];
        const subjects = msgs
          .slice(0, 3)
          .map((m) => (m as { subject?: string }).subject || '(no subject)')
          .join(' · ');
        setCatalogTestResult({
          mcpId,
          text: `Live Gmail read OK: ${msgs.length} message(s)${subjects ? ` — ${subjects}` : ''}`,
        });
      } else if (toolName === 'drive_list_files') {
        const files = Array.isArray(res.data?.['files']) ? res.data['files'] : [];
        const names = files
          .slice(0, 3)
          .map((f) => (f as { name?: string }).name || 'file')
          .join(' · ');
        setCatalogTestResult({
          mcpId,
          text: `Live Drive read OK: ${files.length} file(s)${names ? ` — ${names}` : ''}`,
        });
      } else if (toolName === 'inspect_database_schema') {
        const counts = res.data?.['user_collection_counts'] as Record<string, unknown> | undefined;
        const summary = counts
          ? Object.entries(counts)
              .map(([k, v]) => `${k}:${v}`)
              .join(', ')
          : 'schema loaded';
        setCatalogTestResult({ mcpId, text: `Firestore OK (${summary})` });
      }
    } finally {
      setCatalogBusy(false);
    }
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
              {mcps.length} MCP servers · {mcps.filter((m) => m.status === 'connected').length} connected · {totalTools} active tools ready for Gemini, ChatGPT, Claude, or any PKCE AI client.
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

        {/* Dynamic Connected MCP Catalog Grid */}
        <section className="rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-sm font-semibold text-black dark:text-white tabular-nums">
              Connected MCP Catalog ({mcps.filter((m) => m.status === 'connected').length}/{mcps.length} connected)
            </h2>
            <span className="text-[11px] text-neutral-500">
              Click any MCP to connect, authorize, or inspect tools
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {mcps.map((mcp) => {
              const active = selectedMcp === mcp.id;
              const statusDot =
                mcp.status === 'connected'
                  ? 'bg-emerald-500'
                  : mcp.status === 'requires_auth'
                    ? 'bg-amber-500'
                    : mcp.status === 'error'
                      ? 'bg-red-500'
                      : 'bg-neutral-400';
              const toolTotal = typeof mcp.tool_count === 'number' ? mcp.tool_count : mcp.sampleTools.length;
              return (
                <button
                  key={mcp.id}
                  type="button"
                  onClick={() => {
                    setSelectedMcp(active ? null : mcp.id);
                    setCatalogKeyInput('');
                    setCatalogTestResult(null);
                  }}
                  className={`flex items-center gap-2.5 p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-neutral-100 dark:bg-neutral-900 border-black dark:border-white'
                      : 'bg-[#fafafa] dark:bg-black border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                  }`}
                >
                  <McpIcon id={mcp.id} size={17} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-black dark:text-white truncate flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} />
                      <span className="truncate">{mcp.shortName}</span>
                    </div>
                    <div className="text-[10.5px] text-neutral-500 truncate tabular-nums">
                      {mcp.category === 'Custom MCP' ? 'Custom · ' : mcp.isPrimary ? 'Primary · ' : ''}
                      {toolTotal} tool{toolTotal === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedMcpObj && (() => {
            const linkedCustom = selectedMcpObj.custom_mcp_id
              ? customMcps.find((c) => c.id === selectedMcpObj.custom_mcp_id)
              : undefined;
            const secretMeta = catalogSecrets[selectedMcpObj.id];
            const isGoogleWorkspaceItem = selectedMcpObj.authMode === 'google_workspace';
            const isBearerKeyItem = selectedMcpObj.authMode === 'bearer_token';
            const wsConnected = Boolean(workspaceAccessToken);
            return (
              <div className="mt-4 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-black dark:text-white flex flex-wrap items-center gap-2">
                      <span>{selectedMcpObj.name}</span>
                      <span className="font-mono text-neutral-500 font-normal">
                        ({selectedMcpObj.namespace})
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                      {selectedMcpObj.description}
                    </p>
                    <div className="text-[11px] font-mono text-neutral-500 mt-1.5">
                      Auth: {selectedMcpObj.authMode} · Status: {selectedMcpObj.status}
                      {secretMeta?.configured ? ` · Key: ${secretMeta.hint}` : ''}
                      {selectedMcpObj.envVarKey ? ` · Env: ${selectedMcpObj.envVarKey}` : ''}
                    </div>
                  </div>

                  {/* Context-aware Connect actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedMcpObj.id === 'github' && (
                      <button
                        type="button"
                        onClick={() => onNavigate('oauth')}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        {ghActive ? 'Reconnect GitHub' : 'Connect GitHub'}
                      </button>
                    )}

                    {selectedMcpObj.id === 'vercel' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowVercelForm(true);
                          document.getElementById('cortex-vercel-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        {vercel?.verified ? 'Manage Token' : 'Connect Vercel'}
                      </button>
                    )}

                    {isGoogleWorkspaceItem && (
                      <>
                        <button
                          type="button"
                          disabled={workspaceConnecting}
                          onClick={() => void connectGoogleWorkspace().then(() => onRefresh())}
                          className="px-3 py-1.5 rounded-md bg-black dark:bg-white disabled:opacity-50 text-white dark:text-black text-xs font-medium cursor-pointer"
                        >
                          {workspaceConnecting
                            ? 'Opening Google...'
                            : wsConnected
                              ? 'Reconnect Google'
                              : `Connect ${selectedMcpObj.shortName}`}
                        </button>
                        {wsConnected && (
                          <>
                            <button
                              type="button"
                              disabled={catalogBusy}
                              onClick={() =>
                                void handleTestGoogleTool(
                                  selectedMcpObj.id,
                                  selectedMcpObj.id === 'google_gmail' ? 'gmail_list_messages' : 'drive_list_files',
                                )
                              }
                              className="px-3 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-black dark:text-white cursor-pointer"
                            >
                              Test Read
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                disconnectGoogleWorkspace();
                                onRefresh();
                              }}
                              className="px-3 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 cursor-pointer"
                            >
                              Disconnect
                            </button>
                          </>
                        )}
                      </>
                    )}

                    {selectedMcpObj.id === 'firebase' && (
                      <button
                        type="button"
                        disabled={catalogBusy}
                        onClick={() => void handleTestGoogleTool('firebase', 'inspect_database_schema')}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        Inspect Firestore
                      </button>
                    )}

                    {linkedCustom && (linkedCustom.authMode === 'pkce' || linkedCustom.authMode === 'oauth') && (
                      <button
                        type="button"
                        disabled={customBusyId === linkedCustom.id}
                        onClick={() => void handleStartCustomOAuth(linkedCustom)}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        {linkedCustom.oauth?.authenticated ? 'Reconnect OAuth' : 'Sign In'}
                      </button>
                    )}

                    {linkedCustom && (
                      <button
                        type="button"
                        disabled={customBusyId === linkedCustom.id}
                        onClick={() => void handleSyncCustomMcp(linkedCustom)}
                        className="px-3 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-black dark:text-white cursor-pointer"
                      >
                        Sync Tools
                      </button>
                    )}

                    {selectedMcpObj.id === 'terminal' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('terminal')}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        Open Sandbox Studio
                      </button>
                    ) : selectedMcpObj.id === 'instabox' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('vm')}
                        className="px-3 py-1.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                      >
                        Open VM Studio
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigate('explore')}
                        className="px-3 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-xs font-medium text-black dark:text-white cursor-pointer"
                      >
                        Tool Runtime
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline API key / connection string form for bearer_token catalog items */}
                {isBearerKeyItem && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveCatalogProviderKey(selectedMcpObj.id);
                    }}
                    className="flex flex-col sm:flex-row gap-2 pt-1"
                  >
                    <input
                      type="password"
                      value={catalogKeyInput}
                      onChange={(e) => setCatalogKeyInput(e.target.value)}
                      placeholder={`Paste ${selectedMcpObj.envVarKey || `${selectedMcpObj.shortName} token`}...`}
                      autoComplete="off"
                      className={`flex-1 font-mono ${INPUT_CLASS}`}
                    />
                    <button
                      type="submit"
                      disabled={catalogBusy || !catalogKeyInput.trim()}
                      className="h-9 px-3.5 rounded-md bg-black dark:bg-white disabled:opacity-50 text-white dark:text-black text-xs font-medium cursor-pointer shrink-0"
                    >
                      {secretMeta?.configured ? 'Update Key' : 'Connect'}
                    </button>
                    {secretMeta?.configured && (
                      <button
                        type="button"
                        disabled={catalogBusy}
                        onClick={() => void handleDeleteCatalogProviderKey(selectedMcpObj.id)}
                        className="h-9 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 cursor-pointer shrink-0"
                      >
                        Disconnect
                      </button>
                    )}
                  </form>
                )}

                {isGoogleWorkspaceItem && workspaceError && (
                  <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white">
                    {workspaceError}
                  </div>
                )}

                {isGoogleWorkspaceItem && !wsConnected && (
                  <div className="text-[11px] text-neutral-500">
                    Read-only scopes: <span className="font-mono">gmail.readonly</span> and <span className="font-mono">drive.readonly</span>. Token stays in memory only (never stored in localStorage).
                  </div>
                )}

                {catalogTestResult && catalogTestResult.mcpId === selectedMcpObj.id && (
                  <div
                    className={`rounded-md border px-3 py-2 text-xs ${
                      catalogTestResult.isError
                        ? 'bg-neutral-100 dark:bg-neutral-900 border-neutral-400 dark:border-neutral-600 text-black dark:text-white'
                        : 'bg-[#fafafa] dark:bg-black border-neutral-200 dark:border-neutral-800 text-black dark:text-white'
                    }`}
                  >
                    {catalogTestResult.text}
                  </div>
                )}
              </div>
            );
          })()}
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
            <div id="cortex-vercel-card" className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4">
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
                Paste any MCP domain or URL (no <span className="font-mono">https://</span> needed) — Cortex auto-detects PKCE OAuth, Bearer, or open endpoints, appears in the catalog above, and exposes discovered tools as <span className="font-mono text-black dark:text-white">custom.&lt;name&gt;.*</span> to AI clients.
              </p>
            </div>
          </div>

          <form onSubmit={handleAddCustomMcp} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={customMcpUrl}
              onChange={(e) => {
                setCustomMcpUrl(e.target.value);
                if (probePreview) setProbePreview(null);
              }}
              placeholder="mcp.higgsfield.ai/mcp"
              className={`sm:col-span-5 font-mono ${INPUT_CLASS}`}
            />
            <input
              type="text"
              value={customMcpName}
              onChange={(e) => setCustomMcpName(e.target.value)}
              placeholder="Name (optional)"
              className={`sm:col-span-3 ${INPUT_CLASS}`}
            />
            <select
              value={customMcpAuth}
              onChange={(e) => setCustomMcpAuth(e.target.value as 'auto' | 'none' | 'bearer' | 'oauth' | 'pkce')}
              className={`sm:col-span-2 ${INPUT_CLASS}`}
            >
              <option value="auto">Auto-Detect</option>
              <option value="pkce">PKCE OAuth</option>
              <option value="oauth">OAuth</option>
              <option value="bearer">Bearer</option>
              <option value="none">No Auth</option>
            </select>
            <button
              type="button"
              disabled={probingCustom || !customMcpUrl.trim()}
              onClick={() => void handleProbeCustomMcp()}
              className="sm:col-span-2 h-9 px-3 rounded-md border border-neutral-300 dark:border-neutral-700 hover:border-black dark:hover:border-white disabled:opacity-50 text-xs font-medium text-black dark:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Wand2 size={12} />
              {probingCustom ? 'Checking...' : 'Detect Auth'}
            </button>

            {customMcpAuth === 'bearer' && (
              <input
                type="password"
                value={customMcpToken}
                onChange={(e) => setCustomMcpToken(e.target.value)}
                placeholder="Bearer token (stored server-side, masked in UI)"
                className={`sm:col-span-9 font-mono ${INPUT_CLASS}`}
              />
            )}

            <button
              type="submit"
              disabled={addingCustom || !customMcpUrl.trim()}
              className={`${customMcpAuth === 'bearer' ? 'sm:col-span-3' : 'sm:col-span-12'} h-9 px-4 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer`}
            >
              <Plus size={13} />
              {addingCustom ? 'Connecting...' : 'Add & Connect Custom MCP'}
            </button>
          </form>

          {probePreview && (
            <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 text-xs space-y-1">
              <div className="font-medium text-black dark:text-white flex flex-wrap items-center gap-2">
                <span>Detected: <span className="font-mono">{probePreview.authMode}</span></span>
                {probePreview.supportsDcr && <span className="font-mono text-[10.5px] text-neutral-500">· Dynamic Client Registration</span>}
                {probePreview.supportsPkceS256 && <span className="font-mono text-[10.5px] text-neutral-500">· PKCE S256</span>}
                {probePreview.httpStatus ? <span className="font-mono text-[10.5px] text-neutral-500">· HTTP {probePreview.httpStatus}</span> : null}
              </div>
              <div className="text-[11px] text-neutral-500">{probePreview.note}</div>
              {probePreview.scopesSupported.length > 0 && (
                <div className="text-[10.5px] font-mono text-neutral-500">
                  Scopes: {probePreview.scopesSupported.join(' ')}
                </div>
              )}
            </div>
          )}

          {customMcpMsg && (
            <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white break-words">
              {customMcpMsg}
            </div>
          )}

          {customMcps.length > 0 && (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-md">
              {customMcps.map((m) => {
                const isExpanded = Boolean(expandedCustomTools[m.id]);
                const toolCount = m.toolCount ?? m.tools?.length ?? 0;
                const isBusy = customBusyId === m.id;
                const needsOAuth = m.authMode === 'pkce' || m.authMode === 'oauth';
                return (
                  <div key={m.id} className="p-3 space-y-2 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="font-medium text-black dark:text-white flex flex-wrap items-center gap-2">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              m.status === 'connected'
                                ? 'bg-emerald-500'
                                : m.status === 'error'
                                  ? 'bg-red-500'
                                  : 'bg-amber-500'
                            }`}
                          />
                          <span>{m.name}</span>
                          <span className="text-[10px] font-mono text-neutral-500">· {m.authMode}</span>
                          <span className="text-[10px] font-mono text-neutral-500 tabular-nums">
                            · {toolCount} tool{toolCount === 1 ? '' : 's'}
                          </span>
                          {m.source === 'mcp' && (
                            <span className="text-[10px] font-mono text-neutral-500">· via AI</span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-500 truncate mt-0.5">
                          {m.url}{m.bearerHint ? ` · ${m.bearerHint}` : ''}
                        </div>
                        {m.lastError && (
                          <div className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-1">
                            {m.lastError}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {needsOAuth && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleStartCustomOAuth(m)}
                            className="px-2.5 py-1 rounded bg-black dark:bg-white disabled:opacity-50 text-white dark:text-black text-[11px] font-medium cursor-pointer"
                          >
                            {isBusy ? 'Working...' : m.oauth?.authenticated ? 'Reconnect' : 'Sign In'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setCustomBearerFormId(customBearerFormId === m.id ? null : m.id)}
                          className="px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-black dark:text-white cursor-pointer"
                        >
                          {m.bearerHint ? 'Update Token' : 'Set Token'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSyncCustomMcp(m)}
                          className="px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-black dark:text-white inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw size={11} className={isBusy ? 'animate-spin' : ''} />
                          Sync
                        </button>
                        {toolCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCustomTools((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            Tools
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRemoveCustomMcp(m.id)}
                          className="text-neutral-500 hover:text-black dark:hover:text-white p-1 cursor-pointer shrink-0"
                          title="Remove custom MCP"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    {customClientIdFormId === m.id && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleStartCustomOAuth(m, {
                            clientId: customClientIdInput,
                            clientSecret: customClientSecretInput,
                          });
                        }}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800"
                      >
                        <input
                          type="text"
                          value={customClientIdInput}
                          onChange={(e) => setCustomClientIdInput(e.target.value)}
                          placeholder="OAuth Client ID"
                          className={`sm:col-span-5 font-mono ${INPUT_CLASS}`}
                        />
                        <input
                          type="password"
                          value={customClientSecretInput}
                          onChange={(e) => setCustomClientSecretInput(e.target.value)}
                          placeholder="Client Secret (optional)"
                          className={`sm:col-span-4 font-mono ${INPUT_CLASS}`}
                        />
                        <button
                          type="submit"
                          disabled={isBusy || !customClientIdInput.trim()}
                          className="sm:col-span-3 h-9 px-3 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                        >
                          Authorize
                        </button>
                      </form>
                    )}

                    {customBearerFormId === m.id && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveCustomBearer(m.id, customBearerInput);
                        }}
                        className="flex gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800"
                      >
                        <input
                          type="password"
                          value={customBearerInput}
                          onChange={(e) => setCustomBearerInput(e.target.value)}
                          placeholder="Paste Bearer token / API key..."
                          autoComplete="off"
                          className={`flex-1 font-mono ${INPUT_CLASS}`}
                        />
                        <button
                          type="submit"
                          disabled={isBusy || !customBearerInput.trim()}
                          className="h-9 px-3 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer shrink-0"
                        >
                          Save & Sync
                        </button>
                      </form>
                    )}

                    {isExpanded && m.tools && m.tools.length > 0 && (
                      <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                        {m.tools.map((t) => (
                          <div key={t.namespacedName} className="rounded bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                            <div className="text-[11px] font-mono text-black dark:text-white break-all">
                              {t.namespacedName}
                            </div>
                            {t.description && (
                              <div className="text-[10.5px] text-neutral-500 line-clamp-2 mt-0.5">
                                {t.description}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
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
