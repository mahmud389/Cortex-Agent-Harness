import { useCallback, useEffect, useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { McpHubView } from './components/McpHubView';
import { ExploreView } from './components/ExploreView';
import { TerminalView } from './components/TerminalView';
import { LibraryView } from './components/LibraryView';
import { FilesView } from './components/FilesView';
import { HistoryView } from './components/HistoryView';
import { OAuthCenter } from './components/OAuthCenter';
import { LandingPage } from './components/LandingPage';
import { DisposableProjectView } from './components/DisposableProjectView';
import { UipcVmView } from './components/UipcVmView';
import { CortexLogo } from './components/CortexLogo';
import { OverviewDashboard } from './components/OverviewDashboard';
import { ProjectIntelView } from './components/ProjectIntelView';
import { AgentStudioView } from './components/AgentStudioView';
import { BrowserLabView } from './components/BrowserLabView';
import { InstaboxVmView } from './components/InstaboxVmView';
import { SecurityCenterView } from './components/SecurityCenterView';
import { ObservabilityView } from './components/ObservabilityView';
import { CortexStudioView } from './components/CortexStudioView';
import { AiPlaygroundView } from './components/AiPlaygroundView';
import { SkeletonShell } from './components/SkeletonShell';
import { MobileLiquidDock } from './components/MobileLiquidDock';
import { I18nProvider, LANGUAGE_OPTIONS, useI18n } from './lib/i18n';
import { useFirebaseAuth } from './context/FirebaseContext';
import { callMcpRpc, callMcpTool } from './lib/mcpClient';
import {
  getUserSecret,
  subscribeUserActivity,
  subscribeUserConnections,
  subscribeUserDisposableProjects,
  subscribeUserTokens,
  syncConnectionRecord,
} from './lib/firestoreSync';
import type {
  ActivityEvent,
  AppView,
  BearerTokenMeta,
  CatalogProviderSecretMeta,
  ChatMessage,
  CustomMcpServer,
  DisposableProject,
  EnvReadinessVar,
  GithubConnectionStatus,
  McpServerItem,
  McpToolItem,
  MemoryEntry,
  SavedAppItem,
  SavedPrompt,
  VercelConnectionStatus,
  WorkspaceFile,
} from './types/cortex';

const DEFAULT_SAVED_APPS: SavedAppItem[] = [
  {
    id: 'app_cortex_gw',
    name: 'Cortex Control Plane',
    description: 'Primary MCP gateway exposing /api/mcp with 16 external MCP integrations.',
    filesCount: 18,
    entry: 'index.html',
  },
  {
    id: 'app_pkce_auth',
    name: 'OAuth 2.1 PKCE Portal',
    description: 'Explicit S256 consent verification center for GitHub and Vercel connections.',
    filesCount: 9,
    entry: 'src/App.tsx',
  },
];

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function AppInner() {
  const { lang, setLang, t } = useI18n();
  const {
    user,
    authReady,
    signingIn,
    authError,
    workspaceAccessToken,
    signInWithGoogle,
    signOutUser,
    getFreshIdToken,
  } = useFirebaseAuth();
  const [activeView, setActiveView] = useState<AppView>(() => {
    if (window.location.pathname === '/oauth/authorize') return 'oauth';
    if (window.location.pathname === '/studio') return 'studio';
    return 'overview';
  });
  const selectView = useCallback((view: AppView) => {
    setActiveView(view);
    if (window.location.pathname.startsWith('/p/') || window.location.pathname.startsWith('/uipc/')) return;
    if (view === 'studio' && window.location.pathname !== '/studio') {
      window.history.pushState({}, '', '/studio');
    } else if (view !== 'studio' && window.location.pathname === '/studio') {
      window.history.pushState({}, '', '/');
    }
  }, []);
  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname === '/studio') {
        setActiveView('studio');
      } else if (window.location.pathname === '/oauth/authorize') {
        setActiveView('oauth');
      } else if (!window.location.pathname.startsWith('/p/') && !window.location.pathname.startsWith('/uipc/')) {
        setActiveView((prev) => (prev === 'studio' || prev === 'oauth' ? 'overview' : prev));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [isDark, setIsDark] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Server-backed MCP & auth state
  const [mcps, setMcps] = useState<McpServerItem[]>([]);
  const [customMcps, setCustomMcps] = useState<CustomMcpServer[]>([]);
  const [disposableProjects, setDisposableProjects] = useState<DisposableProject[]>([]);
  const firestoreProjectsRef = useRef<DisposableProject[]>([]);
  const apiProjectsRef = useRef<DisposableProject[]>([]);
  const mergeDisposableProjects = useCallback(() => {
    const byId = new Map<string, DisposableProject>();
    for (const p of apiProjectsRef.current) byId.set(p.id, p);
    for (const p of firestoreProjectsRef.current) byId.set(p.id, p);
    setDisposableProjects(
      Array.from(byId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }, []);
  const [tools, setTools] = useState<McpToolItem[]>([]);
  const [github, setGithub] = useState<GithubConnectionStatus | null>(null);
  const [vercel, setVercel] = useState<VercelConnectionStatus | null>(null);
  const [catalogSecrets, setCatalogSecrets] = useState<Record<string, CatalogProviderSecretMeta>>({});
  const [envVars, setEnvVars] = useState<EnvReadinessVar[]>([]);
  const [tokens, setTokens] = useState<BearerTokenMeta[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [sandboxProject, setSandboxProject] = useState<DisposableProject | null>(null);

  const sharedProjectId = window.location.pathname.startsWith('/p/')
    ? decodeURIComponent(window.location.pathname.slice(3).replace(/\/+$/, ''))
    : '';
  const uipcSessionId = window.location.pathname.startsWith('/uipc/')
    ? decodeURIComponent(window.location.pathname.slice(6).replace(/\/+$/, '').split('/')[0] || '')
    : '';

  // Workspace local state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [files, setFiles] = useState<WorkspaceFile[]>(() =>
    loadLocal('cortex_workspace_files', []),
  );
  const [memories, setMemories] = useState<MemoryEntry[]>(() =>
    loadLocal('cortex_memories', []),
  );
  const [prompts, setPrompts] = useState<SavedPrompt[]>(() =>
    loadLocal('cortex_prompts', []),
  );

  const userName = user?.displayName || 'Cortex User';
  const userEmail = user?.email || '';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem('cortex_workspace_files', JSON.stringify(files));
  }, [files]);

  useEffect(() => {
    localStorage.setItem('cortex_memories', JSON.stringify(memories));
  }, [memories]);

  useEffect(() => {
    localStorage.setItem('cortex_prompts', JSON.stringify(prompts));
  }, [prompts]);

  const syncConnectionToFirestore = useCallback(
    async (
      provider: string,
      authMethod: 'pkce' | 'client_id' | 'firebase' | 'token',
      verified: boolean,
      accountLabel?: string,
      scopes?: string[],
      maskedHint?: string,
    ) => {
      if (!user) return;
      await syncConnectionRecord(user.uid, provider, {
        authMethod,
        verified,
        accountLabel,
        maskedHint,
        scopes,
      });
    },
    [user],
  );

  // Real-time Firebase Firestore subscriptions so connections, tokens, and AI agent activity stay live-synced
  useEffect(() => {
    if (!user) return;
    const unsubConns = subscribeUserConnections(user.uid, (map) => {
      const gh = map['github'];
      if (gh) {
        setGithub((prev) =>
          prev?.verified
            ? prev
            : {
                connected: gh.verified,
                verified: gh.verified,
                auth_method: gh.authMethod,
                pkce_verified: gh.authMethod === 'pkce' && gh.verified,
                scopes: gh.scopes || [],
                client_id_configured: prev?.client_id_configured ?? true,
                redirect_uri: prev?.redirect_uri ?? `${window.location.origin}/auth/callback`,
                account: gh.accountLabel,
              },
        );
      }
      const vc = map['vercel'];
      if (vc) {
        setVercel((prev) =>
          prev?.verified
            ? prev
            : {
                connected: vc.verified,
                verified: vc.verified,
                client_id_env_var: 'VERCEL_CLIENT_ID',
                client_id_present: prev?.client_id_present ?? false,
                client_id_format_valid: prev?.client_id_format_valid ?? false,
                client_id_matched: prev?.client_id_matched ?? true,
                masked_client_id: vc.maskedHint || vc.accountLabel || null,
                token_configured: vc.verified,
                auth_mode: vc.authMethod === 'token' ? 'user_token' : 'token',
                account: vc.accountLabel
                  ? { username: vc.accountLabel, email: null, name: null }
                  : null,
              },
        );
      }
    });

    const unsubTokens = subscribeUserTokens(user.uid, (syncedTokens) => {
      if (syncedTokens.length > 0) {
        setTokens((prev) => {
          const seen = new Set(syncedTokens.map((t) => t.id));
          return [...syncedTokens, ...prev.filter((t) => !seen.has(t.id))];
        });
      }
    });

    const unsubActivity = subscribeUserActivity(user.uid, (syncedEvents) => {
      if (syncedEvents.length > 0) {
        setEvents((prev) => {
          const seen = new Set(syncedEvents.map((e) => e.id));
          return [...syncedEvents, ...prev.filter((e) => !seen.has(e.id))].slice(0, 100);
        });
      }
    });

    const unsubProjects = subscribeUserDisposableProjects(user.uid, (syncedProjects) => {
      firestoreProjectsRef.current = syncedProjects;
      mergeDisposableProjects();
    });

    return () => {
      unsubConns();
      unsubTokens();
      unsubActivity();
      unsubProjects();
    };
  }, [user, mergeDisposableProjects]);

  const refreshServerState = useCallback(async () => {
    try {
      const fbToken = await getFreshIdToken();
      const authHeaders: Record<string, string> = fbToken
        ? { Authorization: `Bearer ${fbToken}` }
        : {};
      const [mcpRes, toolsRes, connRes, envRes, tokRes, histRes, customRes, projRes] = await Promise.all([
        callMcpTool<{ mcps: McpServerItem[] }>('cortex.list_external_mcps', {}),
        callMcpRpc<{ tools: McpToolItem[] }>('tools/list'),
        fetch('/api/connections', { credentials: 'include', headers: authHeaders }).then((r) => r.json()),
        fetch('/api/env/readiness').then((r) => r.json()),
        fetch('/api/tokens').then((r) => r.json()),
        fetch('/api/history').then((r) => r.json()),
        fetch('/api/custom-mcps', { headers: authHeaders }).then((r) => r.json()).catch(() => ({ custom_mcps: [] })),
        fetch('/api/projects', { headers: authHeaders }).then((r) => r.json()).catch(() => ({ projects: [] })),
      ]);

      if (mcpRes.data?.mcps) setMcps(mcpRes.data.mcps);
      if (Array.isArray(customRes?.custom_mcps)) setCustomMcps(customRes.custom_mcps);
      if (Array.isArray(projRes?.projects)) {
        apiProjectsRef.current = projRes.projects as DisposableProject[];
        mergeDisposableProjects();
      }
      if (toolsRes.result?.tools) setTools(toolsRes.result.tools);
      if (connRes?.github) {
        const ghRes = connRes.github as GithubConnectionStatus;
        setGithub(ghRes);
        if (ghRes.verified && !ghRes.token_expired) {
          void syncConnectionToFirestore(
            'github',
            ghRes.auth_mode === 'pat' || ghRes.auth_mode === 'env' ? 'token' : 'pkce',
            true,
            ghRes.account,
            ghRes.scopes,
          );
        } else if (user && fbToken) {
          // Auto-hydrate persisted lifetime GitHub token from owner-only Firestore secrets across cold starts
          const savedGhToken = await getUserSecret(user.uid, 'github');
          if (savedGhToken && !savedGhToken.startsWith('gh_oauth:')) {
            const hydrateResp = await fetch('/api/connections/github/token', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${fbToken}`,
              },
              body: JSON.stringify({ token: savedGhToken }),
            });
            if (hydrateResp.ok) {
              const hydrated = (await hydrateResp.json()) as { github?: GithubConnectionStatus };
              if (hydrated.github) {
                setGithub(hydrated.github);
                if (hydrated.github.verified && !hydrated.github.token_expired) {
                  void syncConnectionToFirestore(
                    'github',
                    hydrated.github.auth_mode === 'pat' ? 'token' : 'pkce',
                    true,
                    hydrated.github.account,
                    hydrated.github.scopes,
                  );
                }
              }
            }
          } else if (ghRes.token_expired) {
            void syncConnectionToFirestore('github', 'pkce', false, ghRes.account, ghRes.scopes);
          }
        }
      }
      if (connRes?.vercel) {
        setVercel(connRes.vercel);
        if (connRes.vercel.verified) {
          void syncConnectionToFirestore(
            'vercel',
            connRes.vercel.auth_mode === 'user_token' ? 'token' : 'client_id',
            true,
            connRes.vercel.account?.username || connRes.vercel.masked_client_id || 'VERCEL_TOKEN',
            undefined,
            connRes.vercel.masked_client_id || undefined,
          );
        } else if (user && fbToken) {
          // Auto-hydrate persisted Vercel token from owner-only Firestore secrets across cold starts
          const savedToken = await getUserSecret(user.uid, 'vercel');
          if (savedToken) {
            const hydrateResp = await fetch('/api/connections/vercel/token', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${fbToken}`,
              },
              body: JSON.stringify({ token: savedToken }),
            });
            if (hydrateResp.ok) {
              const hydrated = (await hydrateResp.json()) as { vercel?: VercelConnectionStatus };
              if (hydrated.vercel) setVercel(hydrated.vercel);
            }
          }
        }
      }
      if (connRes?.catalog_secrets && typeof connRes.catalog_secrets === 'object') {
        const secretsMap = { ...(connRes.catalog_secrets as Record<string, CatalogProviderSecretMeta>) };
        setCatalogSecrets(secretsMap);
        if (!secretsMap['instabox']?.configured && user && fbToken) {
          const savedInstaboxKey = await getUserSecret(user.uid, 'instabox');
          if (savedInstaboxKey) {
            const hydrateRes = await fetch('/api/connections/providers/instabox', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${fbToken}`,
              },
              body: JSON.stringify({ token: savedInstaboxKey }),
            });
            if (hydrateRes.ok) {
              const hydrated = (await hydrateRes.json()) as {
                providers?: Record<string, CatalogProviderSecretMeta>;
              };
              if (hydrated.providers) setCatalogSecrets(hydrated.providers);
            }
          }
        }
      }
      if (envRes?.variables) setEnvVars(envRes.variables);
      if (tokRes?.tokens) setTokens(tokRes.tokens);
      if (histRes?.events) setEvents(histRes.events);
    } catch (err) {
      console.error('Failed to sync Cortex control plane:', err);
    }
  }, [getFreshIdToken, mergeDisposableProjects, syncConnectionToFirestore, user, workspaceAccessToken]);

  useEffect(() => {
    refreshServerState();
  }, [refreshServerState]);

  const handleSaveFile = (path: string, content: string) => {
    setFiles((prev) => {
      const idx = prev.findIndex((f) => f.path === path);
      const updated: WorkspaceFile = { path, content, updatedAt: new Date().toISOString() };
      if (idx === -1) return [...prev, updated];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  };

  const handleDeleteFile = (path: string) => {
    setFiles((prev) => prev.filter((f) => f.path !== path));
  };

  const handleGoogleSignIn = async (targetView: AppView = 'overview') => {
    const signedInUser = await signInWithGoogle();
    if (signedInUser) {
      setActiveView(targetView);
      void refreshServerState();
    }
  };

  // Public UIPC VM embed links (/uipc/:id?t=...) work directly in chat iframes without sign-in
  if (uipcSessionId) {
    return (
      <UipcVmView
        sessionId={uipcSessionId}
        onGoHome={() => {
          window.history.pushState({}, '', '/');
          setActiveView('hub');
        }}
      />
    );
  }

  // Public disposable project links (/p/:id) work directly without requiring sign-in
  if (sharedProjectId) {
    return (
      <DisposableProjectView
        projectId={sharedProjectId}
        onGoHome={() => {
          window.history.pushState({}, '', '/');
          setActiveView('hub');
        }}
      />
    );
  }

  // Render structured shimmer skeleton shell before Firebase auth resolves
  if (!authReady) {
    return <SkeletonShell />;
  }

  // Unsigned users ONLY see the public Landing Page
  if (!user || activeView === 'landing') {
    return (
      <LandingPage
        mcps={mcps}
        onSignInWithGoogle={handleGoogleSignIn}
        signingIn={signingIn}
        authError={authError}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
      />
    );
  }

  if (activeView === 'oauth') {
    return (
      <OAuthCenter
        github={github}
        vercel={vercel}
        onBack={(v) => selectView(v)}
        onRefresh={refreshServerState}
        onGithubVerified={setGithub}
        userName={userName}
        userEmail={userEmail}
      />
    );
  }

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-white dark:bg-black text-black dark:text-[#ededed]">
      <Sidebar
        activeView={activeView}
        onSelectView={selectView}
        onNewChat={() => {
          setActiveView('playground');
        }}
        onSignOut={() => {
          void signOutUser();
          setActiveView('landing');
        }}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        userName={userName}
        userEmail={userEmail}
      />

      <div className="flex-1 flex flex-col min-w-0 h-dvh overflow-hidden">
        {/* Compact Mobile Header Bar (<= 44px to maximize viewport room) */}
        <div className="md:hidden h-10 px-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa]/90 dark:bg-[#0a0a0a]/90 backdrop-blur-md flex items-center justify-between shrink-0 z-30">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-900 cursor-pointer"
            aria-label="Open navigation menu"
          >
            <Menu size={17} />
          </button>
          <CortexLogo size="xs" variant="lockup" />
          <button
            type="button"
            onClick={() => {
              const order = LANGUAGE_OPTIONS.map((l) => l.code);
              const next = order[(order.indexOf(lang) + 1) % order.length];
              setLang(next);
            }}
            className="h-6.5 px-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-[10.5px] font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer whitespace-nowrap"
            aria-label={t('nav.language')}
          >
            {lang === 'en' ? 'EN' : lang === 'bn' ? 'বাংলা' : 'ES'}
          </button>
        </div>

        <div className="flex-1 flex min-h-0 overflow-hidden pb-[calc(60px+env(safe-area-inset-bottom))] md:pb-0">

      {activeView === 'overview' && (
        <OverviewDashboard
          onNavigate={selectView}
          getFreshIdToken={getFreshIdToken}
        />
      )}

      {activeView === 'playground' && (
        <AiPlaygroundView
          getFreshIdToken={getFreshIdToken}
          totalTools={tools.length}
        />
      )}

      {activeView === 'intelligence' && (
        <ProjectIntelView getFreshIdToken={getFreshIdToken} />
      )}

      {activeView === 'agents' && (
        <AgentStudioView getFreshIdToken={getFreshIdToken} />
      )}

      {activeView === 'browser' && <BrowserLabView />}

      {activeView === 'vm' && (
        <InstaboxVmView getFreshIdToken={getFreshIdToken} onNavigate={selectView} />
      )}

      {activeView === 'studio' && (
        <CortexStudioView
          getFreshIdToken={getFreshIdToken}
          onNavigate={selectView}
          userEmail={userEmail}
        />
      )}

      {activeView === 'security' && <SecurityCenterView />}

      {activeView === 'observability' && <ObservabilityView />}

      {activeView === 'chat' && (
        <ChatView
          messages={messages}
          onAddMessage={(m) => setMessages((prev) => [...prev, m])}
          onNavigate={selectView}
          mcpCount={mcps.length || 16}
          memoryCount={memories.length}
          filesCount={files.length}
          userName={userName}
          onRefreshData={refreshServerState}
        />
      )}

      {activeView === 'hub' && (
        <McpHubView
          mcps={mcps}
          customMcps={customMcps}
          disposableProjects={disposableProjects}
          github={github}
          vercel={vercel}
          catalogSecrets={catalogSecrets}
          envVars={envVars}
          tokens={tokens}
          savedApps={DEFAULT_SAVED_APPS}
          onNavigate={selectView}
          onOpenInSandbox={(project) => {
            setSandboxProject(project);
            setActiveView('terminal');
          }}
          onRefresh={refreshServerState}
          onSignOut={() => {
            void signOutUser();
            setActiveView('landing');
          }}
          userName={userName}
          userEmail={userEmail}
          totalTools={tools.length}
        />
      )}

      {activeView === 'explore' && (
        <ExploreView tools={tools} onRefresh={refreshServerState} />
      )}

      {activeView === 'terminal' && (
        <TerminalView
          files={files}
          disposableProjects={disposableProjects}
          initialProject={sandboxProject}
          onClearInitialProject={() => setSandboxProject(null)}
          onRefresh={refreshServerState}
        />
      )}

      {activeView === 'library' && (
        <LibraryView
          memories={memories}
          prompts={prompts}
          onAddMemory={(entry) =>
            setMemories((prev) => [
              { id: `mem_${Date.now()}`, createdAt: new Date().toISOString(), ...entry },
              ...prev,
            ])
          }
          onDeleteMemory={(id) => setMemories((prev) => prev.filter((m) => m.id !== id))}
          onAddPrompt={(prompt) =>
            setPrompts((prev) => [{ id: `prm_${Date.now()}`, ...prompt }, ...prev])
          }
          onDeletePrompt={(id) => setPrompts((prev) => prev.filter((p) => p.id !== id))}
          onLaunchPrompt={(text) => {
            setMessages([
              {
                id: `u_${Date.now()}`,
                role: 'user',
                content: text,
                timestamp: new Date().toISOString(),
              },
            ]);
            setActiveView('chat');
          }}
        />
      )}

      {activeView === 'files' && (
        <FilesView
          files={files}
          onSaveFile={handleSaveFile}
          onDeleteFile={handleDeleteFile}
        />
      )}

      {activeView === 'history' && (
        <HistoryView
          events={events}
          envVars={envVars}
          vercel={vercel}
          onRefresh={refreshServerState}
        />
      )}
        </div>
      </div>

      <MobileLiquidDock
        activeView={activeView}
        onSelectView={selectView}
        onOpenMenu={() => setMobileMenuOpen(true)}
      />
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppInner />
    </I18nProvider>
  );
}
