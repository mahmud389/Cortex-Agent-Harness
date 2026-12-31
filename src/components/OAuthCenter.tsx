import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import { McpIcon } from './McpIcon';
import { useFirebaseAuth } from '../context/FirebaseContext';
import type {
  AppView,
  GithubConnectionStatus,
  VercelConnectionStatus,
} from '../types/cortex';
import { callMcpTool, isTrustedOAuthOrigin } from '../lib/mcpClient';
import {
  deleteConnectionRecord,
  deleteUserSecret,
  getUserSecret,
  saveUserSecret,
  syncConnectionRecord,
} from '../lib/firestoreSync';

interface OAuthCenterProps {
  github: GithubConnectionStatus | null;
  vercel: VercelConnectionStatus | null;
  onBack: (view: AppView) => void;
  onRefresh: () => void;
  onGithubVerified?: (status: GithubConnectionStatus) => void;
  userName: string;
  userEmail: string;
}

interface PendingConsent {
  state: string;
  provider: string;
  scopes: string[];
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  redirectUri: string;
}

export function OAuthCenter({
  github,
  vercel,
  onBack,
  onRefresh,
  onGithubVerified,
  userName,
  userEmail,
}: OAuthCenterProps) {
  const { user, signingIn, authError, signInWithGoogle, signOutUser, getFreshIdToken } = useFirebaseAuth();
  const [copied, setCopied] = useState(false);
  const [connectingGh, setConnectingGh] = useState(false);
  const [showGithubTokenForm, setShowGithubTokenForm] = useState(false);
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [savingGithubToken, setSavingGithubToken] = useState(false);
  const [showVercelForm, setShowVercelForm] = useState(false);
  const [vercelTokenInput, setVercelTokenInput] = useState('');
  const [savingVercel, setSavingVercel] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [pendingConsent, setPendingConsent] = useState<PendingConsent | null>(null);
  const [consentResult, setConsentResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [approvingExternal, setApprovingExternal] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const urlParams = new URLSearchParams(window.location.search);
  const externalRedirectUri = urlParams.get('redirect_uri') || '';
  const externalCodeChallenge = urlParams.get('code_challenge') || '';
  const externalClientId = urlParams.get('client_id') || 'MCP Client';
  const externalState = urlParams.get('state') || '';
  const isExternalOAuthRequest = Boolean(externalRedirectUri && externalCodeChallenge);

  const callbackUrl = `${window.location.origin}/auth/callback`;

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingGh(false);
        const login = typeof event.data.login === 'string' ? event.data.login : 'github-user';
        const scopes = Array.isArray(event.data.scopes) ? (event.data.scopes as string[]) : ['read:user', 'repo'];
        if (user) {
          void syncConnectionRecord(user.uid, 'github', {
            authMethod: 'pkce',
            verified: true,
            accountLabel: login,
            scopes,
          });
        }
        onGithubVerified?.({
          connected: true,
          verified: true,
          auth_method: 'pkce',
          pkce_verified: true,
          scopes,
          client_id_configured: true,
          redirect_uri: callbackUrl,
          account: login,
          token_valid: true,
          token_expired: false,
        });
        setStatusMsg(`GitHub OAuth 2.1 + PKCE verified (@${login}).`);
        onRefresh();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingGh(false);
        setStatusMsg(event.data.error || 'GitHub OAuth failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [callbackUrl, onGithubVerified, onRefresh, user]);

  const handleApproveExternalOAuth = async () => {
    if (!isExternalOAuthRequest || approvingExternal) return;
    setApprovingExternal(true);
    setStatusMsg(null);
    try {
      const fbToken = await getFreshIdToken();
      if (!fbToken) {
        setStatusMsg('Sign in with Google first to authorize this MCP client.');
        return;
      }
      const savedVercelToken = user ? await getUserSecret(user.uid, 'vercel') : null;
      const resp = await fetch('/api/oauth/approve', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fbToken}`,
        },
        body: JSON.stringify({
          client_id: externalClientId,
          redirect_uri: externalRedirectUri,
          code_challenge: externalCodeChallenge,
          state: externalState,
          scopes: ['mcp:tools', 'read:user', 'repo', 'vercel:deploy'],
          github_login: github?.verified && !github.token_expired ? github.account : null,
          vercel_username: vercel?.verified ? vercel.account?.username || 'vercel-connected' : null,
          vercel_token: savedVercelToken || undefined,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; redirect_url?: string; error?: string };
      if (!resp.ok || !data.redirect_url) {
        setStatusMsg(data.error || 'Could not authorize MCP client.');
        return;
      }
      window.location.href = data.redirect_url;
    } catch {
      setStatusMsg('Network error completing PKCE authorization.');
    } finally {
      setApprovingExternal(false);
    }
  };

  const handleCopyCallback = () => {
    navigator.clipboard.writeText(callbackUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleConnectGithubPopup = async () => {
    setConnectingGh(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        setConnectingGh(false);
        setStatusMsg(data.error || 'GITHUB_CLIENT_ID is not configured on the server.');
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=700');
      if (!popup) {
        setConnectingGh(false);
        setStatusMsg('Popup blocked. Please allow popups for this site.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingGh(false);
        onRefresh();
      }, 500);
    } catch (err) {
      setConnectingGh(false);
      setStatusMsg(err instanceof Error ? err.message : 'Unable to start GitHub OAuth flow.');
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
      if (provider === 'github') void deleteUserSecret(user.uid, 'github');
    }
    setConsentResult(null);
    setStatusMsg(`Disconnected ${provider}.`);
    onRefresh();
  };

  const handleCreateConsent = async () => {
    setConsentResult(null);
    const res = await callMcpTool<{
      state: string;
      provider: string;
      scopes: string[];
      code_verifier: string;
      code_challenge: string;
      code_challenge_method: string;
      redirect_uri: string;
    }>('cortex.create_pkce_consent_request', {
      provider: 'github',
      scopes: ['mcp:tools', 'read:user', 'repo'],
      redirect_uri: callbackUrl,
    });
    if (!res.isError && res.data.state) {
      setPendingConsent({
        state: res.data.state,
        provider: res.data.provider,
        scopes: res.data.scopes,
        codeVerifier: res.data.code_verifier,
        codeChallenge: res.data.code_challenge,
        codeChallengeMethod: res.data.code_challenge_method,
        redirectUri: res.data.redirect_uri,
      });
    }
  };

  const handleCompleteConsent = async (approved: boolean) => {
    if (!pendingConsent) return;
    const res = await callMcpTool<{ ok: boolean; message: string }>(
      'cortex.complete_pkce_consent',
      {
        state: pendingConsent.state,
        code_verifier: pendingConsent.codeVerifier,
        approved,
      },
    );
    if (user && approved && res.data?.ok) {
      void syncConnectionRecord(user.uid, pendingConsent.provider, {
        authMethod: 'pkce',
        verified: true,
        accountLabel: user.email || 'pkce-verified',
        scopes: pendingConsent.scopes,
      });
    }
    setConsentResult({
      ok: Boolean(res.data?.ok),
      text: res.data?.message || (approved ? 'Consent approved.' : 'Consent denied.'),
    });
    setPendingConsent(null);
    onRefresh();
  };

  const handleSaveGithubToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = githubTokenInput.trim();
    if (!clean) return;
    setSavingGithubToken(true);
    setStatusMsg(null);
    try {
      const fbToken = await getFreshIdToken();
      if (!fbToken) {
        setStatusMsg('Sign in with Google first to save your lifetime GitHub token.');
        return;
      }
      const resp = await fetch('/api/connections/github/token', {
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
        github?: GithubConnectionStatus;
        account?: { login?: string | null; scopes?: string[]; source?: 'pat' | 'oauth' };
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: `Server returned HTTP ${resp.status}.` };
      }
      if (!resp.ok || !data.ok) {
        setStatusMsg(data.error || `Could not verify GitHub token (HTTP ${resp.status}).`);
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, 'github', clean);
        void syncConnectionRecord(user.uid, 'github', {
          authMethod: data.account?.source === 'pat' ? 'token' : 'pkce',
          verified: true,
          accountLabel: data.account?.login || 'github-user',
          scopes: data.account?.scopes || ['read:user', 'repo'],
        });
      }
      if (data.github) onGithubVerified?.(data.github);
      setGithubTokenInput('');
      setShowGithubTokenForm(false);
      const acct = data.account?.login ? `@${data.account.login}` : 'your GitHub account';
      setStatusMsg(
        data.account?.source === 'pat'
          ? `Lifetime GitHub token verified and saved for ${acct}. It will stay connected permanently across cold starts.`
          : `GitHub token verified and saved for ${acct}.`,
      );
      onRefresh();
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? `Could not verify GitHub token: ${err.message}`
          : 'Network error while verifying GitHub token.',
      );
    } finally {
      setSavingGithubToken(false);
    }
  };

  const handleSaveVercelToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = vercelTokenInput.trim();
    if (!clean) return;
    setSavingVercel(true);
    setStatusMsg(null);
    try {
      const fbToken = await getFreshIdToken();
      if (!fbToken) {
        setStatusMsg('Sign in with Google first to save your Vercel token.');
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
        setStatusMsg(data.error || `Could not verify Vercel token (HTTP ${resp.status}).`);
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
      setStatusMsg(`Vercel token verified and permanently linked to ${acct}.`);
      onRefresh();
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? `Could not verify Vercel token: ${err.message}`
          : 'Network error while verifying Vercel token.',
      );
    } finally {
      setSavingVercel(false);
    }
  };

  const handleRemoveVercelToken = async () => {
    const fbToken = await getFreshIdToken();
    if (!fbToken) return;
    await fetch('/api/connections/vercel/token', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fbToken}` },
    });
    if (user) {
      void deleteUserSecret(user.uid, 'vercel');
      void deleteConnectionRecord(user.uid, 'vercel');
    }
    setStatusMsg('Disconnected personal Vercel token.');
    onRefresh();
  };

  const handleVerifyVercel = async () => {
    const res = await callMcpTool<{ verified: boolean; reason?: string; masked_client_id?: string | null }>(
      'vercel.verify_client_id_connection',
      {},
    );
    setStatusMsg(
      res.data.verified
        ? `Vercel connected automatically (${res.data.masked_client_id}).`
        : res.data.reason || 'Add your Vercel Token below to connect.',
    );
    onRefresh();
  };

  const ghExpired = Boolean(github?.token_expired);
  const ghActive = Boolean(github?.verified && !ghExpired);

  return (
    <div className="min-h-screen w-full vercel-grid-bg bg-white dark:bg-black text-black dark:text-[#ededed] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 sm:p-6 shadow-xl space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <CortexLogo size="lg" variant="symbol" pulse />
            <div>
              <div className="text-[10px] font-mono uppercase tracking-[0.1em] text-neutral-500">
                AIRCIMPco · Cortex Agent Harness
              </div>
              <h1 className="text-base font-semibold text-black dark:text-white">
                OAuth 2.0 Authorization Center
              </h1>
              <p className="text-[11px] font-mono text-neutral-500">
                Firebase Auth · PKCE S256 · Auto-Refresh Tokens
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onBack('hub')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 hover:text-black dark:hover:text-white cursor-pointer transition-colors"
            >
              <ArrowLeft size={12} />
              Workspace
            </button>
            <ShieldCheck size={16} className="text-black dark:text-white" />
          </div>
        </div>

        {/* Firebase Auth User Row */}
        <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-black dark:bg-white text-white dark:text-black text-xs font-semibold flex items-center justify-center shrink-0">
              {user ? (user.displayName || 'CU').slice(0, 2).toUpperCase() : 'FA'}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-black dark:text-white truncate flex items-center gap-1.5">
                {user ? user.displayName || userName : 'Firebase Authentication'}
                {user && <span className="text-[10px] font-mono text-neutral-500">· Verified</span>}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">
                {user
                  ? `${user.email || userEmail} · UID: ${user.uid.slice(0, 10)}…`
                  : 'Sign in with Google to attach your ID token to /api/mcp'}
              </div>
            </div>
          </div>
          {user ? (
            <button
              type="button"
              onClick={async () => {
                await signOutUser();
                onRefresh();
              }}
              className="px-2.5 py-1 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer shrink-0"
            >
              Sign out
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                await signInWithGoogle();
                onRefresh();
              }}
              disabled={signingIn}
              className="px-3 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-[11px] font-medium cursor-pointer shrink-0 disabled:opacity-50"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          )}
        </div>

        {(statusMsg || authError) && (
          <div className="rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white">
            {statusMsg || authError}
          </div>
        )}

        {/* Section Title */}
        <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500">
          <span className="inline-flex items-center gap-1.5">
            <KeyRound size={12} className="text-black dark:text-white" />
            GitHub & Vercel OAuth 2.1 + PKCE
          </span>
          <span>refresh_token enabled</span>
        </div>

        {/* GitHub Connection Card */}
        <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <McpIcon id="github" size={16} />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-2 flex-wrap">
                  GitHub Connection
                  <span className="text-[10px] font-mono text-neutral-500">
                    {github?.lifetime || github?.auth_mode === 'pat'
                      ? 'Lifetime PAT'
                      : 'PKCE S256'}
                  </span>
                </div>
                <div className="text-[11px] flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
                  {ghExpired ? (
                    <>
                      <AlertTriangle size={11} className="text-black dark:text-white shrink-0" />
                      <span>Token expired (HTTP 401) — set a lifetime token or reconnect</span>
                    </>
                  ) : ghActive ? (
                    <>
                      <CheckCircle2 size={11} className="text-black dark:text-white shrink-0" />
                      <span>
                        Verified ({github?.account || 'github-session'})
                        {github?.lifetime || github?.auth_mode === 'pat'
                          ? ' · Lifetime token (never expires)'
                          : github?.refresh_available
                            ? ' · auto-refresh active'
                            : ''}
                        {github?.auto_refreshed ? ' · refreshed' : ''}
                      </span>
                    </>
                  ) : (
                    <span>Use a lifetime PAT (recommended) or OAuth PKCE</span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <button
                type="button"
                onClick={() => setShowGithubTokenForm((v) => !v)}
                className="px-2.5 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-[11px] font-medium text-white dark:text-black cursor-pointer transition-colors"
              >
                {github?.lifetime ? 'Switch Token' : 'Use Lifetime Token'}
              </button>
              <button
                type="button"
                onClick={handleConnectGithubPopup}
                disabled={connectingGh}
                className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
              >
                {connectingGh ? 'Waiting...' : ghActive || ghExpired ? 'OAuth Reconnect' : 'OAuth'}
              </button>
              {(ghActive || ghExpired) && (
                <button
                  type="button"
                  onClick={() => handleDisconnect('github')}
                  className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                >
                  Disconnect
                </button>
              )}
            </div>
          </div>

          {showGithubTokenForm && (
            <form
              onSubmit={handleSaveGithubToken}
              className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2"
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  value={githubTokenInput}
                  onChange={(e) => setGithubTokenInput(e.target.value)}
                  placeholder="Paste GitHub PAT (ghp_... or github_pat_...)"
                  autoComplete="off"
                  className="flex-1 px-3 py-2 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="submit"
                    disabled={savingGithubToken || !githubTokenInput.trim()}
                    className="px-3 py-2 rounded-md bg-black dark:bg-white disabled:opacity-50 text-xs font-medium text-white dark:text-black cursor-pointer"
                  >
                    {savingGithubToken ? 'Verifying...' : 'Save & Verify'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowGithubTokenForm(false);
                      setGithubTokenInput('');
                    }}
                    className="px-2.5 py-2 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <p className="text-[10.5px] text-neutral-500">
                Create a classic GitHub token with <span className="font-mono">repo</span> and{' '}
                <span className="font-mono">read:user</span> scopes set to <span className="font-medium">No expiration</span>.
                Stored securely in your private account vault and reused across all cold starts.
              </p>
            </form>
          )}

          <div className="rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-mono text-neutral-500 truncate">
              Callback: {callbackUrl}
            </span>
            <button
              type="button"
              onClick={handleCopyCallback}
              className="text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
              title="Copy callback URL"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </div>
        </div>

        {/* Vercel Token Card */}
        <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <McpIcon id="vercel" size={15} />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-2">
                  Vercel Deployment
                  <span className="text-[10px] font-mono text-neutral-500">
                    {vercel?.auth_mode === 'user_token' ? 'Personal Token' : 'VERCEL_TOKEN'}
                  </span>
                </div>
                <div className="text-[11px] flex items-center gap-1 text-neutral-600 dark:text-neutral-400">
                  {vercel?.verified && <CheckCircle2 size={11} className="text-black dark:text-white" />}
                  {vercel?.verified
                    ? vercel.account?.username
                      ? `@${vercel.account.username}${vercel.account.email ? ` · ${vercel.account.email}` : ''}`
                      : `Connected (${vercel.masked_client_id})`
                    : 'Enter your Vercel token to connect'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowVercelForm((v) => !v)}
                className="px-2.5 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-[11px] font-medium text-white dark:text-black cursor-pointer transition-colors"
              >
                {vercel?.verified ? 'Switch Token' : 'Set Token'}
              </button>
              {vercel?.auth_mode === 'user_token' ? (
                <button
                  type="button"
                  onClick={handleRemoveVercelToken}
                  className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                >
                  Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleVerifyVercel}
                  className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer"
                >
                  Verify
                </button>
              )}
            </div>
          </div>

          {showVercelForm && (
            <form onSubmit={handleSaveVercelToken} className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={vercelTokenInput}
                onChange={(e) => setVercelTokenInput(e.target.value)}
                placeholder="Paste your Vercel personal access token..."
                autoComplete="off"
                className="flex-1 px-3 py-2 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-white placeholder:text-neutral-500 focus:outline-none focus:border-black dark:focus:border-neutral-500"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="submit"
                  disabled={savingVercel || !vercelTokenInput.trim()}
                  className="px-3 py-2 rounded-md bg-black dark:bg-white disabled:opacity-50 text-xs font-medium text-white dark:text-black cursor-pointer"
                >
                  {savingVercel ? 'Verifying...' : 'Save & Verify'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowVercelForm(false);
                    setVercelTokenInput('');
                  }}
                  className="px-2.5 py-2 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Explicit PKCE Consent Section */}
        <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-black dark:text-white">Authorize Cortex MCP Client</h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Explicitly approve or deny PKCE S256 scopes before a long-lived session (1-year access + 10-year refresh) is issued.
              </p>
            </div>
            <span className="text-[11px] font-mono text-neutral-500 shrink-0">
              PKCE S256
            </span>
          </div>

          <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2.5">
            <div className="text-[10.5px] font-mono text-neutral-500">Requested MCP scopes</div>
            <div className="flex items-start gap-2.5">
              <Wrench size={14} className="text-black dark:text-white mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-medium text-black dark:text-white">Run Cortex MCP tools</div>
                <div className="text-[11px] text-neutral-500">
                  Execute /api/mcp tools across 16 external MCP integrations
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Layers size={14} className="text-black dark:text-white mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-medium text-black dark:text-white">Create & manage account apps</div>
                <div className="text-[11px] text-neutral-500">
                  Inspect, preview, and deploy web apps with verified credentials
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Terminal size={14} className="text-black dark:text-white mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-medium text-black dark:text-white">Sandboxed terminal & bundler</div>
                <div className="text-[11px] text-neutral-500">
                  Run safe workspace diagnostics and connection checks
                </div>
              </div>
            </div>
          </div>

          {pendingConsent && (
            <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-300 dark:border-neutral-700 p-3 font-mono text-[10.5px] text-neutral-700 dark:text-neutral-300 space-y-1">
              <div className="text-black dark:text-white font-medium">Pending PKCE Challenge ({pendingConsent.codeChallengeMethod})</div>
              <div className="truncate">state: {pendingConsent.state}</div>
              <div className="truncate">code_challenge: {pendingConsent.codeChallenge}</div>
            </div>
          )}

          {consentResult && (
            <div className="rounded-md px-3 py-2 text-xs border bg-neutral-100 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 text-black dark:text-white">
              {consentResult.text}
            </div>
          )}

          {isExternalOAuthRequest ? (
            <div className="space-y-2.5">
              <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-300 dark:border-neutral-700 p-3 font-mono text-[10.5px] text-neutral-700 dark:text-neutral-300 space-y-1">
                <div className="text-black dark:text-white font-medium">External MCP Client Authorization Request</div>
                <div className="truncate">client: {externalClientId}</div>
                <div className="truncate">redirect: {externalRedirectUri}</div>
                <div className="text-neutral-500">PKCE S256 Verified · 30d access / 90d refresh</div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onBack('hub')}
                  className="h-10 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-black dark:text-white text-xs font-medium cursor-pointer"
                >
                  Deny
                </button>
                <button
                  type="button"
                  onClick={handleApproveExternalOAuth}
                  disabled={approvingExternal}
                  className="h-10 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-60 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {approvingExternal ? 'Authorizing...' : 'Approve & Authorize'}
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          ) : !pendingConsent ? (
            <button
              type="button"
              onClick={handleCreateConsent}
              className="w-full h-10 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              Generate PKCE S256 Consent Request
              <ArrowRight size={14} />
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleCompleteConsent(false)}
                className="h-10 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 text-black dark:text-white text-xs font-medium cursor-pointer"
              >
                Deny
              </button>
              <button
                type="button"
                onClick={() => handleCompleteConsent(true)}
                className="h-10 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Approve & Authorize
                <ArrowRight size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
