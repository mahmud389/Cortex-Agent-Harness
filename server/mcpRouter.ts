import {
  CORTEX_PLATFORM_TOOLS,
  EXTERNAL_MCPS,
  GATEWAY_TOOL_DEFINITIONS,
  PRIMARY_MCPS,
} from './registry.ts';
import {
  completePkceConsent,
  createPkceConsentRequest,
  getAppUrl,
  getEnvReadiness,
  getGithubAccessToken,
  getUserGithubTokenEntry,
  getUserVercelToken,
  recordActivityEvent,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
  type PkceAccessTokenClaims,
} from './oauthHelpers.ts';
import { getFirebaseProjectId, type VerifiedFirebaseUser } from './firebaseAuth.ts';
import {
  addCustomMcp,
  createDisposableProject,
  deleteDisposableProject,
  findCustomMcpBySlug,
  getCatalogProviderSecret,
  getDisposableProject,
  isProjectRevoked,
  listCustomMcps,
  listCustomMcpsRaw,
  listDisposableProjects,
  removeCustomMcp,
  revokeDisposableProject,
  sanitizeCustomMcp,
  searchDisposableProjects,
  updateCustomMcp,
  updateDisposableProjectFile,
  upsertDisposableProject,
  type CustomMcpAuthMode,
} from './cortexStore.ts';
import {
  guessNameFromUrl,
  invokeCustomMcpTool,
  normalizeMcpUrl,
  probeCustomMcpAuth,
  syncRemoteMcp,
} from './customMcpClient.ts';
import {
  firestoreCreateUserProject,
  firestoreDeleteUserProject,
  firestoreGetDisposableProject,
  firestoreGetUserCollectionSummary,
  firestoreListUserProjects,
  getFirestoreTargetInfo,
} from './firestoreRest.ts';
import {
  extractSealedTokenFromUrlOrValue,
  sealDisposableProject,
  unsealDisposableProject,
} from './projectSeal.ts';
import {
  analyzeSandboxMedia,
  attachProjectToSandbox,
  collectSandboxFilesForProject,
  ensureSandboxSession,
  getSandboxCapabilities,
  listSandboxFiles,
  readSandboxFile,
  runSandboxCommand,
  runSandboxNode,
  runSandboxPython,
  writeSandboxFile,
} from './sandboxEngine.ts';
import {
  isVmSandboxAvailable,
  vmAnalyzeSandboxMedia,
  vmAttachProjectToSandbox,
  vmCollectSandboxFilesForProject,
  vmEnsureSandboxSession,
  vmGetSandboxCapabilities,
  vmListSandboxFiles,
  vmReadSandboxFile,
  vmRunSandboxCommand,
  vmRunSandboxNode,
  vmRunSandboxPython,
  vmWriteSandboxFile,
} from './vmSandbox.ts';
import { handlePlatformTool } from './platformHandlers.ts';
import {
  buildGithubHeaders,
  getGithubReauthUrl,
  githubApiFetch,
  hydrateGithubSecretFromFirestore,
} from './githubAuth.ts';
import {
  discoverToolsV4,
  getObservabilitySnapshot,
  recordExecutionSpan,
} from './cortex4Core.ts';
import { runProjectIntelligenceScan, runSecurityReport } from './cortex4Intel.ts';
import {
  VM_EXPOSURE_CLIENT_NOTICE,
  buildVmAccessRequiredPayload,
  captureInstaboxScreenshot,
  controlInstaboxDesktop,
  controlInstaboxLifecycle,
  createInstaboxDesktopStream,
  execInInstabox,
  exposeInstaboxDirectVm,
  getInstaboxMachine,
  getInstaboxMetrics,
  getInstaboxProcesses,
  getInstaboxTerminalJobStatus,
  hydrateInstaboxSecretFromFirestore,
  listInstaboxMachines,
  listInstaboxPorts,
  listInstaboxTerminalJobs,
  publishInstaboxPort,
  readInstaboxPath,
  registerInstaboxUserEmail,
  resolveInstaboxConfig,
  runInstaboxActionAndVerify,
  runInstaboxBrowserAction,
  runInstaboxComputerAction,
  startInstaboxTerminalJob,
  stopInstaboxTerminalJob,
  writeInstaboxFile,
  type InstaboxComputerAction,
} from './instaboxClient.ts';
import {
  UIPC_VM_INSTRUCTIONS,
  buildUipcLinks,
  closeUipcSession,
  createUipcSession,
  getUipcSession,
  listUipcSessions,
  recordUipcEvent,
  serializeUipcSessionPublic,
} from './uipcVmStore.ts';
import { executeStudioMcpTool, STUDIO_TOOL_NAMES } from './studioMcpTools.ts';
import {
  normalizeSafeImageMime,
  storeMcpMediaImage,
  type MediaVmFallback,
} from './mcpMediaStore.ts';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpCallContext {
  source: string;
  firebaseUser?: VerifiedFirebaseUser | null;
  bearerTokenLabel?: string | null;
  pkceClaims?: PkceAccessTokenClaims | null;
  cookieSessionId?: string | null;
  baseUrl?: string;
  firebaseIdToken?: string | null;
  googleAccessToken?: string | null;
  _dispatchDepth?: number;
}

const KNOWN_ALIAS_TO_TOOL: Record<string, string> = {
  create_app: 'cortex.create_project',
  create_project: 'cortex.create_project',
  list_apps: 'cortex.list_projects',
  list_account_apps: 'cortex.list_projects',
  list_projects: 'cortex.list_projects',
  read_app: 'cortex.get_project',
  read_account_app: 'get_project',
  get_project: 'get_project',
  export_project: 'export_project',
  patch_account_app_file: 'write_project_file',
  write_project_file: 'write_project_file',
  delete_project: 'cortex.delete_project',
  revoke_project: 'cortex.revoke_project',
  search_projects: 'cortex.search_projects',
  sandbox_capabilities: 'cortex.sandbox_capabilities',
  sandbox_run_node: 'cortex.sandbox_run_node',
  sandbox_run_python: 'cortex.sandbox_run_python',
  sandbox_exec: 'cortex.sandbox_exec',
  sandbox_write_file: 'cortex.sandbox_write_file',
  sandbox_list_files: 'cortex.sandbox_list_files',
  sandbox_read_file: 'cortex.sandbox_read_file',
  sandbox_analyze_media: 'cortex.sandbox_analyze_media',
  sandbox_attach_project: 'cortex.sandbox_attach_project',
  sandbox_export_project: 'cortex.sandbox_export_project',
  run_sandbox_terminal: 'run_sandbox_terminal',
  list_repos: 'github.list_repos',
  verify_pkce_connection: 'github.verify_pkce_connection',
  push_files: 'github.push_files',
  create_repo: 'github.create_repo',
  verify_client_id_connection: 'vercel.verify_client_id_connection',
  deploy_project: 'vercel.deploy_project',
  'instabox.list_machines': 'vm_list_machines',
  'instabox.get_machine': 'vm_get_status',
  'instabox.lifecycle': 'vm_lifecycle',
  'instabox.exec': 'vm_exec',
  'instabox.list_files': 'vm_list_files',
  'instabox.read_file': 'vm_read_file',
  'instabox.write_file': 'vm_write_file',
  'instabox.desktop': 'vm_desktop_control',
  'instabox.desktop_stream': 'vm_desktop_stream',
  'instabox.expose_direct': 'vm_expose_direct',
  'instabox.screenshot': 'vm_screenshot',
  'instabox.computer_action': 'vm_computer_action',
  'instabox.act_and_verify': 'vm_computer_act_and_verify',
  'instabox.browser_action': 'vm_browser_action',
  'instabox.browser_search': 'vm_browser_search',
  'instabox.terminal_start': 'vm_terminal_start',
  'instabox.terminal_status': 'vm_terminal_status',
  'instabox.terminal_list': 'vm_terminal_list',
  'instabox.terminal_stop': 'vm_terminal_stop',
  'instabox.processes': 'vm_list_processes',
  'instabox.metrics': 'vm_get_metrics',
  'instabox.ports': 'vm_manage_ports',
  'uipc_vm.create_session': 'uipc_vm',
  'uipc_vm.start': 'uipc_vm',
  'uipc_vm.open': 'uipc_vm',
  'uipc_vm.get_session': 'uipc_vm',
  'uipc_vm.status': 'uipc_vm',
  'uipc_vm.push_event': 'uipc_vm',
  'uipc_vm.announce': 'uipc_vm',
  'uipc_vm.screenshot': 'uipc_vm',
  'uipc_vm.list': 'uipc_vm',
  'uipc_vm.close_session': 'uipc_vm',
  'uipc_vm.instructions': 'uipc_vm',
};

function resolveDispatchTarget(mcpId: string, rawTool: string): string | null {
  const tool = rawTool.trim();
  if (!tool) return null;
  if (tool === 'cortex.invoke_external_mcp' || tool === 'invoke_external_mcp') return null;

  const gatewayNames = new Set(GATEWAY_TOOL_DEFINITIONS.map((t) => t.name));
  const platformNames = new Set(CORTEX_PLATFORM_TOOLS.map((t) => t.name));
  const isCallable = (name: string) =>
    name !== 'cortex.invoke_external_mcp' &&
    (gatewayNames.has(name) || platformNames.has(name) || Boolean(KNOWN_ALIAS_TO_TOOL[name]));

  const candidates: string[] = [];
  if (tool === 'cortex.create_project' || tool === 'cortex.list_projects' || tool === 'cortex.get_project' || tool === 'cortex.write_project_file') {
    // Map normalized cortex.* names to actual switch cases
    candidates.push(tool.replace(/^cortex\./, ''));
  }
  candidates.push(tool);
  if (KNOWN_ALIAS_TO_TOOL[tool]) {
    const mapped = KNOWN_ALIAS_TO_TOOL[tool];
    candidates.push(mapped);
    if (mapped.startsWith('cortex.') && !gatewayNames.has(mapped)) {
      candidates.push(mapped.replace(/^cortex\./, ''));
    }
  }
  if (mcpId === 'cortex' && !tool.startsWith('cortex.')) {
    candidates.push(`cortex.${tool}`);
  }
  if (mcpId === 'github' && !tool.startsWith('github.')) {
    candidates.push(`github.${tool}`);
  }
  if (mcpId === 'vercel' && !tool.startsWith('vercel.')) {
    candidates.push(`vercel.${tool}`);
  }
  if (mcpId === 'terminal') {
    if (tool === 'exec' || tool === 'run' || tool === 'run_command' || tool === 'terminal.exec') {
      candidates.push('cortex.sandbox_exec');
    } else if (tool === 'node' || tool === 'run_node' || tool === 'terminal.node') {
      candidates.push('cortex.sandbox_run_node');
    } else if (tool === 'python' || tool === 'run_python' || tool === 'terminal.python') {
      candidates.push('cortex.sandbox_run_python');
    }
  }
  if (mcpId === 'filesystem') {
    if (tool === 'list_files' || tool === 'fs.list_files') candidates.push('cortex.sandbox_list_files');
    if (tool === 'read_file' || tool === 'fs.read_file') candidates.push('cortex.sandbox_read_file');
    if (tool === 'write_file' || tool === 'fs.write_file') candidates.push('cortex.sandbox_write_file');
  }
  if (mcpId === 'instabox') {
    if (!tool.startsWith('vm_')) candidates.push(`vm_${tool.replace(/^vm\./, '').replace(/^instabox\./, '')}`);
  }
  if (mcpId === 'cortex_studio') {
    const normalized = tool.startsWith('studio.') ? `studio_${tool.slice('studio.'.length)}` : tool.startsWith('studio_') ? tool : `studio_${tool}`;
    if (STUDIO_TOOL_NAMES.has(normalized)) return normalized;
  }

  for (const cand of candidates) {
    if (cand === 'cortex.get_project') continue; // switch uses get_project / read_account_app / export_project
    if (isCallable(cand)) return cand;
  }
  return null;
}

function resolveBaseUrl(ctx: McpCallContext): string {
  return (ctx.baseUrl || getAppUrl()).replace(/\/+$/, '');
}

export function getAllMcpTools(ctx?: McpCallContext) {
  const gateway = GATEWAY_TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: {
      module: t.module,
      permission: t.permission,
      mutating: t.mutating,
      requiresApproval: t.requiresApproval,
    },
  }));

  const platform = CORTEX_PLATFORM_TOOLS.map((t) => ({
    name: t.name,
    description: `Cortex platform tool (${t.module}) — permission: ${t.permission}`,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: true,
    },
    annotations: {
      module: t.module,
      permission: t.permission,
      mutating: t.mutating,
      requiresApproval: t.requiresApproval,
    },
  }));

  const customTools = listCustomMcpsRaw(ctx?.firebaseUser?.uid ?? null).flatMap((m) =>
    (m.tools ?? []).map((t) => ({
      name: `custom.${m.slug}.${t.name}`,
      description: `[${m.name}] ${t.description || t.name}`,
      inputSchema:
        t.inputSchema && typeof t.inputSchema === 'object'
          ? t.inputSchema
          : { type: 'object', properties: {}, additionalProperties: true },
      annotations: {
        module: `custom:${m.slug}`,
        permission: 'external_mcp',
        mutating: false,
        requiresApproval: false,
        customMcpId: m.id,
        customMcpName: m.name,
        remoteToolName: t.name,
      },
    })),
  );

  return [...gateway, ...platform, ...customTools];
}

function resolveGithubToken(ctx: McpCallContext): string | null {
  const userEntry = getUserGithubTokenEntry(ctx.firebaseUser?.uid);
  if (userEntry?.token) return userEntry.token;
  return ctx.pkceClaims?.githubToken || getGithubAccessToken(ctx.firebaseUser?.uid) || null;
}

function resolveVercelToken(ctx: McpCallContext): string | null {
  return ctx.pkceClaims?.vercelToken || getUserVercelToken(ctx.firebaseUser?.uid) || null;
}

function resolveGithubStatus(ctx: McpCallContext) {
  const base = verifyGithubPkceConnection(ctx.firebaseUser?.uid);
  const hasLiveToken = Boolean(resolveGithubToken(ctx));
  if (base.verified) {
    return { ...base, live_token_available: hasLiveToken };
  }
  if (ctx.pkceClaims?.githubLogin) {
    return {
      ...base,
      connected: true,
      verified: true,
      auth_method: 'pkce',
      pkce_verified: true,
      scopes: ctx.pkceClaims.scopes?.length ? ctx.pkceClaims.scopes : ['read:user', 'repo'],
      account: ctx.pkceClaims.githubLogin,
      live_token_available: hasLiveToken,
      reason: undefined,
    };
  }
  return { ...base, live_token_available: hasLiveToken };
}

function resolveVercelStatus(ctx: McpCallContext, expectedClientId?: string) {
  const base = verifyVercelClientIdConnection(expectedClientId, ctx.firebaseUser?.uid);
  const hasLiveToken = Boolean(resolveVercelToken(ctx));
  if (base.verified) {
    return {
      ...base,
      token_configured: hasLiveToken || base.token_configured,
      client_id_required: false,
      client_id_format_valid: true,
      client_id_matched: true,
    };
  }
  if (ctx.pkceClaims?.vercelUsername || hasLiveToken) {
    return {
      ...base,
      connected: true,
      verified: true,
      token_configured: hasLiveToken,
      auth_mode: 'user_token' as const,
      client_id_required: false,
      client_id_format_valid: true,
      client_id_matched: true,
      masked_client_id: base.masked_client_id || (ctx.pkceClaims?.vercelUsername ? `pkce:${ctx.pkceClaims.vercelUsername}` : 'token:active'),
      account: {
        username: ctx.pkceClaims?.vercelUsername || null,
        email: ctx.pkceClaims?.email ?? null,
        name: null,
      },
      reason: undefined,
    };
  }
  return base;
}

function getEnrichedExternalMcps(onlyPrimary = false, ctx: McpCallContext = { source: 'mcp-client' }) {
  const gh = resolveGithubStatus(ctx);
  const vc = resolveVercelStatus(ctx);
  const ownerUid = ctx.firebaseUser?.uid ?? null;
  const ownerEmail = ctx.firebaseUser?.email ?? null;
  registerInstaboxUserEmail(ownerUid, ownerEmail);
  const hasGoogleWorkspace = Boolean(ctx.googleAccessToken);

  const builtIn = EXTERNAL_MCPS.filter((m) => (onlyPrimary ? m.isPrimary : true)).map((m) => {
    let connectionStatus: 'connected' | 'requires_auth' | 'ready' = 'ready';
    let userSecretConfigured = false;
    let extraMeta: Record<string, unknown> = {};
    if (m.id === 'github') {
      connectionStatus = gh.verified || gh.live_token_available ? 'connected' : 'requires_auth';
    } else if (m.id === 'vercel') {
      connectionStatus = vc.verified ? 'connected' : 'requires_auth';
    } else if (m.id === 'cortex') {
      connectionStatus = 'connected';
    } else if (m.id === 'google_gmail' || m.id === 'google_drive') {
      connectionStatus = hasGoogleWorkspace ? 'connected' : 'requires_auth';
    } else if (m.id === 'firebase') {
      connectionStatus = ownerUid ? 'connected' : 'requires_auth';
    } else if (m.id === 'instabox' || m.id === 'cortex_studio' || m.id === 'uipc_vm') {
      const ibxCfg = resolveInstaboxConfig(ownerUid, ownerEmail);
      userSecretConfigured = ibxCfg.configured;
      connectionStatus = ibxCfg.configured ? 'connected' : 'requires_auth';
      if (!ibxCfg.configured) {
        extraMeta = {
          requiresPersonalKey: true,
          restrictedPrivateVm: ibxCfg.restrictedPrivateVm,
          clientInstruction: ibxCfg.reason,
        };
      }
    } else if (m.authMode === 'bearer_token') {
      userSecretConfigured = Boolean(getCatalogProviderSecret(ownerUid, m.id));
      const envConfigured = Boolean(m.envVarKey && process.env[m.envVarKey]?.trim());
      connectionStatus = userSecretConfigured || envConfigured ? 'connected' : 'requires_auth';
    } else if (m.envVarKey && !process.env[m.envVarKey]?.trim()) {
      connectionStatus = 'requires_auth';
    }

    return {
      ...m,
      status: connectionStatus,
      env_configured:
        m.id === 'instabox' || m.id === 'cortex_studio' || m.id === 'uipc_vm'
          ? userSecretConfigured
          : userSecretConfigured || (m.envVarKey ? Boolean(process.env[m.envVarKey]?.trim()) : true),
      ...extraMeta,
    };
  });

  if (onlyPrimary) return builtIn;

  const customItems = listCustomMcpsRaw(ownerUid).map((m) => ({
    id: `custom:${m.id}`,
    custom_mcp_id: m.id,
    name: m.name,
    shortName: m.name.slice(0, 18),
    category: 'Custom MCP' as const,
    authMode: `custom_${m.authMode}` as const,
    isPrimary: false,
    description: m.description || `Remote MCP endpoint at ${m.url}`,
    namespace: `custom.${m.slug}.*`,
    sampleTools: (m.tools ?? []).slice(0, 6).map((t) => `custom.${m.slug}.${t.name}`),
    url: m.url,
    tool_count: (m.tools ?? []).length,
    status: m.status,
    env_configured: m.status === 'connected',
  }));

  return [...builtIn, ...customItems];
}

export async function executeMcpToolCall(
  name: string,
  args: Record<string, unknown> = {},
  context: McpCallContext | string = 'mcp-client',
): Promise<{ ok: boolean; isError?: boolean; data: Record<string, unknown> }> {
  const ctx: McpCallContext = typeof context === 'string' ? { source: context } : context;
  const started = Date.now();
  const finish = (
    ok: boolean,
    data: Record<string, unknown>,
    summary: string,
    status: 'ok' | 'warning' | 'error' = ok ? 'ok' : 'error',
  ) => {
    const durationMs = Math.max(1, Date.now() - started);
    const sourceLabel = ctx.firebaseUser?.email || ctx.bearerTokenLabel || ctx.source;
    recordActivityEvent({
      source: sourceLabel,
      tool: name,
      status,
      summary,
      durationMs,
    });
    recordExecutionSpan({
      tool: name,
      source: sourceLabel,
      ok,
      durationMs,
      errorMessage: !ok && typeof data['error'] === 'string' ? data['error'] : undefined,
    });
    return { ok, isError: !ok, data };
  };

  if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
    await Promise.all([
      hydrateInstaboxSecretFromFirestore(ctx.firebaseUser.uid, ctx.firebaseIdToken),
      hydrateGithubSecretFromFirestore(ctx.firebaseUser.uid, ctx.firebaseIdToken),
    ]);
  }
  const vmOwnerUid = ctx.firebaseUser?.uid ?? null;
  const vmOwnerEmail = ctx.firebaseUser?.email ?? null;
  registerInstaboxUserEmail(vmOwnerUid, vmOwnerEmail);
  const ensureVmAuthorized = () => {
    const cfg = resolveInstaboxConfig(vmOwnerUid, vmOwnerEmail);
    if (!cfg.configured) {
      return buildVmAccessRequiredPayload(cfg.reason);
    }
    return null;
  };

  switch (name) {
    case 'cortex4.get_architecture_overview': {
      const report = runProjectIntelligenceScan(Boolean(args['refresh']));
      return finish(
        true,
        report as unknown as Record<string, unknown>,
        `Cortex 4.0 scanned ${report.total_files_scanned} files (${report.frameworks.join(', ')})`,
      );
    }

    case 'cortex4.discover_tools': {
      const result = discoverToolsV4({
        query: typeof args['query'] === 'string' ? args['query'] : undefined,
        domain: typeof args['domain'] === 'string' ? args['domain'] : undefined,
        executionMode: typeof args['execution_mode'] === 'string' ? args['execution_mode'] : undefined,
        limit: typeof args['limit'] === 'number' ? args['limit'] : 25,
      });
      return finish(
        true,
        result as unknown as Record<string, unknown>,
        `Discovered ${result.total_matched}/${result.total_registered} Cortex 4.0 tools`,
      );
    }

    case 'cortex4.get_security_report': {
      const report = runSecurityReport();
      return finish(
        true,
        report as unknown as Record<string, unknown>,
        `Security report: ${report.secret_exposure_scan.findings_count} findings across ${report.secret_exposure_scan.files_scanned} files`,
      );
    }

    case 'cortex4.get_observability_snapshot': {
      const snap = getObservabilitySnapshot();
      return finish(
        true,
        snap as unknown as Record<string, unknown>,
        `Observability snapshot: ${snap.total_executions} tracked calls (${snap.avg_latency_ms}ms avg)`,
      );
    }
    case 'cortex.get_platform_status':
    case 'get_system_health': {
      const gh = resolveGithubStatus(ctx);
      const vc = resolveVercelStatus(ctx);
      const envReadiness = getEnvReadiness();
      const customList = listCustomMcpsRaw(ctx.firebaseUser?.uid ?? null);
      const allTools = getAllMcpTools(ctx);
      return finish(
        true,
        {
          platform: 'Cortex',
          mcp_endpoint: '/api/mcp',
          protocol_version: '2025-03-26',
          status: 'online',
          primary_mcps: PRIMARY_MCPS,
          external_mcp_count: EXTERNAL_MCPS.length,
          custom_mcp_count: customList.length,
          gateway_tool_count: GATEWAY_TOOL_DEFINITIONS.length,
          platform_tool_count: CORTEX_PLATFORM_TOOLS.length,
          custom_tool_count: allTools.length - GATEWAY_TOOL_DEFINITIONS.length - CORTEX_PLATFORM_TOOLS.length,
          total_tool_count: allTools.length,
          firebase_auth: {
            project_id: getFirebaseProjectId(),
            authenticated: Boolean(ctx.firebaseUser),
            uid: ctx.firebaseUser?.uid ?? null,
            email: ctx.firebaseUser?.email ?? null,
          },
          authentication: {
            pkce_consent_enabled: true,
            code_challenge_method: 'S256',
            requires_explicit_user_consent: true,
            firebase_id_token_supported: true,
          },
          connections: {
            github_pkce_verified: gh.verified,
            github_live_token_available: gh.live_token_available,
            vercel_client_id_verified: vc.verified,
            vercel_token_configured: vc.token_configured,
            google_workspace_connected: Boolean(ctx.googleAccessToken),
            instabox_configured: resolveInstaboxConfig(vmOwnerUid, vmOwnerEmail).configured,
            instabox_access_scope: resolveInstaboxConfig(vmOwnerUid, vmOwnerEmail).source === 'user_secret'
              ? 'personal_byok'
              : resolveInstaboxConfig(vmOwnerUid, vmOwnerEmail).configured
                ? 'owner_shared'
                : 'blocked_requires_byok',
          },
          env_configured_count: envReadiness.filter((e) => e.configured).length,
          env_total_count: envReadiness.length,
          app_url: getAppUrl(),
        },
        `Platform online · ${EXTERNAL_MCPS.length} built-in + ${customList.length} custom MCPs · Firebase=${Boolean(ctx.firebaseUser)} · GH=${gh.verified} · VC=${vc.verified}`,
      );
    }

    case 'cortex.list_external_mcps':
    case 'available_connected_mcps': {
      const onlyPrimary = Boolean(args['only_primary']);
      const list = getEnrichedExternalMcps(onlyPrimary, ctx);
      return finish(
        true,
        {
          mcp_endpoint: '/api/mcp',
          primary_mcps: PRIMARY_MCPS,
          total_count: list.length,
          mcps: list,
        },
        `Listed ${list.length} external MCP server(s)${onlyPrimary ? ' (primary only)' : ''}`,
      );
    }

    case 'cortex.create_pkce_consent_request': {
      const provider = typeof args['provider'] === 'string' ? args['provider'] : '';
      const scopes = Array.isArray(args['scopes'])
        ? args['scopes'].filter((s): s is string => typeof s === 'string')
        : [];
      const redirectUri =
        typeof args['redirect_uri'] === 'string' ? args['redirect_uri'] : undefined;

      if (!provider || scopes.length === 0) {
        return finish(
          false,
          { error: 'Both "provider" and non-empty "scopes" array are required.' },
          'Invalid PKCE consent request payload',
        );
      }

      const { request, codeVerifier } = createPkceConsentRequest(provider, scopes, redirectUri);
      return finish(
        true,
        {
          state: request.state,
          provider: request.provider,
          scopes: request.scopes,
          redirect_uri: request.redirectUri,
          code_verifier: codeVerifier,
          code_challenge: request.codeChallenge,
          code_challenge_method: request.codeChallengeMethod,
          signature: request.signature,
          requires_explicit_user_consent: true,
          firebase_auth_verified: Boolean(ctx.firebaseUser),
          firebase_uid: ctx.firebaseUser?.uid ?? null,
          firebase_email: ctx.firebaseUser?.email ?? null,
          expires_at: new Date(request.expiresAt).toISOString(),
        },
        `Created PKCE S256 consent request for "${request.provider}"${ctx.firebaseUser?.email ? ` (${ctx.firebaseUser.email})` : ''}`,
      );
    }

    case 'cortex.complete_pkce_consent': {
      const state = typeof args['state'] === 'string' ? args['state'] : '';
      const codeVerifier = typeof args['code_verifier'] === 'string' ? args['code_verifier'] : '';
      const approved = Boolean(args['approved']);

      if (!state || !codeVerifier) {
        return finish(
          false,
          { error: '"state" and "code_verifier" are required.' },
          'Missing parameters for PKCE consent completion',
        );
      }

      const result = completePkceConsent(state, codeVerifier, approved);
      return finish(
        result.ok,
        {
          ok: result.ok,
          status: result.status,
          message: result.message,
          firebase_uid: ctx.firebaseUser?.uid ?? null,
          firebase_email: ctx.firebaseUser?.email ?? null,
          session: result.session
            ? {
                ...result.session,
                firebase_uid: ctx.firebaseUser?.uid ?? null,
                accountLabel: ctx.firebaseUser?.email || result.session.accountLabel,
              }
            : null,
        },
        result.message,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.verify_connections': {
      const checkGh = args['verify_github_pkce'] !== false;
      const checkVc = args['verify_vercel_client_id'] !== false;
      const github = checkGh ? resolveGithubStatus(ctx) : null;
      const vercel = checkVc ? resolveVercelStatus(ctx) : null;

      return finish(
        true,
        {
          verified_at: new Date().toISOString(),
          firebase_user: ctx.firebaseUser ? { uid: ctx.firebaseUser.uid, email: ctx.firebaseUser.email } : null,
          github,
          vercel,
          all_verified: Boolean(
            (!checkGh || github?.verified) && (!checkVc || vercel?.verified),
          ),
        },
        `Verified connections · GitHub PKCE=${github?.verified ?? 'skipped'} · Vercel=${vercel?.verified ?? 'skipped'}`,
        github?.verified && vercel?.verified ? 'ok' : 'warning',
      );
    }

    case 'github.verify_pkce_connection':
    case 'connect_github': {
      const result = resolveGithubStatus(ctx);
      return finish(
        true,
        result,
        result.verified
          ? `GitHub PKCE S256 connection verified${result.account ? ` (@${result.account})` : ''}`
          : 'GitHub not yet authenticated via PKCE',
        result.verified ? 'ok' : 'warning',
      );
    }

    case 'github.list_repos':
    case 'list_repositories': {
      const gh = resolveGithubStatus(ctx);
      const accessToken = resolveGithubToken(ctx);
      if (!gh.verified && !accessToken) {
        return finish(
          false,
          {
            error: 'GitHub PKCE verification required.',
            code: 'GITHUB_PKCE_REQUIRED',
            details: gh,
          },
          'Blocked github.list_repos — GitHub PKCE consent not verified',
          'warning',
        );
      }

      const owner = typeof args['owner'] === 'string' && args['owner'].trim() ? args['owner'].trim() : '';
      const limit = typeof args['limit'] === 'number' ? Math.min(100, Math.max(1, args['limit'])) : 20;

      if (accessToken || ctx.pkceClaims?.githubRefreshToken || ctx.cookieSessionId) {
        try {
          const url = owner
            ? `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=${limit}&sort=updated`
            : `https://api.github.com/user/repos?per_page=${limit}&sort=updated`;
          const fetched = await githubApiFetch(
            url,
            { method: 'GET' },
            { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
          );
          if (fetched) {
            const { response: resp, tokenSource, tokenHint, autoRefreshed } = fetched;
            if (resp.ok) {
              const repos = (await resp.json()) as Array<{
                id: number;
                full_name: string;
                private: boolean;
                html_url: string;
                default_branch: string;
                updated_at: string;
              }>;
              return finish(
                true,
                {
                  live: true,
                  auth_method: gh.verified ? 'pkce' : 'github_token',
                  token_source: tokenSource,
                  auto_refreshed: autoRefreshed,
                  pkce_verified: gh.verified,
                  count: repos.length,
                  repositories: repos.map((r) => ({
                    id: r.id,
                    full_name: r.full_name,
                    private: r.private,
                    html_url: r.html_url,
                    default_branch: r.default_branch,
                    updated_at: r.updated_at,
                  })),
                },
                `Fetched ${repos.length} live GitHub repository(ies)${autoRefreshed ? ' (auto-refreshed token)' : ''}`,
              );
            }
            const errText = await resp.text();
            if (resp.status === 401) {
              const reauthUrl = getGithubReauthUrl();
              if (owner) {
                const pubResp = await fetch(url, { headers: buildGithubHeaders(null) });
                if (pubResp.ok) {
                  const pubRepos = (await pubResp.json()) as Array<{
                    id: number;
                    full_name: string;
                    private: boolean;
                    html_url: string;
                    default_branch: string;
                    updated_at: string;
                  }>;
                  return finish(
                    true,
                    {
                      live: true,
                      auth_method: 'public_fallback',
                      token_expired: true,
                      token_source: tokenSource,
                      token_hint: tokenHint,
                      auto_refreshed: autoRefreshed,
                      reauth_required: true,
                      reauth_url: reauthUrl,
                      warning:
                        'Your attached GitHub OAuth token returned 401 (expired or revoked). Returned public repositories only — reconnect GitHub in the Authorization Center and re-approve your MCP client to restore private/write access.',
                      count: pubRepos.length,
                      repositories: pubRepos.map((r) => ({
                        id: r.id,
                        full_name: r.full_name,
                        private: r.private,
                        html_url: r.html_url,
                        default_branch: r.default_branch,
                        updated_at: r.updated_at,
                      })),
                    },
                    `GitHub token expired (401); returned ${pubRepos.length} public repo(s) for ${owner}`,
                    'warning',
                  );
                }
              }
              return finish(
                false,
                {
                  live: false,
                  code: 'GITHUB_TOKEN_EXPIRED',
                  status: 401,
                  token_expired: true,
                  token_source: tokenSource,
                  token_hint: tokenHint,
                  auto_refreshed: autoRefreshed,
                  reauth_required: true,
                  reauth_url: reauthUrl,
                  error:
                    'GitHub rejected the attached OAuth token with HTTP 401 (expired or revoked). Reconnect GitHub in the Authorization Center and re-approve your MCP client to refresh the encrypted token.',
                  details: errText.slice(0, 300),
                },
                'GitHub API returned 401 — token expired/revoked, reconnect required',
                'warning',
              );
            }
            return finish(
              false,
              {
                error: `GitHub API returned ${resp.status}`,
                token_source: tokenSource,
                details: errText.slice(0, 300),
              },
              `GitHub API error (${resp.status})`,
            );
          }
        } catch (err) {
          return finish(
            false,
            { error: err instanceof Error ? err.message : 'GitHub API request failed' },
            'GitHub API network error',
          );
        }
      }

      return finish(
        true,
        {
          live: false,
          auth_method: 'pkce',
          pkce_verified: true,
          owner: owner || gh.account || 'authenticated-user',
          limit,
          repositories: [],
          note: 'GitHub PKCE consent verified. Complete the live GitHub OAuth popup (using GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET in Vercel) to fetch live repository data.',
        },
        'GitHub PKCE verified (no live OAuth access token attached)',
      );
    }

    case 'github.push_files':
    case 'push_to_github': {
      const gh = resolveGithubStatus(ctx);
      const accessToken = resolveGithubToken(ctx);
      if (!gh.verified && !accessToken) {
        return finish(
          false,
          {
            error: 'GitHub PKCE verification required before pushing files.',
            code: 'GITHUB_PKCE_REQUIRED',
            details: gh,
          },
          'Blocked github.push_files — GitHub PKCE consent not verified',
          'warning',
        );
      }
      const repo = typeof args['repo'] === 'string' ? args['repo'].trim() : '';
      const branch = typeof args['branch'] === 'string' ? args['branch'].trim() : 'main';
      const files = Array.isArray(args['files']) ? args['files'] : [];
      const commitMessage =
        typeof args['message'] === 'string' && args['message'].trim()
          ? args['message'].trim()
          : 'Update via Cortex MCP';

      if (!repo || files.length === 0) {
        return finish(
          false,
          { error: 'Both "repo" (owner/repo) and non-empty "files" array are required.' },
          'Invalid github.push_files payload',
        );
      }

      if ((accessToken || ctx.pkceClaims?.githubRefreshToken || ctx.cookieSessionId) && /^[^/\s]+\/[^/\s]+$/.test(repo)) {
        const results: Array<{ path: string; ok: boolean; status: number }> = [];
        let anyRefreshed = false;
        for (const f of files) {
          const filePath = typeof f?.path === 'string' ? f.path.replace(/^\/+/, '') : '';
          const fileContent = typeof f?.content === 'string' ? f.content : '';
          if (!filePath) continue;
          const endpoint = `https://api.github.com/repos/${repo}/contents/${filePath}`;
          let sha: string | undefined;
          const existingFetch = await githubApiFetch(
            `${endpoint}?ref=${encodeURIComponent(branch)}`,
            { method: 'GET' },
            { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
          );
          if (existingFetch?.autoRefreshed) anyRefreshed = true;
          if (existingFetch?.response.ok) {
            const existing = (await existingFetch.response.json()) as { sha?: string };
            sha = existing.sha;
          }
          const putFetch = await githubApiFetch(
            endpoint,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: commitMessage,
                content: Buffer.from(fileContent, 'utf8').toString('base64'),
                branch,
                ...(sha ? { sha } : {}),
              }),
            },
            { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
          );
          if (putFetch?.autoRefreshed) anyRefreshed = true;
          results.push({
            path: filePath,
            ok: Boolean(putFetch?.response.ok),
            status: putFetch?.response.status ?? 401,
          });
        }
        const allOk = results.length > 0 && results.every((r) => r.ok);
        return finish(
          allOk,
          {
            live: true,
            auth_method: gh.verified ? 'pkce' : 'github_token',
            auto_refreshed: anyRefreshed,
            repo,
            branch,
            results,
          },
          `Pushed ${results.filter((r) => r.ok).length}/${results.length} file(s) to ${repo}@${branch}`,
          allOk ? 'ok' : 'warning',
        );
      }

      return finish(
        true,
        {
          live: false,
          auth_method: 'pkce',
          pkce_verified: true,
          repo,
          branch,
          file_count: files.length,
          message: commitMessage,
          status: 'validated_ready',
        },
        `Validated push of ${files.length} file(s) to ${repo}@${branch} (PKCE verified)`,
      );
    }

    case 'create_repository':
    case 'github.create_repo': {
      const gh = resolveGithubStatus(ctx);
      const accessToken = resolveGithubToken(ctx);
      if (!accessToken) {
        return finish(
          false,
          {
            live: false,
            error: 'Live GitHub OAuth access token is required to create a repository.',
            code: 'GITHUB_LIVE_TOKEN_REQUIRED',
            details: gh,
          },
          'Blocked create_repository — no live GitHub token attached',
          'warning',
        );
      }

      const rawName =
        typeof args['name'] === 'string' && args['name'].trim()
          ? args['name'].trim()
          : typeof args['repo'] === 'string' && args['repo'].trim()
            ? args['repo'].trim().split('/').pop() || ''
            : '';
      if (!rawName) {
        return finish(
          false,
          { live: false, error: 'Repository "name" is required.' },
          'Invalid create_repository payload — missing name',
        );
      }

      const description =
        typeof args['description'] === 'string' ? args['description'].trim() : undefined;
      const isPrivate = Boolean(args['private']);
      const autoInit = args['auto_init'] !== false;
      const homepage =
        typeof args['homepage'] === 'string' && args['homepage'].trim()
          ? args['homepage'].trim()
          : undefined;

      try {
        const fetched = await githubApiFetch(
          'https://api.github.com/user/repos',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: rawName,
              ...(description ? { description } : {}),
              ...(homepage ? { homepage } : {}),
              private: isPrivate,
              auto_init: autoInit,
            }),
          },
          { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
        );
        if (!fetched) {
          return finish(
            false,
            { live: false, error: 'Live GitHub OAuth access token is required.' },
            'Blocked create_repository — no live GitHub token',
            'warning',
          );
        }
        const resp = fetched.response;
        const payload = (await resp.json()) as {
          id?: number;
          name?: string;
          full_name?: string;
          private?: boolean;
          html_url?: string;
          clone_url?: string;
          default_branch?: string;
          message?: string;
          errors?: unknown;
        };

        if (!resp.ok) {
          return finish(
            false,
            {
              live: true,
              status: resp.status,
              error: payload.message || `GitHub returned HTTP ${resp.status}`,
              errors: payload.errors ?? null,
            },
            `Failed to create GitHub repo "${rawName}" (HTTP ${resp.status})`,
            'error',
          );
        }

        return finish(
          true,
          {
            live: true,
            created: true,
            id: payload.id,
            name: payload.name,
            full_name: payload.full_name,
            private: payload.private,
            html_url: payload.html_url,
            clone_url: payload.clone_url,
            default_branch: payload.default_branch || 'main',
          },
          `Created live GitHub repository ${payload.full_name}`,
        );
      } catch (err) {
        return finish(
          false,
          { live: false, error: err instanceof Error ? err.message : 'GitHub API network error' },
          `Network error creating GitHub repo "${rawName}"`,
        );
      }
    }

    case 'get_repository_status': {
      const accessToken = resolveGithubToken(ctx);
      const repo =
        typeof args['repo'] === 'string' && args['repo'].trim()
          ? args['repo'].trim()
          : typeof args['full_name'] === 'string' && args['full_name'].trim()
            ? args['full_name'].trim()
            : '';
      if (!accessToken) {
        return finish(
          false,
          { live: false, error: 'Live GitHub OAuth token is required.' },
          'Blocked get_repository_status — no live GitHub token',
          'warning',
        );
      }
      if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
        return finish(
          false,
          { live: false, error: 'Provide "repo" in "owner/name" format.' },
          'Invalid get_repository_status payload',
        );
      }
      try {
        const fetched = await githubApiFetch(
          `https://api.github.com/repos/${repo}`,
          { method: 'GET' },
          { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
        );
        if (!fetched) {
          return finish(
            false,
            { live: false, error: 'Live GitHub OAuth token is required.' },
            'Blocked get_repository_status — no live GitHub token',
            'warning',
          );
        }
        const resp = fetched.response;
        const data = (await resp.json()) as {
          id?: number;
          full_name?: string;
          private?: boolean;
          html_url?: string;
          default_branch?: string;
          pushed_at?: string;
          updated_at?: string;
          message?: string;
        };
        if (!resp.ok) {
          return finish(
            false,
            { live: true, status: resp.status, error: data.message || `GitHub HTTP ${resp.status}` },
            `GitHub repo lookup failed for ${repo} (HTTP ${resp.status})`,
            'warning',
          );
        }
        return finish(
          true,
          {
            live: true,
            exists: true,
            id: data.id,
            full_name: data.full_name,
            private: data.private,
            html_url: data.html_url,
            default_branch: data.default_branch,
            pushed_at: data.pushed_at,
            updated_at: data.updated_at,
          },
          `Verified GitHub repository ${data.full_name}`,
        );
      } catch (err) {
        return finish(
          false,
          { live: false, error: err instanceof Error ? err.message : 'GitHub API error' },
          `GitHub API error for ${repo}`,
        );
      }
    }

    case 'list_deployments': {
      const vercelToken = resolveVercelToken(ctx);
      if (!vercelToken) {
        return finish(
          false,
          { live: false, error: 'Live Vercel token is required to list deployments.' },
          'Blocked list_deployments — no live Vercel token',
          'warning',
        );
      }
      const limit = typeof args['limit'] === 'number' ? Math.min(50, Math.max(1, args['limit'])) : 10;
      const projectId =
        typeof args['project_id'] === 'string' && args['project_id'].trim()
          ? args['project_id'].trim()
          : typeof args['project'] === 'string' && args['project'].trim()
            ? args['project'].trim()
            : '';
      try {
        const qs = new URLSearchParams({ limit: String(limit) });
        if (projectId) qs.set('projectId', projectId);
        const resp = await fetch(`https://api.vercel.com/v6/deployments?${qs.toString()}`, {
          headers: {
            Authorization: `Bearer ${vercelToken}`,
            'User-Agent': 'Cortex-MCP-Gateway',
          },
        });
        const data = (await resp.json()) as {
          deployments?: Array<{
            uid?: string;
            name?: string;
            url?: string;
            state?: string;
            readyState?: string;
            target?: string | null;
            created?: number;
          }>;
          error?: { message?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            {
              live: true,
              status: resp.status,
              error: data.error?.message || `Vercel returned HTTP ${resp.status}`,
            },
            `Vercel list_deployments failed (HTTP ${resp.status})`,
          );
        }
        const deployments = (data.deployments || []).map((d) => ({
          id: d.uid,
          name: d.name,
          url: d.url ? `https://${d.url}` : null,
          state: d.state || d.readyState || null,
          target: d.target ?? null,
          created: d.created ?? null,
        }));
        return finish(
          true,
          { live: true, count: deployments.length, deployments },
          `Listed ${deployments.length} live Vercel deployment(s)`,
        );
      } catch (err) {
        return finish(
          false,
          { live: false, error: err instanceof Error ? err.message : 'Vercel API error' },
          'Network error listing Vercel deployments',
        );
      }
    }

    case 'get_deployment_status':
    case 'get_deployment_details': {
      const vercelToken = resolveVercelToken(ctx);
      if (!vercelToken) {
        return finish(
          false,
          { live: false, error: 'Live Vercel token is required.' },
          'Blocked get_deployment_status — no live Vercel token',
          'warning',
        );
      }
      const idOrUrl =
        typeof args['id'] === 'string' && args['id'].trim()
          ? args['id'].trim()
          : typeof args['deployment_id'] === 'string' && args['deployment_id'].trim()
            ? args['deployment_id'].trim()
            : typeof args['url'] === 'string' && args['url'].trim()
              ? args['url'].trim().replace(/^https?:\/\//, '')
              : '';
      if (!idOrUrl) {
        return finish(
          false,
          { live: false, error: 'Provide "id", "deployment_id", or "url".' },
          'Invalid get_deployment_status payload',
        );
      }
      try {
        const resp = await fetch(
          `https://api.vercel.com/v13/deployments/${encodeURIComponent(idOrUrl)}`,
          {
            headers: {
              Authorization: `Bearer ${vercelToken}`,
              'User-Agent': 'Cortex-MCP-Gateway',
            },
          },
        );
        const d = (await resp.json()) as {
          id?: string;
          name?: string;
          url?: string;
          alias?: string[];
          inspectorUrl?: string;
          readyState?: string;
          target?: string | null;
          createdAt?: number;
          errorMessage?: string;
          error?: { message?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            { live: true, status: resp.status, error: d.error?.message || `Vercel HTTP ${resp.status}` },
            `Vercel deployment lookup failed (HTTP ${resp.status})`,
          );
        }
        const aliases = Array.isArray(d.alias) ? d.alias.map((a) => (a.startsWith('http') ? a : `https://${a}`)) : [];
        const readyState = d.readyState || 'UNKNOWN';
        const done = readyState === 'READY' || readyState === 'ERROR' || readyState === 'CANCELED';
        const deploymentUrl = d.url ? `https://${d.url}` : null;
        return finish(
          true,
          {
            live: true,
            id: d.id,
            name: d.name,
            url: deploymentUrl,
            deployment_url: deploymentUrl,
            production_url: aliases[0] || (d.name ? `https://${d.name}.vercel.app` : deploymentUrl),
            inspect_url: d.inspectorUrl || null,
            aliases,
            readyState,
            ready_state: readyState,
            done,
            target: d.target ?? null,
            createdAt: d.createdAt ?? null,
            errorMessage: d.errorMessage ?? null,
          },
          `Deployment ${d.name || idOrUrl}: ${readyState}${deploymentUrl ? ` → ${deploymentUrl}` : ''}`,
        );
      } catch (err) {
        return finish(
          false,
          { live: false, error: err instanceof Error ? err.message : 'Vercel API error' },
          'Network error fetching Vercel deployment status',
        );
      }
    }

    case 'vercel.verify_client_id_connection':
    case 'get_deployment_providers': {
      const expected =
        typeof args['expected_client_id'] === 'string' ? args['expected_client_id'] : undefined;
      const result = resolveVercelStatus(ctx, expected);
      const vercelToken = resolveVercelToken(ctx);
      let liveProjectsCount: number | null = null;
      let liveProjects: Array<{ id?: string; name?: string; framework?: string | null }> = [];

      if (result.verified && vercelToken) {
        try {
          const resp = await fetch('https://api.vercel.com/v9/projects?limit=10', {
            headers: {
              Authorization: `Bearer ${vercelToken}`,
              'User-Agent': 'Cortex-MCP-Gateway',
            },
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              projects?: Array<{ id?: string; name?: string; framework?: string | null }>;
            };
            if (Array.isArray(data.projects)) {
              liveProjectsCount = data.projects.length;
              liveProjects = data.projects.map((p) => ({
                id: p.id,
                name: p.name,
                framework: p.framework ?? null,
              }));
            }
          }
        } catch {
          // Leave liveProjectsCount null on network error
        }
      }

      return finish(
        true,
        {
          ...result,
          ...(liveProjectsCount !== null
            ? { live_projects_accessible: liveProjectsCount, projects: liveProjects }
            : {}),
        },
        result.verified
          ? `Vercel connected via ${result.auth_mode === 'user_token' ? 'your account token' : result.auth_mode === 'token' ? 'VERCEL_TOKEN' : 'VERCEL_CLIENT_ID'}${liveProjectsCount !== null ? ` (${liveProjectsCount} projects accessible)` : ''}`
          : result.reason || 'VERCEL_TOKEN not configured',
        result.verified ? 'ok' : 'warning',
      );
    }

    case 'vercel.deploy_project':
    case 'deploy_to_vercel':
    case 'deploy_project':
    case 'deploy_preview':
    case 'deploy_production': {
      const vc = resolveVercelStatus(ctx);
      if (!vc.verified) {
        return finish(
          false,
          {
            error: 'Add your Vercel Token in the app or set VERCEL_TOKEN on the server before deploying.',
            code: 'VERCEL_TOKEN_REQUIRED',
            details: vc,
          },
          'Blocked vercel.deploy_project — Vercel Token not configured',
          'warning',
        );
      }
      const project =
        typeof args['project'] === 'string' && args['project'].trim()
          ? args['project'].trim()
          : typeof args['name'] === 'string' && args['name'].trim()
            ? args['name'].trim()
            : 'cortex-app';
      const environment =
        name === 'deploy_production' || args['environment'] === 'production'
          ? 'production'
          : 'preview';
      const githubRepo =
        typeof args['github_repo'] === 'string' && args['github_repo'].trim()
          ? args['github_repo'].trim()
          : typeof args['repo'] === 'string' && args['repo'].trim()
            ? args['repo'].trim()
            : '';
      const framework =
        typeof args['framework'] === 'string' && args['framework'].trim()
          ? args['framework'].trim()
          : 'vite';
      const branch =
        typeof args['branch'] === 'string' && args['branch'].trim()
          ? args['branch'].trim()
          : 'main';
      const vercelToken = resolveVercelToken(ctx);

      if (vercelToken) {
        try {
          const authHeaders = {
            Authorization: `Bearer ${vercelToken}`,
            'Content-Type': 'application/json',
            'User-Agent': 'Cortex-MCP-Gateway',
          };

          // 1. Check if the Vercel project already exists
          const lookup = await fetch(
            `https://api.vercel.com/v9/projects/${encodeURIComponent(project)}`,
            { headers: authHeaders },
          );
          let proj: {
            id?: string;
            name?: string;
            link?: { type?: string; repo?: string; org?: string; repoId?: number | string };
            latestDeployments?: Array<{ id?: string; url?: string; readyState?: string }>;
          } | null = null;
          let projectCreated = false;

          if (lookup.ok) {
            proj = (await lookup.json()) as typeof proj;
          } else if (lookup.status === 404 && githubRepo && /^[^/\s]+\/[^/\s]+$/.test(githubRepo)) {
            // 2. Create Vercel project linked to the real GitHub repository
            const createResp = await fetch('https://api.vercel.com/v10/projects', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                name: project,
                framework,
                gitRepository: { type: 'github', repo: githubRepo },
              }),
            });
            const createData = (await createResp.json()) as {
              id?: string;
              name?: string;
              link?: { type?: string; repo?: string; org?: string; repoId?: number | string };
              error?: { message?: string };
            };
            if (!createResp.ok) {
              return finish(
                false,
                {
                  live: true,
                  status: createResp.status,
                  error: createData.error?.message || `Vercel project creation failed (HTTP ${createResp.status})`,
                },
                `Failed to create Vercel project "${project}" (HTTP ${createResp.status})`,
              );
            }
            proj = createData;
            projectCreated = true;
          } else if (lookup.status === 404) {
            return finish(
              false,
              {
                live: true,
                exists: false,
                project,
                error: `Vercel project "${project}" does not exist. Provide "github_repo" ("owner/name") to create and link it automatically.`,
              },
              `Vercel project "${project}" not found`,
              'warning',
            );
          }

          // 3. Trigger a real deployment and return instant preview/production URL (plus optional bounded wait)
          const shouldWait = args['wait'] === true;
          const shouldDeploy =
            Boolean(githubRepo) ||
            args['deploy'] !== false && (args['deploy'] === true || name === 'deploy_production' || name === 'deploy_preview' || name === 'vercel.deploy_project' || name === 'deploy_to_vercel' || name === 'deploy_project');
          let triggeredDeployment: {
            id?: string;
            url?: string | null;
            inspectorUrl?: string | null;
            readyState?: string;
            aliases?: string[];
            done?: boolean;
          } | null = null;
          let deployError: string | null = null;

          if (proj?.id && shouldDeploy) {
            const deployBody: Record<string, unknown> = {
              name: proj.name || project,
              project: proj.id,
              ...(environment === 'production' ? { target: 'production' } : {}),
            };
            const effectiveRepo =
              githubRepo ||
              (proj?.link?.org && proj?.link?.repo ? `${proj.link.org}/${proj.link.repo}` : '');

            const parseNumericRepoId = (val: unknown): number | null => {
              if (typeof val === 'number' && Number.isInteger(val) && val > 0) return val;
              if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
                const n = Number(val.trim());
                return Number.isSafeInteger(n) && n > 0 ? n : null;
              }
              return null;
            };

            let resolvedRepoId =
              parseNumericRepoId(args['repo_id']) ??
              parseNumericRepoId(args['repoId']) ??
              parseNumericRepoId(proj?.link?.repoId);

            if (!resolvedRepoId && effectiveRepo && /^[^/\s]+\/[^/\s]+$/.test(effectiveRepo)) {
              try {
                const ghFetch = await githubApiFetch(
                  `https://api.github.com/repos/${effectiveRepo}`,
                  { method: 'GET' },
                  { userId: ctx.firebaseUser?.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
                );
                const ghResp =
                  ghFetch?.response ??
                  (await fetch(`https://api.github.com/repos/${effectiveRepo}`, {
                    headers: buildGithubHeaders(null),
                  }));
                if (ghResp.ok) {
                  const ghRepoData = (await ghResp.json()) as { id?: number };
                  resolvedRepoId = parseNumericRepoId(ghRepoData.id);
                }
              } catch {
                // Handled by validation check below
              }
            }

            if (effectiveRepo && /^[^/\s]+\/[^/\s]+$/.test(effectiveRepo)) {
              if (!resolvedRepoId) {
                return finish(
                  false,
                  {
                    live: false,
                    code: 'GITHUB_REPO_ID_REQUIRED',
                    project: proj.name || project,
                    project_id: proj.id,
                    github_repo: effectiveRepo,
                    error: `Could not resolve numeric GitHub repoId for "${effectiveRepo}". Pass repo_id or reconnect GitHub OAuth so gitSource.repoId can be verified.`,
                  },
                  `Blocked Vercel deploy — missing numeric GitHub repoId for "${effectiveRepo}"`,
                  'error',
                );
              }
              deployBody['gitSource'] = {
                type: 'github',
                repoId: resolvedRepoId,
                ref: branch,
              };
            }
            const deployResp = await fetch('https://api.vercel.com/v13/deployments', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify(deployBody),
            });
            const depRaw = (await deployResp.json()) as {
              id?: string;
              url?: string;
              inspectorUrl?: string;
              readyState?: string;
              alias?: string[];
              error?: { message?: string };
            };
            if (!deployResp.ok) {
              deployError = depRaw.error?.message || `Vercel deployment trigger failed (HTTP ${deployResp.status})`;
              return finish(
                false,
                {
                  live: true,
                  project: proj.name || project,
                  project_id: proj.id,
                  project_created: projectCreated,
                  environment,
                  error: deployError,
                },
                `Vercel deployment failed for "${proj.name || project}": ${deployError}`,
                'error',
              );
            }

            let depId = depRaw.id;
            let depUrl = depRaw.url ? `https://${depRaw.url}` : null;
            let depInspect = depRaw.inspectorUrl || null;
            let depState = depRaw.readyState || 'QUEUED';
            let depAliases = Array.isArray(depRaw.alias)
              ? depRaw.alias.map((a) => (a.startsWith('http') ? a : `https://${a}`))
              : [];

            // Bounded wait polling (max ~25s) so serverless function never times out
            if (shouldWait && depId && depState !== 'READY' && depState !== 'ERROR' && depState !== 'CANCELED') {
              const deadline = Date.now() + 25_000;
              while (Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 2500));
                try {
                  const poll = await fetch(
                    `https://api.vercel.com/v13/deployments/${encodeURIComponent(depId)}`,
                    { headers: authHeaders },
                  );
                  if (!poll.ok) break;
                  const pd = (await poll.json()) as {
                    readyState?: string;
                    url?: string;
                    inspectorUrl?: string;
                    alias?: string[];
                  };
                  if (pd.readyState) depState = pd.readyState;
                  if (pd.url) depUrl = `https://${pd.url}`;
                  if (pd.inspectorUrl) depInspect = pd.inspectorUrl;
                  if (Array.isArray(pd.alias) && pd.alias.length > 0) {
                    depAliases = pd.alias.map((a) => (a.startsWith('http') ? a : `https://${a}`));
                  }
                  if (depState === 'READY' || depState === 'ERROR' || depState === 'CANCELED') break;
                } catch {
                  break;
                }
              }
            }

            triggeredDeployment = {
              id: depId,
              url: depUrl,
              inspectorUrl: depInspect,
              readyState: depState,
              aliases: depAliases,
              done: depState === 'READY' || depState === 'ERROR' || depState === 'CANCELED',
            };
          }

          const finalName = proj?.name || project;
          const predictedProdUrl = `https://${finalName}.vercel.app`;
          const latestDep = proj?.latestDeployments?.[0] ?? null;
          const instantDeploymentUrl =
            triggeredDeployment?.url ||
            (latestDep?.url ? `https://${latestDep.url}` : null) ||
            predictedProdUrl;
          const productionUrl =
            (triggeredDeployment?.aliases && triggeredDeployment.aliases[0]) ||
            predictedProdUrl;
          const readyState = triggeredDeployment?.readyState || latestDep?.readyState || 'UNKNOWN';
          const isDone =
            readyState === 'READY' || readyState === 'ERROR' || readyState === 'CANCELED';

          return finish(
            true,
            {
              live: true,
              project: finalName,
              project_id: proj?.id ?? null,
              project_created: projectCreated,
              github_repo: githubRepo || (proj?.link?.org && proj?.link?.repo ? `${proj.link.org}/${proj.link.repo}` : null),
              environment,
              client_id_verified: true,
              deployment_url: instantDeploymentUrl,
              production_url: productionUrl,
              inspect_url: triggeredDeployment?.inspectorUrl ?? null,
              aliases: triggeredDeployment?.aliases ?? [],
              ready_state: readyState,
              done: isDone,
              deployment: triggeredDeployment,
              latest_deployment: latestDep,
              status: triggeredDeployment
                ? isDone
                  ? readyState === 'READY'
                    ? 'ready'
                    : 'failed'
                  : 'building'
                : 'verified_connected',
              message: isDone
                ? `Deployment ${readyState}: ${environment === 'production' ? productionUrl : instantDeploymentUrl}`
                : `Instant ${environment} link ready (${readyState}): ${environment === 'production' ? productionUrl : instantDeploymentUrl}`,
            },
            triggeredDeployment
              ? `Deployed "${finalName}" (${environment}, ${readyState}) → ${environment === 'production' ? productionUrl : instantDeploymentUrl}`
              : projectCreated
                ? `Created & linked Vercel project "${finalName}" → ${productionUrl}`
                : `Verified live Vercel project "${finalName}" → ${productionUrl}`,
          );
        } catch (err) {
          return finish(
            false,
            { error: err instanceof Error ? err.message : 'Vercel API error' },
            `Vercel API error for "${project}"`,
          );
        }
      }

      return finish(
        true,
        {
          live: false,
          project,
          environment,
          client_id_verified: true,
          token_configured: vc.token_configured,
          status: vc.token_configured ? 'deployment_ready' : 'preflight_passed',
          message: vc.token_configured
            ? `Vercel Client ID and token verified for "${project}".`
            : `VERCEL_CLIENT_ID verified for "${project}". Add VERCEL_TOKEN on Vercel to query/dispatch live deployments.`,
        },
        `Vercel ${environment} deployment checked for "${project}"`,
      );
    }

    case 'cortex.probe_custom_mcp': {
      const rawUrl = typeof args['url'] === 'string' ? args['url'].trim() : '';
      if (!rawUrl) {
        return finish(false, { ok: false, error: 'Provide "url" (domain or full https:// URL).' }, 'Missing URL for probe');
      }
      const probe = await probeCustomMcpAuth(rawUrl);
      return finish(
        probe.ok,
        probe as unknown as Record<string, unknown>,
        `Probed ${probe.normalizedUrl || rawUrl}: auth=${probe.authMode} (dcr=${probe.supportsDcr}, tools=${probe.initialTools.length})`,
        probe.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.add_custom_mcp': {
      const rawUrl = typeof args['url'] === 'string' ? args['url'].trim() : '';
      const bearerToken =
        typeof args['bearer_token'] === 'string' ? args['bearer_token'].trim() : '';
      const description =
        typeof args['description'] === 'string' ? args['description'].trim() : '';
      const rawMode =
        typeof args['auth_mode'] === 'string' ? args['auth_mode'].trim().toLowerCase() : 'auto';
      const allowedModes: CustomMcpAuthMode[] = ['none', 'bearer', 'oauth', 'pkce'];

      if (!rawUrl) {
        return finish(false, { error: '"url" is required (e.g. mcp.higgsfield.ai/mcp).' }, 'Invalid cortex.add_custom_mcp payload');
      }

      let normalizedUrl: string;
      try {
        normalizedUrl = normalizeMcpUrl(rawUrl);
      } catch (err) {
        return finish(
          false,
          { error: err instanceof Error ? err.message : 'Invalid MCP URL.' },
          'Invalid cortex.add_custom_mcp URL',
        );
      }

      const probe = await probeCustomMcpAuth(normalizedUrl);
      if (!probe.ok && probe.error && /private or loopback|Only http/i.test(probe.error)) {
        return finish(false, { error: probe.error }, 'Blocked unsafe custom MCP URL', 'warning');
      }

      const resolvedMode: CustomMcpAuthMode = allowedModes.includes(rawMode as CustomMcpAuthMode)
        ? (rawMode as CustomMcpAuthMode)
        : probe.authMode || (bearerToken ? 'bearer' : 'none');

      const mcpName =
        (typeof args['name'] === 'string' && args['name'].trim()) ||
        probe.serverInfo?.name ||
        probe.nameGuess ||
        guessNameFromUrl(normalizedUrl);

      let status: 'connected' | 'requires_auth' | 'error' = 'requires_auth';
      let lastError: string | null = null;
      let tools = probe.initialTools;
      let serverInfo = probe.serverInfo;
      let lastSyncedAt: string | null = tools.length > 0 ? new Date().toISOString() : null;

      if (resolvedMode === 'none' && probe.reachable) {
        status = 'connected';
      } else if (resolvedMode === 'bearer' && bearerToken) {
        const sync = await syncRemoteMcp(normalizedUrl, bearerToken);
        if (sync.ok) {
          status = 'connected';
          tools = sync.tools;
          serverInfo = sync.serverInfo;
          lastSyncedAt = new Date().toISOString();
        } else {
          status = sync.status === 401 || sync.status === 403 ? 'requires_auth' : 'error';
          lastError = sync.error || 'Bearer token rejected.';
        }
      }

      const created = addCustomMcp({
        ownerUid: ctx.firebaseUser?.uid ?? null,
        name: mcpName,
        url: normalizedUrl,
        authMode: resolvedMode,
        bearerToken: bearerToken || undefined,
        description,
        source: 'mcp',
        status,
        lastError,
        oauth:
          probe.authorizationEndpoint && probe.tokenEndpoint
            ? {
                authorizationServer: probe.authorizationServer,
                authorizationEndpoint: probe.authorizationEndpoint,
                tokenEndpoint: probe.tokenEndpoint,
                registrationEndpoint: probe.registrationEndpoint,
                supportsDcr: probe.supportsDcr,
                supportsPkceS256: probe.supportsPkceS256,
                scopes: probe.scopesSupported,
              }
            : null,
        tools,
        serverInfo,
        lastSyncedAt,
        lastCheckedAt: new Date().toISOString(),
      });

      return finish(
        true,
        {
          ok: true,
          custom_mcp: sanitizeCustomMcp(created),
          probe,
          next_step:
            created.status === 'connected'
              ? `Connected and exposed ${created.tools?.length ?? 0} tool(s) as custom.${created.slug}.*`
              : created.authMode === 'pkce' || created.authMode === 'oauth'
                ? 'Open the Cortex MCP Hub to complete OAuth sign-in and discover tools.'
                : 'Provide a Bearer token in the Cortex MCP Hub to connect and discover tools.',
        },
        `Added custom MCP "${created.name}" (${created.authMode}, status=${created.status}, tools=${created.tools?.length ?? 0})`,
      );
    }

    case 'cortex.list_custom_mcps': {
      const list = listCustomMcps(ctx.firebaseUser?.uid ?? null);
      return finish(
        true,
        { count: list.length, custom_mcps: list },
        `Listed ${list.length} custom MCP server(s)`,
      );
    }

    case 'gmail_list_messages': {
      const token = ctx.googleAccessToken?.trim();
      if (!token) {
        return finish(
          false,
          {
            ok: false,
            code: 'GOOGLE_WORKSPACE_AUTH_REQUIRED',
            error: 'Connect Gmail in the Cortex MCP Catalog ("Sign in with Google") and pass the X-Google-Access-Token header.',
          },
          'Blocked gmail_list_messages — Google Workspace token missing',
          'warning',
        );
      }
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      const maxResults =
        typeof args['max_results'] === 'number'
          ? Math.min(25, Math.max(1, Math.round(args['max_results'])))
          : 10;
      const qs = new URLSearchParams({ maxResults: String(maxResults) });
      if (query) qs.set('q', query);
      try {
        const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await resp.json()) as {
          messages?: Array<{ id: string; threadId: string }>;
          error?: { message?: string; status?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            {
              ok: false,
              status: resp.status,
              reauth_required: resp.status === 401 || resp.status === 403,
              error: data.error?.message || `Gmail API returned HTTP ${resp.status}`,
            },
            `Gmail list failed (HTTP ${resp.status})`,
            'warning',
          );
        }
        const rawIds = (data.messages ?? []).slice(0, maxResults);
        const messages = await Promise.all(
          rawIds.map(async (m) => {
            try {
              const metaResp = await fetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
                { headers: { Authorization: `Bearer ${token}` } },
              );
              if (!metaResp.ok) return { id: m.id, threadId: m.threadId };
              const meta = (await metaResp.json()) as {
                snippet?: string;
                payload?: { headers?: Array<{ name?: string; value?: string }> };
              };
              const headers = meta.payload?.headers ?? [];
              const getHeader = (name: string) =>
                headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || null;
              return {
                id: m.id,
                threadId: m.threadId,
                subject: getHeader('Subject'),
                from: getHeader('From'),
                date: getHeader('Date'),
                snippet: meta.snippet || null,
              };
            } catch {
              return { id: m.id, threadId: m.threadId };
            }
          }),
        );
        return finish(true, { ok: true, live: true, count: messages.length, messages }, `Listed ${messages.length} Gmail message(s)`);
      } catch (err) {
        return finish(false, { ok: false, error: err instanceof Error ? err.message : 'Gmail API error' }, 'Gmail request failed');
      }
    }

    case 'gmail_get_message': {
      const token = ctx.googleAccessToken?.trim();
      const id = typeof args['message_id'] === 'string' ? args['message_id'].trim() : '';
      if (!token) {
        return finish(false, { ok: false, code: 'GOOGLE_WORKSPACE_AUTH_REQUIRED', error: 'Connect Gmail in the Cortex MCP Catalog first.' }, 'Blocked gmail_get_message', 'warning');
      }
      if (!id) {
        return finish(false, { ok: false, error: '"message_id" is required.' }, 'Missing message_id');
      }
      try {
        const resp = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const data = (await resp.json()) as {
          id?: string;
          threadId?: string;
          snippet?: string;
          labelIds?: string[];
          payload?: { headers?: Array<{ name?: string; value?: string }> };
          error?: { message?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            { ok: false, status: resp.status, reauth_required: resp.status === 401 || resp.status === 403, error: data.error?.message || `Gmail HTTP ${resp.status}` },
            `Gmail get message failed (HTTP ${resp.status})`,
            'warning',
          );
        }
        const headers = data.payload?.headers ?? [];
        const getHeader = (hName: string) =>
          headers.find((h) => h.name?.toLowerCase() === hName.toLowerCase())?.value || null;
        return finish(
          true,
          {
            ok: true,
            live: true,
            id: data.id,
            threadId: data.threadId,
            subject: getHeader('Subject'),
            from: getHeader('From'),
            to: getHeader('To'),
            date: getHeader('Date'),
            labelIds: data.labelIds ?? [],
            snippet: data.snippet ?? null,
          },
          `Read Gmail message "${getHeader('Subject') || id}"`,
        );
      } catch (err) {
        return finish(false, { ok: false, error: err instanceof Error ? err.message : 'Gmail API error' }, 'Gmail get message error');
      }
    }

    case 'gmail_list_labels': {
      const token = ctx.googleAccessToken?.trim();
      if (!token) {
        return finish(false, { ok: false, code: 'GOOGLE_WORKSPACE_AUTH_REQUIRED', error: 'Connect Gmail in the Cortex MCP Catalog first.' }, 'Blocked gmail_list_labels', 'warning');
      }
      try {
        const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/labels', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await resp.json()) as {
          labels?: Array<{ id: string; name: string; type?: string }>;
          error?: { message?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            { ok: false, status: resp.status, reauth_required: resp.status === 401 || resp.status === 403, error: data.error?.message || `Gmail HTTP ${resp.status}` },
            `Gmail labels failed (HTTP ${resp.status})`,
            'warning',
          );
        }
        const labels = data.labels ?? [];
        return finish(true, { ok: true, live: true, count: labels.length, labels }, `Listed ${labels.length} Gmail label(s)`);
      } catch (err) {
        return finish(false, { ok: false, error: err instanceof Error ? err.message : 'Gmail API error' }, 'Gmail labels error');
      }
    }

    case 'drive_list_files':
    case 'drive_search_files': {
      const token = ctx.googleAccessToken?.trim();
      if (!token) {
        return finish(
          false,
          {
            ok: false,
            code: 'GOOGLE_WORKSPACE_AUTH_REQUIRED',
            error: 'Connect Google Drive in the Cortex MCP Catalog ("Sign in with Google") and pass the X-Google-Access-Token header.',
          },
          `Blocked ${name} — Google Workspace token missing`,
          'warning',
        );
      }
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      const pageSize =
        typeof args['page_size'] === 'number'
          ? Math.min(50, Math.max(1, Math.round(args['page_size'])))
          : 20;
      const qExpr =
        name === 'drive_search_files' && query
          ? query.includes('=') || query.includes('contains')
            ? `${query} and trashed = false`
            : `name contains '${query.replace(/'/g, "\\'")}' and trashed = false`
          : query || 'trashed = false';
      const qs = new URLSearchParams({
        pageSize: String(pageSize),
        fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
        orderBy: 'modifiedTime desc',
        q: qExpr,
      });
      try {
        const resp = await fetch(`https://www.googleapis.com/drive/v3/files?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await resp.json()) as {
          files?: Array<{
            id: string;
            name: string;
            mimeType: string;
            size?: string;
            modifiedTime?: string;
            webViewLink?: string;
          }>;
          error?: { message?: string };
        };
        if (!resp.ok) {
          return finish(
            false,
            { ok: false, status: resp.status, reauth_required: resp.status === 401 || resp.status === 403, error: data.error?.message || `Drive HTTP ${resp.status}` },
            `Drive query failed (HTTP ${resp.status})`,
            'warning',
          );
        }
        const files = data.files ?? [];
        return finish(true, { ok: true, live: true, count: files.length, files }, `Listed ${files.length} Google Drive file(s)`);
      } catch (err) {
        return finish(false, { ok: false, error: err instanceof Error ? err.message : 'Drive API error' }, 'Drive query error');
      }
    }

    case 'drive_get_file_metadata': {
      const token = ctx.googleAccessToken?.trim();
      const fileId = typeof args['file_id'] === 'string' ? args['file_id'].trim() : '';
      if (!token) {
        return finish(false, { ok: false, code: 'GOOGLE_WORKSPACE_AUTH_REQUIRED', error: 'Connect Google Drive in the Cortex MCP Catalog first.' }, 'Blocked drive_get_file_metadata', 'warning');
      }
      if (!fileId) {
        return finish(false, { ok: false, error: '"file_id" is required.' }, 'Missing file_id');
      }
      try {
        const resp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,createdTime,webViewLink,owners(displayName,emailAddress)`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const data = (await resp.json()) as Record<string, unknown> & { error?: { message?: string } };
        if (!resp.ok) {
          return finish(
            false,
            { ok: false, status: resp.status, reauth_required: resp.status === 401 || resp.status === 403, error: data.error?.message || `Drive HTTP ${resp.status}` },
            `Drive metadata failed (HTTP ${resp.status})`,
            'warning',
          );
        }
        return finish(true, { ok: true, live: true, file: data }, `Read Drive metadata for ${fileId}`);
      } catch (err) {
        return finish(false, { ok: false, error: err instanceof Error ? err.message : 'Drive API error' }, 'Drive metadata error');
      }
    }

    case 'cortex.remove_custom_mcp': {
      const id = typeof args['id'] === 'string' ? args['id'].trim() : '';
      const removed = id ? removeCustomMcp(id, ctx.firebaseUser?.uid ?? null) : false;
      return finish(
        removed,
        { ok: removed, id },
        removed ? `Removed custom MCP "${id}"` : `Custom MCP "${id}" not found`,
        removed ? 'ok' : 'warning',
      );
    }

    case 'cortex.create_project':
    case 'create_project':
    case 'create_app': {
      const projName =
        typeof args['name'] === 'string' && args['name'].trim()
          ? args['name'].trim()
          : typeof args['title'] === 'string' && args['title'].trim()
            ? args['title'].trim()
            : '';
      if (!projName) {
        return finish(
          false,
          { error: 'Project "name" is required.' },
          `Invalid ${name} payload — missing name`,
        );
      }
      const description =
        typeof args['description'] === 'string' ? args['description'].trim() : '';
      const html =
        typeof args['html'] === 'string' && args['html'].trim().length > 0
          ? args['html']
          : typeof args['code'] === 'string' && args['code'].trim().length > 0
            ? args['code']
            : typeof args['content'] === 'string' && args['content'].trim().length > 0
              ? args['content']
              : '';
      const files = args['files'] as Array<{ path: string; content: string }>;
      const ttlRaw =
        args['ttl_minutes'] ?? args['ttlMinutes'] ?? args['ttl'] ?? undefined;
      const created = createDisposableProject({
        ownerUid: ctx.firebaseUser?.uid ?? null,
        name: projName,
        description,
        ttlMinutes: ttlRaw,
        html,
        files,
      });

      const sealedToken = sealDisposableProject(created);
      const base = resolveBaseUrl(ctx);
      const bareUrl = `${base}/p/${created.id}`;
      const shareUrl = `${bareUrl}#d=${sealedToken}`;
      const apiUrl =
        sealedToken.length <= 6000
          ? `${base}/api/projects/${created.id}?d=${sealedToken}`
          : `${base}/api/projects/${created.id}`;

      let persistence: 'firestore+stateless_link' | 'stateless_link' = 'stateless_link';
      let persistenceNote =
        'Link contains a signed, compressed, encrypted snapshot that works across every serverless instance and cold start until expiration. Always share the FULL "url" (including #d=...). Sign into the Cortex web app while opening it to also save it to your Firestore Hub list.';

      if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
        const fsRes = await firestoreCreateUserProject(
          created,
          ctx.firebaseUser.uid,
          ctx.firebaseIdToken,
        );
        if (fsRes.ok) {
          persistence = 'firestore+stateless_link';
          persistenceNote =
            'Persisted to Firebase Firestore under your verified account UID AND sealed into the shareable link.';
        } else {
          persistenceNote = `Sealed stateless link ready (Firestore write failed: ${fsRes.error || 'unknown error'}). Share the FULL "url" including #d=...`;
        }
      }

      return finish(
        true,
        {
          ok: true,
          live: true,
          created: true,
          is_disposable: true,
          id: created.id,
          name: created.name,
          description: created.description,
          url: shareUrl,
          share_url: shareUrl,
          short_url: persistence === 'firestore+stateless_link' ? bareUrl : undefined,
          api_url: apiUrl,
          ttl_minutes: created.ttlMinutes,
          created_at: created.createdAt,
          expires_at: created.expiresAt,
          files_count: created.files.length,
          persistence,
          persistence_note: persistenceNote,
          share_instruction:
            'Always provide the exact full "url" (including the #d=... fragment) to the user so it opens reliably for the full lifetime.',
        },
        `Created project "${created.name}" (${persistence}) → ${bareUrl}`,
        'ok',
      );
    }

    case 'cortex.list_projects':
    case 'list_projects':
    case 'list_account_apps': {
      const base = resolveBaseUrl(ctx);
      const byId = new Map<string, ReturnType<typeof listDisposableProjects>[number]>();
      let firestoreSynced = false;
      let persistenceNote = 'Showing in-memory projects on this server instance.';

      if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
        const fsList = await firestoreListUserProjects(
          ctx.firebaseUser.uid,
          ctx.firebaseIdToken,
        );
        if (fsList.ok) {
          firestoreSynced = true;
          persistenceNote = 'Merged Firebase Firestore projects with in-memory server cache.';
          for (const p of fsList.projects) {
            upsertDisposableProject(p);
            byId.set(p.id, p);
          }
        } else {
          persistenceNote = `Firestore query unavailable (${fsList.error || 'unknown error'}); showing in-memory cache.`;
        }
      } else {
        persistenceNote =
          'No Firebase ID token attached; showing in-memory server cache only. Pass a Firebase ID token to list durable Firestore projects.';
      }

      for (const p of listDisposableProjects(ctx.firebaseUser?.uid ?? null)) {
        if (!byId.has(p.id)) byId.set(p.id, p);
      }

      const list = Array.from(byId.values())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((p) => {
          const sealed = sealDisposableProject(p);
          return {
            id: p.id,
            name: p.name,
            description: p.description,
            url: `${base}/p/${p.id}#d=${sealed}`,
            api_url:
              sealed.length <= 6000
                ? `${base}/api/projects/${p.id}?d=${sealed}`
                : `${base}/api/projects/${p.id}`,
            ttl_minutes: p.ttlMinutes,
            created_at: p.createdAt,
            expires_at: p.expiresAt,
            files_count: p.files.length,
          };
        });
      return finish(
        true,
        {
          ok: true,
          live: true,
          firestore_synced: firestoreSynced,
          persistence_note: persistenceNote,
          count: list.length,
          projects: list,
        },
        `Listed ${list.length} active project(s)${firestoreSynced ? ' (Firestore + cache)' : ' (memory cache)'}`,
      );
    }

    case 'get_project':
    case 'read_account_app':
    case 'export_project': {
      const id =
        typeof args['project_id'] === 'string' && args['project_id'].trim()
          ? args['project_id'].trim()
          : typeof args['id'] === 'string' && args['id'].trim()
            ? args['id'].trim()
            : typeof args['app_id'] === 'string' && args['app_id'].trim()
              ? args['app_id'].trim()
              : '';
      const sealedToken =
        extractSealedTokenFromUrlOrValue(args['token']) ||
        extractSealedTokenFromUrlOrValue(args['url']) ||
        extractSealedTokenFromUrlOrValue(args['share_url']) ||
        null;

      if (!id && !sealedToken) {
        return finish(
          false,
          { ok: false, live: false, error: 'Provide "project_id" (or "id") or a full project "url".' },
          `Invalid ${name} payload — missing project id`,
        );
      }

      let found = id
        ? getDisposableProject(id)
        : { found: false, expired: false, project: null };
      if (found.revoked) {
        return finish(
          false,
          { ok: false, live: true, revoked: true, id, error: 'This project link has been revoked and deleted.' },
          `Project "${id}" was revoked`,
          'warning',
        );
      }
      let source: 'memory' | 'firestore' | 'stateless_link' = 'memory';

      if (!found.found && !found.expired && id) {
        const fsLookup = await firestoreGetDisposableProject(id);
        if (fsLookup.expired) {
          return finish(
            false,
            { ok: false, live: true, expired: true, id, error: 'This project has expired.' },
            `Project "${id}" has expired`,
            'warning',
          );
        }
        if (fsLookup.found && fsLookup.project) {
          upsertDisposableProject(fsLookup.project);
          found = { found: true, expired: false, project: fsLookup.project };
          source = 'firestore';
        }
      }

      if (!found.found && !found.expired && sealedToken) {
        const unsealed = unsealDisposableProject(sealedToken, id || undefined);
        if (unsealed.ok) {
          if (isProjectRevoked(unsealed.project.id)) {
            return finish(
              false,
              { ok: false, live: true, revoked: true, id: unsealed.project.id, error: 'This project link has been revoked and deleted.' },
              `Project "${unsealed.project.id}" was revoked`,
              'warning',
            );
          }
          if (unsealed.expired) {
            return finish(
              false,
              { ok: false, live: true, expired: true, id: unsealed.project.id, error: 'This project has expired.' },
              `Project "${unsealed.project.id}" has expired`,
              'warning',
            );
          }
          upsertDisposableProject(unsealed.project);
          found = { found: true, expired: false, project: unsealed.project };
          source = 'stateless_link';
        }
      }

      if (found.expired) {
        return finish(
          false,
          { ok: false, live: true, expired: true, id, error: 'This project has expired.' },
          `Project "${id}" has expired`,
          'warning',
        );
      }
      if (!found.found || !found.project) {
        return finish(
          false,
          { ok: false, live: true, found: false, id, error: `Project "${id}" not found.` },
          `Project "${id}" not found`,
          'warning',
        );
      }

      const proj = found.project;
      const base = resolveBaseUrl(ctx);
      const sealed = sealDisposableProject(proj);
      return finish(
        true,
        {
          ok: true,
          live: true,
          source,
          id: proj.id,
          name: proj.name,
          description: proj.description,
          url: `${base}/p/${proj.id}#d=${sealed}`,
          api_url:
            sealed.length <= 6000
              ? `${base}/api/projects/${proj.id}?d=${sealed}`
              : `${base}/api/projects/${proj.id}`,
          ttl_minutes: proj.ttlMinutes,
          created_at: proj.createdAt,
          expires_at: proj.expiresAt,
          files_count: proj.files.length,
          ...(name === 'export_project' || args['include_files'] !== false
            ? { files: proj.files, html: proj.html }
            : { file_paths: proj.files.map((f) => f.path) }),
        },
        `Loaded project "${proj.name}" from ${source} (${proj.files.length} files)`,
      );
    }

    case 'write_project_file':
    case 'patch_account_app_file': {
      const id =
        typeof args['project_id'] === 'string' && args['project_id'].trim()
          ? args['project_id'].trim()
          : typeof args['id'] === 'string' && args['id'].trim()
            ? args['id'].trim()
            : typeof args['app_id'] === 'string' && args['app_id'].trim()
              ? args['app_id'].trim()
              : '';
      const filePath =
        typeof args['path'] === 'string' && args['path'].trim()
          ? args['path'].trim()
          : typeof args['file_path'] === 'string' && args['file_path'].trim()
            ? args['file_path'].trim()
            : '';
      const content = typeof args['content'] === 'string' ? args['content'] : null;

      if (!id || !filePath || content === null) {
        return finish(
          false,
          { ok: false, live: false, error: 'Required fields: "project_id" (or "id"), "path", and "content".' },
          `Invalid ${name} payload`,
        );
      }

      // Warm cache from Firestore or sealed token if this instance doesn't hold the project yet
      let existing = getDisposableProject(id);
      const sealedToken =
        extractSealedTokenFromUrlOrValue(args['token']) ||
        extractSealedTokenFromUrlOrValue(args['url']) ||
        extractSealedTokenFromUrlOrValue(args['share_url']) ||
        null;

      if (!existing.found && !existing.expired) {
        const fsLookup = await firestoreGetDisposableProject(id);
        if (fsLookup.found && fsLookup.project) {
          upsertDisposableProject(fsLookup.project);
          existing = { found: true, expired: false, project: fsLookup.project };
        }
      }
      if (!existing.found && !existing.expired && sealedToken) {
        const unsealed = unsealDisposableProject(sealedToken, id);
        if (unsealed.ok && !unsealed.expired) {
          upsertDisposableProject(unsealed.project);
          existing = { found: true, expired: false, project: unsealed.project };
        }
      }

      if (!existing.found || !existing.project) {
        return finish(
          false,
          { ok: false, live: true, id, error: `Project "${id}" not found or expired.` },
          `Project "${id}" not found for ${name}`,
          'warning',
        );
      }

      const updated = updateDisposableProjectFile(
        id,
        filePath,
        content,
        ctx.firebaseUser?.uid ?? null,
      );
      if (!updated) {
        return finish(
          false,
          { ok: false, live: true, id, error: 'Could not update project file (unauthorized or expired).' },
          `Blocked ${name} on "${id}"`,
          'warning',
        );
      }

      const base = resolveBaseUrl(ctx);
      const sealedUpdated = sealDisposableProject(updated);
      const updatedShareUrl = `${base}/p/${updated.id}#d=${sealedUpdated}`;
      return finish(
        true,
        {
          ok: true,
          live: true,
          id: updated.id,
          name: updated.name,
          path: filePath,
          url: updatedShareUrl,
          share_url: updatedShareUrl,
          api_url:
            sealedUpdated.length <= 6000
              ? `${base}/api/projects/${updated.id}?d=${sealedUpdated}`
              : `${base}/api/projects/${updated.id}`,
          files_count: updated.files.length,
          persistence: 'stateless_link',
          firestore_immutable: true,
          persistence_note:
            'Updated in memory and re-sealed into a fresh shareable link. Share the new FULL "url" (including #d=...) so recipients see the updated file across all serverless cold starts.',
        },
        `Updated "${filePath}" on project "${updated.name}" (new sealed link issued)`,
        'ok',
      );
    }

    case 'cortex.delete_project':
    case 'delete_project':
    case 'cortex.revoke_project':
    case 'revoke_project': {
      const id =
        typeof args['project_id'] === 'string' && args['project_id'].trim()
          ? args['project_id'].trim()
          : typeof args['id'] === 'string' && args['id'].trim()
            ? args['id'].trim()
            : '';
      if (!id) {
        return finish(false, { ok: false, error: 'Project "id" is required.' }, 'Missing project id');
      }
      const deletedMem = deleteDisposableProject(id, ctx.firebaseUser?.uid ?? null);
      const revoked = revokeDisposableProject(id, ctx.firebaseUser?.uid ?? null);
      let deletedFirestore = false;
      let firestoreError: string | undefined;

      if (ctx.firebaseIdToken) {
        const fsDel = await firestoreDeleteUserProject(id, ctx.firebaseIdToken);
        deletedFirestore = fsDel.ok;
        firestoreError = fsDel.error;
      }

      const ok = revoked || deletedMem || deletedFirestore;
      return finish(
        ok,
        {
          ok,
          live: true,
          id,
          revoked,
          deleted_memory: deletedMem,
          deleted_firestore: deletedFirestore,
          ...(firestoreError ? { firestore_error: firestoreError } : {}),
          note: deletedFirestore
            ? 'Project deleted from Firestore and revoked in server cache.'
            : 'Project revoked and removed from this server instance. Pass a Firebase ID token or revoke in the Cortex Hub to also remove any Firestore copy.',
        },
        ok
          ? `Revoked & deleted project "${id}" (memory=${deletedMem}, firestore=${deletedFirestore})`
          : `Project "${id}" could not be revoked (unauthorized)`,
        ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.search_projects':
    case 'search_projects': {
      const base = resolveBaseUrl(ctx);
      const queryStr =
        typeof args['query'] === 'string'
          ? args['query']
          : typeof args['q'] === 'string'
            ? args['q']
            : '';
      const extension = typeof args['extension'] === 'string' ? args['extension'] : undefined;
      const hasHtml = Boolean(args['has_html']);
      const limit = typeof args['limit'] === 'number' ? args['limit'] : 50;

      const byId = new Map<string, ReturnType<typeof listDisposableProjects>[number]>();
      let firestoreSynced = false;
      if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
        const fsList = await firestoreListUserProjects(ctx.firebaseUser.uid, ctx.firebaseIdToken);
        if (fsList.ok) {
          firestoreSynced = true;
          for (const p of fsList.projects) {
            if (!isProjectRevoked(p.id)) {
              upsertDisposableProject(p);
              byId.set(p.id, p);
            }
          }
        }
      }
      for (const p of listDisposableProjects(ctx.firebaseUser?.uid ?? null)) {
        if (!byId.has(p.id)) byId.set(p.id, p);
      }

      const matches = searchDisposableProjects({
        ownerUid: ctx.firebaseUser?.uid ?? null,
        query: queryStr,
        extension,
        hasHtml,
        limit,
        source: Array.from(byId.values()),
      }).map((p) => {
        const sealed = sealDisposableProject(p);
        return {
          id: p.id,
          name: p.name,
          description: p.description,
          url: `${base}/p/${p.id}#d=${sealed}`,
          api_url:
            sealed.length <= 6000
              ? `${base}/api/projects/${p.id}?d=${sealed}`
              : `${base}/api/projects/${p.id}`,
          ttl_minutes: p.ttlMinutes,
          created_at: p.createdAt,
          expires_at: p.expiresAt,
          files_count: p.files.length,
          file_paths: p.files.map((f) => f.path),
        };
      });

      return finish(
        true,
        {
          ok: true,
          live: true,
          query: queryStr,
          firestore_synced: firestoreSynced,
          count: matches.length,
          projects: matches,
        },
        `Searched projects for "${queryStr || '*'}" → ${matches.length} match(es)`,
      );
    }

    case 'cortex.sandbox_capabilities':
    case 'sandbox_capabilities': {
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const caps = useVm
        ? await vmGetSandboxCapabilities(ownerUid, Boolean(args['refresh']))
        : getSandboxCapabilities(Boolean(args['refresh']));
      return finish(
        true,
        {
          ...(caps as unknown as Record<string, unknown>),
          executionTarget: useVm ? 'instabox_vm' : 'local_container',
        },
        `Sandbox capabilities (${useVm ? 'VM' : 'local'}): python=${caps.python.available} (${caps.python.version || 'none'}), ffmpeg=${caps.ffmpeg.available}`,
      );
    }

    case 'cortex.sandbox_run_python':
    case 'sandbox_run_python': {
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      const code =
        typeof args['code'] === 'string'
          ? args['code']
          : typeof args['script'] === 'string'
            ? args['script']
            : undefined;
      const timeoutMs =
        typeof args['timeout_ms'] === 'number'
          ? args['timeout_ms']
          : typeof args['timeout'] === 'number'
            ? args['timeout']
            : undefined;
      const opts = {
        code,
        scriptPath: typeof args['script_path'] === 'string' ? args['script_path'] : undefined,
        args: Array.isArray(args['args']) ? (args['args'] as string[]) : undefined,
        timeoutMs,
      };
      const result = useVm
        ? await vmRunSandboxPython(ownerUid, sessionId, opts)
        : await runSandboxPython(sessionId, opts);
      return finish(
        result.ok,
        { session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
        result.ok
          ? `Python executed in ${sessionId} (${useVm ? 'VM' : 'local'}, ${result.durationMs}ms, ${result.artifacts.length} artifact(s))`
          : `Python execution failed in ${sessionId}: ${result.error || result.stderr.slice(0, 120) || `exit ${result.exitCode}`}`,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.sandbox_run_node':
    case 'sandbox_run_node': {
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      const code =
        typeof args['code'] === 'string'
          ? args['code']
          : typeof args['script'] === 'string'
            ? args['script']
            : undefined;
      const timeoutMs =
        typeof args['timeout_ms'] === 'number'
          ? args['timeout_ms']
          : typeof args['timeout'] === 'number'
            ? args['timeout']
            : undefined;
      const opts = {
        code,
        scriptPath: typeof args['script_path'] === 'string' ? args['script_path'] : undefined,
        args: Array.isArray(args['args']) ? (args['args'] as string[]) : undefined,
        timeoutMs,
      };
      const result = useVm
        ? await vmRunSandboxNode(ownerUid, sessionId, opts)
        : await runSandboxNode(sessionId, opts);
      return finish(
        result.ok,
        { session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
        result.ok
          ? `Node.js executed in ${sessionId} (${useVm ? 'VM' : 'local'}, ${result.durationMs}ms, ${result.artifacts.length} artifact(s))`
          : `Node.js execution failed in ${sessionId}: ${result.error || result.stderr.slice(0, 120) || `exit ${result.exitCode}`}`,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'run_sandbox_terminal': {
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      const language = typeof args['language'] === 'string' ? args['language'].toLowerCase().trim() : '';
      const rawCode =
        typeof args['code'] === 'string'
          ? args['code']
          : typeof args['script'] === 'string'
            ? args['script']
            : '';
      const rawCommand =
        typeof args['command'] === 'string'
          ? args['command']
          : typeof args['cmd'] === 'string'
            ? args['cmd']
            : '';
      const timeoutMs =
        typeof args['timeout_ms'] === 'number'
          ? args['timeout_ms']
          : typeof args['timeout'] === 'number'
            ? args['timeout']
            : undefined;

      if (language === 'node' || language === 'js' || language === 'javascript') {
        const opts = {
          code: rawCode || rawCommand,
          args: Array.isArray(args['args']) ? (args['args'] as string[]) : undefined,
          timeoutMs,
        };
        const result = useVm
          ? await vmRunSandboxNode(ownerUid, sessionId, opts)
          : await runSandboxNode(sessionId, opts);
        return finish(
          result.ok,
          { session_id: sessionId, runtime: 'node', executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
          result.ok
            ? `Node.js executed via run_sandbox_terminal in ${sessionId} (${result.durationMs}ms)`
            : `Node.js failed via run_sandbox_terminal: ${result.error || `exit ${result.exitCode}`}`,
          result.ok ? 'ok' : 'warning',
        );
      }

      if (language === 'python' || (rawCode && !rawCommand)) {
        const opts = {
          code: rawCode || rawCommand,
          args: Array.isArray(args['args']) ? (args['args'] as string[]) : undefined,
          timeoutMs,
        };
        const result = useVm
          ? await vmRunSandboxPython(ownerUid, sessionId, opts)
          : await runSandboxPython(sessionId, opts);
        return finish(
          result.ok,
          { session_id: sessionId, runtime: 'python', executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
          result.ok
            ? `Python executed via run_sandbox_terminal in ${sessionId} (${result.durationMs}ms)`
            : `Python failed via run_sandbox_terminal: ${result.error || `exit ${result.exitCode}`}`,
          result.ok ? 'ok' : 'warning',
        );
      }

      if (!rawCommand.trim()) {
        return finish(
          false,
          { ok: false, session_id: sessionId, error: 'Provide "command" (or "code" with language="node" or "python").' },
          'Missing command for run_sandbox_terminal',
        );
      }

      const result = useVm
        ? await vmRunSandboxCommand(ownerUid, sessionId, rawCommand, timeoutMs)
        : await runSandboxCommand(sessionId, rawCommand, timeoutMs);
      return finish(
        result.ok,
        { session_id: sessionId, runtime: 'shell', executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
        result.ok
          ? `Executed "${rawCommand.slice(0, 60)}" in ${sessionId} (${result.durationMs}ms)`
          : `Sandbox terminal command failed: ${result.error || `exit ${result.exitCode}`}`,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.sandbox_exec':
    case 'sandbox_exec': {
      const command =
        typeof args['command'] === 'string'
          ? args['command']
          : typeof args['cmd'] === 'string'
            ? args['cmd']
            : '';
      if (!command.trim()) {
        return finish(false, { ok: false, error: '"command" is required.' }, 'Missing sandbox command');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      const tMs = typeof args['timeout_ms'] === 'number' ? args['timeout_ms'] : undefined;
      const result = useVm
        ? await vmRunSandboxCommand(ownerUid, sessionId, command, tMs)
        : await runSandboxCommand(sessionId, command, tMs);
      return finish(
        result.ok,
        { session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', ...result },
        result.ok
          ? `Executed "${command.slice(0, 60)}" in ${sessionId} (${result.durationMs}ms)`
          : `Sandbox command failed: ${result.error || `exit ${result.exitCode}`}`,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.sandbox_write_file':
    case 'sandbox_write_file': {
      const filePath = typeof args['path'] === 'string' ? args['path'].trim() : '';
      if (!filePath) {
        return finish(false, { ok: false, error: '"path" is required.' }, 'Missing sandbox file path');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      try {
        const input = {
          content: typeof args['content'] === 'string' ? args['content'] : undefined,
          base64: typeof args['base64'] === 'string' ? args['base64'] : undefined,
        };
        const file = useVm
          ? (await vmWriteSandboxFile(ownerUid, sessionId, filePath, input)).file
          : writeSandboxFile(sessionId, filePath, input);
        return finish(
          true,
          { ok: true, session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', file },
          `Wrote "${file.path}" (${file.size} bytes) to sandbox ${sessionId}`,
        );
      } catch (err) {
        return finish(
          false,
          { ok: false, session_id: sessionId, error: err instanceof Error ? err.message : 'Write failed' },
          'Sandbox file write failed',
        );
      }
    }

    case 'cortex.sandbox_list_files':
    case 'sandbox_list_files': {
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : (useVm ? await vmEnsureSandboxSession(ownerUid) : ensureSandboxSession({ ownerUid })).id;
      const files = useVm ? await vmListSandboxFiles(ownerUid, sessionId) : listSandboxFiles(sessionId);
      return finish(
        true,
        { ok: true, session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', count: files.length, files },
        `Listed ${files.length} file(s) in sandbox ${sessionId}`,
      );
    }

    case 'cortex.sandbox_read_file':
    case 'sandbox_read_file': {
      const filePath = typeof args['path'] === 'string' ? args['path'].trim() : '';
      const sessionId = typeof args['session_id'] === 'string' ? args['session_id'].trim() : '';
      if (!sessionId || !filePath) {
        return finish(false, { ok: false, error: 'Both "session_id" and "path" are required.' }, 'Missing params');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      try {
        const data = useVm
          ? await vmReadSandboxFile(ownerUid, sessionId, filePath, { asBase64: Boolean(args['as_base64']) })
          : readSandboxFile(sessionId, filePath, { asBase64: Boolean(args['as_base64']) });
        return finish(
          true,
          { ok: true, session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', ...data },
          `Read "${filePath}" from sandbox ${sessionId}`,
        );
      } catch (err) {
        return finish(
          false,
          { ok: false, session_id: sessionId, error: err instanceof Error ? err.message : 'Read failed' },
          'Sandbox read failed',
        );
      }
    }

    case 'cortex.sandbox_analyze_media':
    case 'sandbox_analyze_media': {
      const filePath = typeof args['path'] === 'string' ? args['path'].trim() : '';
      const sessionId = typeof args['session_id'] === 'string' ? args['session_id'].trim() : '';
      if (!sessionId || !filePath) {
        return finish(false, { ok: false, error: 'Both "session_id" and "path" are required.' }, 'Missing params');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      try {
        const opts = {
          extractFrame: Boolean(args['extract_frame']),
          frameAtSeconds: typeof args['frame_at_seconds'] === 'number' ? args['frame_at_seconds'] : 0,
        };
        const analysis = useVm
          ? await vmAnalyzeSandboxMedia(ownerUid, sessionId, filePath, opts)
          : await analyzeSandboxMedia(sessionId, filePath, opts);
        return finish(
          true,
          { session_id: sessionId, executionTarget: useVm ? 'instabox_vm' : 'local_container', ...analysis },
          `Analyzed "${filePath}" (${analysis.file.kind}, ${analysis.file.size} bytes)`,
        );
      } catch (err) {
        return finish(
          false,
          { ok: false, session_id: sessionId, error: err instanceof Error ? err.message : 'Analysis failed' },
          'Sandbox media analysis failed',
        );
      }
    }

    case 'cortex.sandbox_attach_project':
    case 'sandbox_attach_project': {
      const projectId = typeof args['project_id'] === 'string' ? args['project_id'].trim() : '';
      if (!projectId) {
        return finish(false, { ok: false, error: '"project_id" is required.' }, 'Missing project_id');
      }
      const sealedUrl = extractSealedTokenFromUrlOrValue(args['url'] ?? args['token']);
      let lookup = getDisposableProject(projectId);
      if (lookup.revoked) {
        return finish(false, { ok: false, revoked: true, error: 'Project has been revoked.' }, 'Project revoked');
      }
      if (!lookup.found && !lookup.expired) {
        const fsLookup = await firestoreGetDisposableProject(projectId);
        if (fsLookup.found && fsLookup.project) {
          upsertDisposableProject(fsLookup.project);
          lookup = { found: true, expired: false, project: fsLookup.project };
        }
      }
      if (!lookup.found && !lookup.expired && sealedUrl) {
        const unsealed = unsealDisposableProject(sealedUrl, projectId);
        if (unsealed.ok && !unsealed.expired) {
          upsertDisposableProject(unsealed.project);
          lookup = { found: true, expired: false, project: unsealed.project };
        }
      }
      if (!lookup.found || !lookup.project) {
        return finish(false, { ok: false, error: `Project "${projectId}" not found or expired.` }, 'Project not found');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const sessionId =
        typeof args['session_id'] === 'string' && args['session_id'].trim()
          ? args['session_id'].trim()
          : '';
      const attached = useVm
        ? await vmAttachProjectToSandbox(ownerUid, sessionId, lookup.project)
        : attachProjectToSandbox(sessionId, lookup.project);
      return finish(
        true,
        {
          ok: true,
          executionTarget: useVm ? 'instabox_vm' : 'local_container',
          session: attached.session,
          files_attached: attached.filesWritten.length,
          files: attached.filesWritten,
        },
        `Attached project "${lookup.project.name}" (${attached.filesWritten.length} files) to sandbox ${attached.session.id}`,
      );
    }

    case 'cortex.sandbox_export_project':
    case 'sandbox_export_project': {
      const sessionId = typeof args['session_id'] === 'string' ? args['session_id'].trim() : '';
      if (!sessionId) {
        return finish(false, { ok: false, error: '"session_id" is required.' }, 'Missing session_id');
      }
      const ownerUid = ctx.firebaseUser?.uid ?? null;
      const useVm = isVmSandboxAvailable(ownerUid, vmOwnerEmail);
      const collected = useVm
        ? await vmCollectSandboxFilesForProject(ownerUid, sessionId)
        : collectSandboxFilesForProject(sessionId);
      const projName =
        typeof args['name'] === 'string' && args['name'].trim()
          ? args['name'].trim()
          : `sandbox-${sessionId}`;
      const description =
        typeof args['description'] === 'string' ? args['description'].trim() : 'Exported from Cortex Sandbox';
      const created = createDisposableProject({
        ownerUid,
        name: projName,
        description,
        ttlMinutes: args['ttl_minutes'] ?? 60,
        html: collected.html,
        files: collected.files,
      });

      let persistence: 'firestore+stateless_link' | 'stateless_link' = 'stateless_link';
      if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
        const fsRes = await firestoreCreateUserProject(created, ctx.firebaseUser.uid, ctx.firebaseIdToken);
        if (fsRes.ok) persistence = 'firestore+stateless_link';
      }
      const sealed = sealDisposableProject(created);
      const base = resolveBaseUrl(ctx);
      const shareUrl = `${base}/p/${created.id}#d=${sealed}`;
      return finish(
        true,
        {
          ok: true,
          id: created.id,
          name: created.name,
          url: shareUrl,
          share_url: shareUrl,
          files_count: created.files.length,
          skipped_binary_count: collected.skippedBinaryCount,
          ttl_minutes: created.ttlMinutes,
          expires_at: created.expiresAt,
          persistence,
        },
        `Exported sandbox ${sessionId} to project "${created.name}" (${created.files.length} files)`,
      );
    }

    case 'inspect_database_schema': {
      const target = getFirestoreTargetInfo();
      const collectionCounts: Record<string, number | string> = {};
      if (ctx.firebaseUser?.uid && ctx.firebaseIdToken) {
        const collections = ['connections', 'memories', 'mcpTokens', 'activity', 'customMcps'] as const;
        await Promise.all(
          collections.map(async (c) => {
            const res = await firestoreGetUserCollectionSummary(
              ctx.firebaseUser!.uid,
              ctx.firebaseIdToken!,
              c,
            );
            collectionCounts[c] = res.ok ? res.count : `error: ${res.error || 'unavailable'}`;
          }),
        );
      }
      return finish(
        true,
        {
          ok: true,
          live: true,
          database: 'Cloud Firestore (REST)',
          project_id: target.projectId || getFirebaseProjectId(),
          database_id: target.databaseId,
          rest_configured: target.restConfigured,
          firebase_id_token_present: Boolean(ctx.firebaseIdToken),
          collections: [
            'users/{uid}/connections',
            'users/{uid}/memories',
            'users/{uid}/mcpTokens',
            'users/{uid}/activity',
            'users/{uid}/customMcps',
            'users/{uid}/secrets (owner-only get, no list)',
            'disposableProjects/{projectId} (public get by id, owner-only list/create/delete, immutable update)',
          ],
          ...(Object.keys(collectionCounts).length > 0 ? { user_collection_counts: collectionCounts } : {}),
          note: ctx.firebaseIdToken
            ? 'Live collection counts queried using your verified Firebase ID token.'
            : 'No Firebase ID token attached; returning schema metadata only.',
        },
        `Inspected Firestore schema (${target.projectId || 'unconfigured'})`,
      );
    }

    case 'cortex.query_firebase_collections': {
      const allowed = ['connections', 'memories', 'mcpTokens', 'activity', 'customMcps'] as const;
      const requested = typeof args['collection'] === 'string' ? args['collection'].trim() : '';
      if (!allowed.includes(requested as (typeof allowed)[number])) {
        return finish(
          false,
          { ok: false, error: `Choose one of: ${allowed.join(', ')}` },
          'Invalid collection name for cortex.query_firebase_collections',
        );
      }
      if (!ctx.firebaseUser?.uid || !ctx.firebaseIdToken) {
        return finish(
          false,
          {
            ok: false,
            live: false,
            error: 'A verified Firebase ID token is required to read owner-isolated Firestore collections.',
          },
          'Blocked cortex.query_firebase_collections — missing Firebase ID token',
          'warning',
        );
      }
      const result = await firestoreGetUserCollectionSummary(
        ctx.firebaseUser.uid,
        ctx.firebaseIdToken,
        requested as (typeof allowed)[number],
      );
      return finish(
        result.ok,
        {
          ok: result.ok,
          live: true,
          collection: requested,
          count: result.count,
          items: result.items,
          ...(result.error ? { error: result.error } : {}),
        },
        result.ok
          ? `Queried Firestore users/{uid}/${requested} (${result.count} docs)`
          : `Firestore query failed: ${result.error}`,
        result.ok ? 'ok' : 'warning',
      );
    }

    case 'cortex.invoke_external_mcp': {
      const mcpId = typeof args['external_mcp'] === 'string' ? args['external_mcp'].trim() : '';
      const toolName = typeof args['tool'] === 'string' ? args['tool'].trim() : '';
      const mcp = EXTERNAL_MCPS.find((m) => m.id === mcpId);
      if (!mcp) {
        return finish(
          false,
          { ok: false, error: `Unknown external MCP "${mcpId}". Valid IDs: ${EXTERNAL_MCPS.map((m) => m.id).join(', ')}` },
          `Unknown external MCP "${mcpId}"`,
        );
      }
      if (!toolName) {
        return finish(
          false,
          { ok: false, error: '"tool" is required for cortex.invoke_external_mcp.', sample_tools: mcp.sampleTools },
          `Missing tool name for ${mcp.id}`,
        );
      }
      if ((ctx._dispatchDepth ?? 0) >= 2 || toolName === 'cortex.invoke_external_mcp' || toolName === 'invoke_external_mcp') {
        return finish(
          false,
          { ok: false, error: 'Recursive invocation of cortex.invoke_external_mcp is not allowed.' },
          'Blocked recursive cortex.invoke_external_mcp call',
          'warning',
        );
      }
      if (mcp.id === 'github') {
        const gh = resolveGithubStatus(ctx);
        if (!gh.verified && !gh.live_token_available) {
          return finish(
            false,
            { ok: false, error: 'GitHub PKCE consent must be verified before invoking GitHub MCP tools.', details: gh },
            `Blocked ${mcp.id}.${toolName} — PKCE required`,
            'warning',
          );
        }
      }
      if (mcp.id === 'vercel') {
        const vc = resolveVercelStatus(ctx);
        if (!vc.verified) {
          return finish(
            false,
            { ok: false, error: 'VERCEL_TOKEN must be configured before invoking Vercel MCP tools.', details: vc },
            `Blocked ${mcp.id}.${toolName} — Vercel Token required`,
            'warning',
          );
        }
      }

      const rawParams = args['params'] ?? args['arguments'] ?? args['args'];
      const forwardedParams =
        rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
          ? (rawParams as Record<string, unknown>)
          : {};

      const resolvedTool = resolveDispatchTarget(mcp.id, toolName);
      if (!resolvedTool) {
        return finish(
          false,
          {
            ok: false,
            routed_via: '/api/mcp',
            external_mcp: mcp.id,
            display_name: mcp.name,
            tool: toolName,
            status: 'not_implemented',
            error: `Tool "${toolName}" is not directly executable under "${mcp.id}". Call it directly via tools/call using its registered name (e.g. ${mcp.sampleTools.join(', ')}).`,
            sample_tools: mcp.sampleTools,
          },
          `No executable handler for ${mcp.id}.${toolName}`,
          'warning',
        );
      }

      const dispatchArgs =
        resolvedTool === 'uipc_vm' && typeof forwardedParams['action'] !== 'string'
          ? {
              ...forwardedParams,
              action:
                toolName === 'uipc_vm.push_event' || toolName === 'uipc_vm.announce'
                  ? 'announce'
                  : toolName === 'uipc_vm.get_session' || toolName === 'uipc_vm.status'
                    ? 'status'
                    : toolName === 'uipc_vm.close_session'
                      ? 'close'
                      : toolName === 'uipc_vm.list'
                        ? 'list'
                        : toolName === 'uipc_vm.instructions'
                          ? 'instructions'
                          : toolName === 'uipc_vm.screenshot'
                            ? 'screenshot'
                            : 'start',
            }
          : forwardedParams;

      const dispatched = await executeMcpToolCall(resolvedTool, dispatchArgs, {
        ...ctx,
        _dispatchDepth: (ctx._dispatchDepth ?? 0) + 1,
      });
      const downstreamStatus =
        typeof dispatched.data['status'] === 'string'
          ? dispatched.data['status']
          : dispatched.ok
            ? 'completed'
            : 'error';
      return finish(
        dispatched.ok,
        {
          routed_via: '/api/mcp',
          external_mcp: mcp.id,
          display_name: mcp.name,
          is_primary: mcp.isPrimary,
          tool: toolName,
          resolved_tool: resolvedTool,
          firebase_uid: ctx.firebaseUser?.uid ?? null,
          dispatch_status: dispatched.ok ? 'dispatched' : 'error',
          ...dispatched.data,
          status: downstreamStatus,
          result: dispatched.data,
        },
        dispatched.ok
          ? `Dispatched ${mcp.id} → ${resolvedTool} through /api/mcp`
          : `Failed ${mcp.id} → ${resolvedTool} through /api/mcp`,
        dispatched.ok ? 'ok' : 'warning',
      );
    }

    case 'get_env_status':
    case 'scan_env_requirements':
    case 'validate_env_variables': {
      const vc = resolveVercelStatus(ctx);
      const gh = resolveGithubStatus(ctx);
      const vars = getEnvReadiness().map((v) => {
        if (v.key === 'VERCEL_TOKEN' && vc.verified) {
          return {
            ...v,
            configured: true,
            source: vc.auth_mode === 'user_token' ? 'user_token' : 'env',
            note: vc.auth_mode === 'user_token'
              ? `Connected via personal Vercel token (${vc.account?.username || 'verified'}).`
              : v.note,
          };
        }
        return { ...v, source: v.configured ? 'env' : 'missing' };
      });
      return finish(
        true,
        {
          configured_count: vars.filter((v) => v.configured).length,
          total_count: vars.length,
          vercel_token_source: vc.verified ? (vc.auth_mode === 'user_token' ? 'user_token' : 'env') : 'none',
          github_live_token_available: gh.live_token_available,
          variables: vars,
        },
        `Checked environment readiness (${vars.filter((v) => v.configured).length}/${vars.length} configured)`,
      );
    }

    case 'get_provider_health': {
      const gh = resolveGithubStatus(ctx);
      const vc = resolveVercelStatus(ctx);
      return finish(
        true,
        {
          firebase_auth: { project_id: getFirebaseProjectId(), configured: Boolean(getFirebaseProjectId()) },
          github: {
            connected: gh.connected || gh.live_token_available,
            pkce_verified: gh.verified,
            live_token_available: gh.live_token_available,
            account: gh.account || null,
          },
          vercel: {
            connected: vc.connected,
            verified: vc.verified,
            token_configured: vc.token_configured,
            account: vc.account?.username || null,
          },
          gateway: { status: 'online', endpoint: '/api/mcp' },
        },
        'Checked provider health',
      );
    }

    case 'get_available_tools':
    case 'get_cortex_capabilities': {
      return finish(
        true,
        {
          gateway_tool_count: GATEWAY_TOOL_DEFINITIONS.length,
          platform_tool_count: CORTEX_PLATFORM_TOOLS.length,
          external_mcp_count: EXTERNAL_MCPS.length,
          primary_mcps: PRIMARY_MCPS,
          tools: getAllMcpTools().map((t) => t.name),
        },
        `Returned ${GATEWAY_TOOL_DEFINITIONS.length + CORTEX_PLATFORM_TOOLS.length} Cortex tools`,
      );
    }

    // ---- InstaBox Cloud VM & Computer Use Tools (Strictly gated by owner allowlist or personal InstaBox API key) ----
    case 'vm_list_machines': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const res = await listInstaboxMachines(vmOwnerUid, vmOwnerEmail);
      return finish(
        res.ok,
        res as unknown as Record<string, unknown>,
        res.ok ? `Listed ${res.machines.length} InstaBox VM(s)` : `InstaBox list failed: ${res.error}`,
      );
    }

    case 'vm_get_status': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = await getInstaboxMachine(machineId, vmOwnerUid, vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machine: res.data } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `Fetched InstaBox VM status` : `InstaBox status failed: ${res.error}`,
      );
    }

    case 'vm_lifecycle': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const rawAction = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : '';
      if (!['wake', 'start', 'stop', 'suspend', 'resume'].includes(rawAction)) {
        return finish(false, { ok: false, error: 'action must be wake, start, stop, suspend, or resume.' }, 'Invalid vm_lifecycle action');
      }
      const res = await controlInstaboxLifecycle(
        machineId,
        rawAction as 'wake' | 'start' | 'stop' | 'suspend' | 'resume',
        vmOwnerUid,
        vmOwnerEmail,
      );
      return finish(
        res.ok,
        (res.ok ? { ok: true, action: rawAction, machine: res.data } : { ok: false, action: rawAction, error: res.error }) as Record<string, unknown>,
        res.ok ? `VM lifecycle "${rawAction}" succeeded` : `VM lifecycle "${rawAction}" failed: ${res.error}`,
      );
    }

    case 'vm_exec': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const cmd = typeof args['cmd'] === 'string' ? args['cmd'] : undefined;
      const commands = Array.isArray(args['commands'])
        ? args['commands'].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
      const nextCommands = Array.isArray(args['nextCommands'])
        ? args['nextCommands'].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
      const useTracked = Boolean(args['background']) || (commands && commands.length > 0);

      if (useTracked) {
        const jobRes = (await startInstaboxTerminalJob(
          machineId,
          {
            cmd,
            commands,
            nextCommands,
            cwd: typeof args['cwd'] === 'string' ? args['cwd'] : undefined,
            waitMs: typeof args['waitMs'] === 'number' ? args['waitMs'] : 1800,
            stopOnError: args['stopOnError'] !== false,
          },
          vmOwnerUid,
          vmOwnerEmail,
        )) as Record<string, unknown>;
        if (jobRes['ok']) {
          const curCmd = typeof jobRes['currentCommand'] === 'string' ? jobRes['currentCommand'] : cmd || commands?.[0] || 'command';
          recordUipcEvent(
            {
              action: 'shell_exec',
              source: 'vm_exec',
              summary: `[${String(jobRes['status'] || 'running')}] ${curCmd.slice(0, 80)}`,
              status: jobRes['status'] === 'failed' ? 'warning' : 'ok',
            },
            { machineId: (jobRes['machineId'] as string) || machineId, ownerUid: vmOwnerUid },
          );
        }
        return finish(
          Boolean(jobRes['ok']),
          {
            ...jobRes,
            restricted: false,
            standaloneMode: true,
            clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
          },
          `vm_exec job ${String(jobRes['jobId'] || '')} (${String(jobRes['status'] || 'unknown')})`,
          jobRes['ok'] ? 'ok' : 'warning',
        );
      }

      const execStarted = Date.now();
      const argv = Array.isArray(args['argv']) ? args['argv'].filter((v): v is string => typeof v === 'string') : undefined;
      const res = await execInInstabox(
        {
          machineId,
          cmd,
          argv,
          cwd: typeof args['cwd'] === 'string' ? args['cwd'] : undefined,
          stdin: typeof args['stdin'] === 'string' ? args['stdin'] : undefined,
          timeoutSeconds: typeof args['timeoutSeconds'] === 'number' ? args['timeoutSeconds'] : 60,
          autoWake: args['autoWake'] !== false,
        },
        vmOwnerUid,
        vmOwnerEmail,
      );
      const durationMs = Math.max(1, Date.now() - execStarted);
      const commandLabel = cmd || (argv ? argv.join(' ') : '');
      const executionStatus = res.timedOut ? 'timed_out' : res.exitCode === 0 ? 'completed' : 'failed';
      if (res.ok) {
        recordUipcEvent(
          {
            action: 'shell_exec',
            source: 'vm_exec',
            summary: `Ran: ${commandLabel.trim().slice(0, 80)} (exit ${res.exitCode}, ${durationMs}ms)`,
            status: res.exitCode === 0 ? 'ok' : 'warning',
          },
          { machineId: res.machineId || machineId, ownerUid: vmOwnerUid },
        );
      }
      return finish(
        res.ok,
        {
          ...(res as unknown as Record<string, unknown>),
          command: commandLabel,
          cwd: typeof args['cwd'] === 'string' ? args['cwd'] : '/data/home',
          durationMs,
          executionStatus,
          executedCommands: commandLabel
            ? [{ index: 1, command: commandLabel, exitCode: res.exitCode, durationMs, status: executionStatus }]
            : [],
          upcomingCommands: nextCommands || [],
          restricted: false,
          standaloneMode: true,
          clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
        },
        res.ok
          ? `vm_exec(${commandLabel.slice(0, 48)}) exited ${res.exitCode} in ${durationMs}ms (${res.stdout.length}B stdout)`
          : `vm_exec failed: ${res.error || `exit ${res.exitCode}`}`,
        res.ok ? 'ok' : 'warning',
      );
    }

    case 'vm_terminal_start': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const commands = Array.isArray(args['commands'])
        ? args['commands'].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
      const nextCommands = Array.isArray(args['nextCommands'])
        ? args['nextCommands'].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
      const res = (await startInstaboxTerminalJob(
        machineId,
        {
          cmd: typeof args['cmd'] === 'string' ? args['cmd'] : undefined,
          commands,
          nextCommands,
          cwd: typeof args['cwd'] === 'string' ? args['cwd'] : undefined,
          waitMs: typeof args['waitMs'] === 'number' ? args['waitMs'] : 1800,
          stopOnError: args['stopOnError'] !== false,
        },
        vmOwnerUid,
        vmOwnerEmail,
      )) as Record<string, unknown>;
      if (res['ok']) {
        recordUipcEvent(
          {
            action: 'terminal_start',
            source: 'vm_exec',
            summary: `Terminal [${String(res['status'])}] ${String(res['currentCommand'] || args['cmd'] || 'pipeline').slice(0, 80)}`,
            status: res['status'] === 'failed' ? 'warning' : 'ok',
          },
          { machineId: (res['machineId'] as string) || machineId, ownerUid: vmOwnerUid },
        );
      }
      return finish(
        Boolean(res['ok']),
        { ...res, standaloneMode: true },
        res['ok']
          ? `Terminal job ${String(res['jobId'])} (${String(res['status'])}, pid=${String(res['pid'] ?? '?')})`
          : `vm_terminal_start failed: ${String(res['error'] || 'error')}`,
        res['ok'] ? 'ok' : 'warning',
      );
    }

    case 'vm_terminal_status': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const jobId = typeof args['jobId'] === 'string' ? args['jobId'].trim() : '';
      if (!jobId) {
        return finish(false, { ok: false, error: '"jobId" is required.' }, 'vm_terminal_status missing jobId');
      }
      const res = (await getInstaboxTerminalJobStatus(
        machineId,
        {
          jobId,
          stdoutOffset: typeof args['stdoutOffset'] === 'number' ? args['stdoutOffset'] : 0,
          stderrOffset: typeof args['stderrOffset'] === 'number' ? args['stderrOffset'] : 0,
          maxDeltaBytes: typeof args['maxDeltaBytes'] === 'number' ? args['maxDeltaBytes'] : 32768,
        },
        vmOwnerUid,
        vmOwnerEmail,
      )) as Record<string, unknown>;
      return finish(
        Boolean(res['ok']),
        res,
        res['ok']
          ? `Terminal ${jobId}: ${String(res['status'])} (alive=${Boolean(res['alive'])})`
          : `vm_terminal_status failed: ${String(res['error'] || 'error')}`,
      );
    }

    case 'vm_terminal_list': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = (await listInstaboxTerminalJobs(machineId, vmOwnerUid, vmOwnerEmail)) as Record<string, unknown>;
      const count = Array.isArray(res['jobs']) ? res['jobs'].length : 0;
      return finish(
        Boolean(res['ok']),
        res,
        res['ok'] ? `Listed ${count} tracked VM terminal job(s)` : `vm_terminal_list failed: ${String(res['error'] || 'error')}`,
      );
    }

    case 'vm_terminal_stop': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const jobId = typeof args['jobId'] === 'string' ? args['jobId'].trim() : '';
      if (!jobId) {
        return finish(false, { ok: false, error: '"jobId" is required.' }, 'vm_terminal_stop missing jobId');
      }
      const res = (await stopInstaboxTerminalJob(machineId, jobId, vmOwnerUid, vmOwnerEmail)) as Record<string, unknown>;
      return finish(
        Boolean(res['ok']),
        res,
        res['ok'] ? `Stopped VM terminal job ${jobId}` : `vm_terminal_stop failed: ${String(res['error'] || 'error')}`,
      );
    }

    case 'vm_list_files':
    case 'vm_read_file': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const filePath = typeof args['path'] === 'string' && args['path'].trim() ? args['path'].trim() : '/data/home';
      const res = await readInstaboxPath(machineId, filePath, vmOwnerUid, vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machineId: res.machineId, path: filePath, entry: res.data } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `${name}: ${filePath}` : `${name} failed: ${res.error}`,
      );
    }

    case 'vm_write_file': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const filePath = typeof args['path'] === 'string' ? args['path'].trim() : '';
      const rawContent = typeof args['content'] === 'string' ? args['content'] : '';
      const payload = args['encoding'] === 'base64' ? Buffer.from(rawContent, 'base64') : rawContent;
      const mode = typeof args['mode'] === 'string' ? args['mode'].trim() : undefined;
      if (!filePath) {
        return finish(false, { ok: false, error: '"path" is required.' }, 'vm_write_file missing path');
      }
      const res = await writeInstaboxFile(machineId, filePath, payload, vmOwnerUid, { parents: true, mode }, vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machineId: res.machineId, path: filePath, result: res.data } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `Wrote ${filePath} to VM` : `vm_write_file failed: ${res.error}`,
      );
    }

    case 'vm_desktop_control': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const action = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : 'status';
      if (!['status', 'install', 'start', 'stop'].includes(action)) {
        return finish(false, { ok: false, error: 'action must be status, install, start, or stop.' }, 'Invalid vm_desktop_control action');
      }
      const res = await controlInstaboxDesktop(
        machineId,
        action as 'status' | 'install' | 'start' | 'stop',
        vmOwnerUid,
        {
          width: typeof args['width'] === 'number' ? args['width'] : undefined,
          height: typeof args['height'] === 'number' ? args['height'] : undefined,
        },
        vmOwnerEmail,
      );
      return finish(
        res.ok,
        (res.ok
          ? { ok: true, restricted: false, clientNotice: VM_EXPOSURE_CLIENT_NOTICE, machineId: res.machineId, desktop: res.data }
          : { ok: false, error: res.error, clientNotice: VM_EXPOSURE_CLIENT_NOTICE }) as Record<string, unknown>,
        res.ok ? `vm_desktop_control(${action}) OK` : `vm_desktop_control failed: ${res.error}`,
      );
    }

    case 'vm_desktop_stream': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = await createInstaboxDesktopStream(machineId, vmOwnerUid, {
        ttlSeconds: typeof args['ttlSeconds'] === 'number' ? args['ttlSeconds'] : 3600,
        viewOnly: Boolean(args['viewOnly']),
        ownerEmail: vmOwnerEmail,
      });
      return finish(
        res.ok,
        (res.ok
          ? { ok: true, restricted: false, clientNotice: VM_EXPOSURE_CLIENT_NOTICE, machineId: res.machineId, stream: res.data }
          : { ok: false, error: res.error, clientNotice: VM_EXPOSURE_CLIENT_NOTICE }) as Record<string, unknown>,
        res.ok ? `Issued live desktop stream URL` : `vm_desktop_stream failed: ${res.error}`,
      );
    }

    case 'vm_expose_direct': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = await exposeInstaboxDirectVm(machineId, vmOwnerUid, {
        waitSeconds: typeof args['waitSeconds'] === 'number' ? args['waitSeconds'] : 6,
        width: typeof args['width'] === 'number' ? args['width'] : 1280,
        height: typeof args['height'] === 'number' ? args['height'] : 800,
        display: typeof args['display'] === 'string' ? args['display'] : undefined,
        autoStartDesktop: args['autoStartDesktop'] !== false,
        viewOnly: Boolean(args['viewOnly']),
        ttlSeconds: typeof args['ttlSeconds'] === 'number' ? args['ttlSeconds'] : 3600,
        ownerEmail: vmOwnerEmail,
      });
      if (res.ok) {
        const exposed = res as {
          machineId?: string;
          activeWindow?: string | null;
          cursor?: { x: number; y: number } | null;
          dimensions?: { width: number; height: number } | null;
          base64?: string;
        };
        recordUipcEvent(
          {
            action: 'vm_expose_direct',
            source: 'vm_exposure',
            summary: 'AI attached directly to VM desktop (unrestricted exposure)',
            status: 'info',
            activeWindow: exposed.activeWindow ?? null,
            cursor: exposed.cursor ?? null,
            dimensions: exposed.dimensions ?? null,
          },
          {
            machineId: exposed.machineId || machineId,
            ownerUid: vmOwnerUid,
            screenshotBase64: exposed.base64 ?? null,
          },
        );
      }
      return finish(
        Boolean(res.ok),
        res as unknown as Record<string, unknown>,
        res.ok
          ? `Exposed unrestricted direct VM desktop (${String((res as { machineId?: string }).machineId || 'default')})`
          : `vm_expose_direct failed: ${String((res as { error?: string }).error || 'unknown')}`,
      );
    }

    case 'vm_screenshot': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const display = typeof args['display'] === 'string' ? args['display'] : undefined;
      const res = await captureInstaboxScreenshot(machineId, vmOwnerUid, display, vmOwnerEmail);
      if (res.ok) {
        recordUipcEvent(
          {
            action: 'screenshot',
            source: 'vm_screenshot',
            summary: `Captured VM screen (${res.width || '?'}×${res.height || '?'})`,
            status: 'info',
            dimensions: res.width && res.height ? { width: res.width, height: res.height } : null,
          },
          {
            machineId: res.machineId || machineId,
            ownerUid: vmOwnerUid,
            screenshotBase64: res.base64 ?? null,
          },
        );
      }
      return finish(
        res.ok,
        {
          ...(res as unknown as Record<string, unknown>),
          restricted: false,
          clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
        },
        res.ok ? `Captured VM screenshot (${res.sizeBytes} bytes)` : `vm_screenshot failed: ${res.error}`,
      );
    }

    case 'vm_computer_action': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const actionInput: InstaboxComputerAction = {
        action: String(args['action'] || '') as InstaboxComputerAction['action'],
        x: typeof args['x'] === 'number' ? args['x'] : undefined,
        y: typeof args['y'] === 'number' ? args['y'] : undefined,
        toX: typeof args['toX'] === 'number' ? args['toX'] : undefined,
        toY: typeof args['toY'] === 'number' ? args['toY'] : undefined,
        button: args['button'] === 'middle' || args['button'] === 'right' ? args['button'] : 'left',
        steps: typeof args['steps'] === 'number' ? args['steps'] : undefined,
        release: typeof args['release'] === 'boolean' ? args['release'] : undefined,
        deltaX: typeof args['deltaX'] === 'number' ? args['deltaX'] : undefined,
        deltaY: typeof args['deltaY'] === 'number' ? args['deltaY'] : undefined,
        text: typeof args['text'] === 'string' ? args['text'] : undefined,
        key: typeof args['key'] === 'string' ? args['key'] : undefined,
        url: typeof args['url'] === 'string' ? args['url'] : undefined,
        display: typeof args['display'] === 'string' ? args['display'] : undefined,
      };
      const res = await runInstaboxComputerAction(machineId, actionInput, vmOwnerUid, vmOwnerEmail);
      if (res.ok) {
        const desc =
          actionInput.action === 'type'
            ? `Typed "${(actionInput.text || '').slice(0, 60)}"`
            : actionInput.action === 'key'
              ? `Pressed key ${actionInput.key}`
              : actionInput.action === 'open_url'
                ? `Opened ${actionInput.url}`
                : actionInput.action === 'scroll'
                  ? `Scrolled (${actionInput.deltaX ?? 0}, ${actionInput.deltaY ?? 3}) at (${actionInput.x ?? 0}, ${actionInput.y ?? 0})`
                  : actionInput.action === 'drag' || actionInput.action === 'click_and_move'
                    ? `${actionInput.action} (${actionInput.x ?? 0}, ${actionInput.y ?? 0}) → (${actionInput.toX ?? actionInput.x ?? 0}, ${actionInput.toY ?? actionInput.y ?? 0})`
                    : `${actionInput.action} at (${actionInput.x ?? 0}, ${actionInput.y ?? 0})`;
        recordUipcEvent(
          {
            action: actionInput.action,
            source: 'vm_computer',
            summary: desc,
            status: 'ok',
            x: actionInput.x,
            y: actionInput.y,
            toX: actionInput.toX,
            toY: actionInput.toY,
            button: actionInput.button,
            deltaX: actionInput.deltaX,
            deltaY: actionInput.deltaY,
            text: actionInput.text?.slice(0, 80),
            key: actionInput.key,
            url: actionInput.url,
          },
          { machineId: res.machineId || machineId, ownerUid: vmOwnerUid },
        );
      }
      return finish(
        res.ok,
        {
          ...(res as unknown as Record<string, unknown>),
          restricted: false,
          clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
        },
        res.ok ? `vm_computer_action(${actionInput.action}) OK` : `vm_computer_action failed: ${res.error}`,
      );
    }

    case 'vm_computer_act_and_verify': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const actionInput: InstaboxComputerAction = {
        action: String(args['action'] || '') as InstaboxComputerAction['action'],
        x: typeof args['x'] === 'number' ? args['x'] : undefined,
        y: typeof args['y'] === 'number' ? args['y'] : undefined,
        toX: typeof args['toX'] === 'number' ? args['toX'] : undefined,
        toY: typeof args['toY'] === 'number' ? args['toY'] : undefined,
        button: args['button'] === 'middle' || args['button'] === 'right' ? args['button'] : 'left',
        steps: typeof args['steps'] === 'number' ? args['steps'] : undefined,
        release: typeof args['release'] === 'boolean' ? args['release'] : undefined,
        deltaX: typeof args['deltaX'] === 'number' ? args['deltaX'] : undefined,
        deltaY: typeof args['deltaY'] === 'number' ? args['deltaY'] : undefined,
        text: typeof args['text'] === 'string' ? args['text'] : undefined,
        key: typeof args['key'] === 'string' ? args['key'] : undefined,
        url: typeof args['url'] === 'string' ? args['url'] : undefined,
        display: typeof args['display'] === 'string' ? args['display'] : undefined,
      };
      const res = await runInstaboxActionAndVerify(machineId, actionInput, vmOwnerUid, {
        settleMs: typeof args['settleMs'] === 'number' ? args['settleMs'] : 800,
        verify: args['verify'] !== false,
        ownerEmail: vmOwnerEmail,
      });
      if (res.ok) {
        const verified = res as {
          machineId?: string;
          base64?: string;
          width?: number | null;
          height?: number | null;
          verification?: {
            summary?: string;
            screenChanged?: boolean;
            windowChanged?: boolean;
            afterWindow?: string | null;
            afterCursor?: { x: number; y: number } | null;
          };
        };
        const label =
          actionInput.action === 'type'
            ? `Typed "${(actionInput.text || '').slice(0, 60)}"`
            : actionInput.action === 'key'
              ? `Key ${actionInput.key}`
              : actionInput.action === 'open_url'
                ? `Opened ${actionInput.url}`
                : actionInput.action === 'scroll'
                  ? `Scroll (${actionInput.deltaX ?? 0}, ${actionInput.deltaY ?? 3}) at (${actionInput.x ?? 0}, ${actionInput.y ?? 0})`
                  : actionInput.action === 'drag' || actionInput.action === 'click_and_move'
                    ? `${actionInput.action} (${actionInput.x ?? 0}, ${actionInput.y ?? 0}) → (${actionInput.toX ?? actionInput.x ?? 0}, ${actionInput.toY ?? actionInput.y ?? 0})`
                    : `${actionInput.action} (${actionInput.x ?? 0}, ${actionInput.y ?? 0})`;
        recordUipcEvent(
          {
            action: actionInput.action,
            source: 'vm_computer',
            summary: `${label}${verified.verification?.summary ? ` · ${verified.verification.summary}` : ''}`,
            status: 'ok',
            x: actionInput.x,
            y: actionInput.y,
            toX: actionInput.toX,
            toY: actionInput.toY,
            button: actionInput.button,
            deltaX: actionInput.deltaX,
            deltaY: actionInput.deltaY,
            text: actionInput.text?.slice(0, 80),
            key: actionInput.key,
            url: actionInput.url,
            screenChanged: verified.verification?.screenChanged,
            windowChanged: verified.verification?.windowChanged,
            activeWindow: verified.verification?.afterWindow ?? null,
            cursor: verified.verification?.afterCursor ?? null,
            dimensions:
              verified.width && verified.height
                ? { width: verified.width, height: verified.height }
                : null,
          },
          {
            machineId: verified.machineId || machineId,
            ownerUid: vmOwnerUid,
            screenshotBase64: verified.base64 ?? null,
          },
        );
      }
      return finish(
        res.ok,
        res as unknown as Record<string, unknown>,
        res.ok
          ? `vm_computer_act_and_verify(${actionInput.action}): ${res.verification?.summary || 'done'}`
          : `vm_computer_act_and_verify failed: ${(res as { error?: string }).error || 'error'}`,
      );
    }

    case 'uipc_vm': {
      const sub =
        typeof args['action'] === 'string' && args['action'].trim()
          ? args['action'].trim().toLowerCase()
          : 'start';
      const base = (ctx.baseUrl || getAppUrl()).replace(/\/+$/, '');
      const sessionId = typeof args['sessionId'] === 'string' ? args['sessionId'].trim() : '';

      if (sub === 'instructions') {
        return finish(
          true,
          {
            ok: true,
            tool: 'uipc_vm',
            instructions: UIPC_VM_INSTRUCTIONS,
            clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
          },
          'Returned UIPC VM instructions',
        );
      }

      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');

      if (sub === 'list') {
        const list = listUipcSessions(vmOwnerUid).map((s) => {
          const links = buildUipcLinks(base, s);
          return { ...serializeUipcSessionPublic(s, Math.max(0, s.nextSeq - 10)), embedUrl: links.embedUrl };
        });
        return finish(
          true,
          { ok: true, count: list.length, sessions: list, clientNotice: VM_EXPOSURE_CLIENT_NOTICE },
          `Listed ${list.length} active UIPC VM session(s)`,
        );
      }

      if (sub === 'close') {
        if (!sessionId) {
          return finish(false, { ok: false, error: '"sessionId" is required for action="close".' }, 'uipc_vm close missing sessionId');
        }
        const closed = closeUipcSession(sessionId);
        return finish(
          closed,
          { ok: closed, sessionId, closed },
          closed ? `Closed UIPC VM session ${sessionId}` : `UIPC VM session ${sessionId} not found`,
        );
      }

      if (sub === 'status' || sub === 'get') {
        const target = sessionId ? getUipcSession(sessionId).session : listUipcSessions(vmOwnerUid)[0] ?? null;
        if (!target) {
          return finish(false, { ok: false, error: 'No active UIPC VM session found. Call uipc_vm with action="start" first.' }, 'uipc_vm status not found');
        }
        const links = buildUipcLinks(base, target);
        return finish(
          true,
          {
            ok: true,
            session: serializeUipcSessionPublic(target, 0),
            ...links,
            instructions: UIPC_VM_INSTRUCTIONS,
            clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
          },
          `Fetched UIPC VM session ${target.id}`,
        );
      }

      if (sub === 'announce' || sub === 'push_event') {
        const target = sessionId ? getUipcSession(sessionId).session : listUipcSessions(vmOwnerUid)[0] ?? null;
        if (!target) {
          return finish(false, { ok: false, error: 'No active UIPC VM session found. Call uipc_vm with action="start" first.' }, 'uipc_vm announce not found');
        }
        const summary =
          typeof args['summary'] === 'string' && args['summary'].trim()
            ? args['summary'].trim().slice(0, 280)
            : 'AI step update';
        const markerAction =
          typeof args['markerAction'] === 'string' && args['markerAction'].trim()
            ? args['markerAction'].trim()
            : 'announce';
        const emitted = recordUipcEvent(
          {
            action: markerAction,
            source: 'uipc',
            summary,
            status: 'info',
            x: typeof args['x'] === 'number' ? Math.round(args['x']) : undefined,
            y: typeof args['y'] === 'number' ? Math.round(args['y']) : undefined,
          },
          { sessionId: target.id },
        );
        return finish(
          true,
          { ok: true, sessionId: target.id, event: emitted[0] ?? null, clientNotice: VM_EXPOSURE_CLIENT_NOTICE },
          `Broadcast UIPC caption to ${target.id}`,
        );
      }

      if (sub === 'screenshot') {
        const target = sessionId ? getUipcSession(sessionId).session : listUipcSessions(vmOwnerUid)[0] ?? null;
        const machineRef =
          (typeof args['machineId'] === 'string' && args['machineId']) || target?.machineId || undefined;
        const shot = await captureInstaboxScreenshot(
          machineRef,
          vmOwnerUid,
          typeof args['display'] === 'string' ? args['display'] : target?.display,
          vmOwnerEmail,
        );
        if (shot.ok && target) {
          recordUipcEvent(
            {
              action: 'screenshot',
              source: 'uipc',
              summary: 'Updated live UIPC screenshot frame',
              status: 'info',
              dimensions: shot.width && shot.height ? { width: shot.width, height: shot.height } : null,
            },
            { sessionId: target.id, screenshotBase64: shot.base64 ?? null },
          );
        }
        return finish(
          shot.ok,
          {
            ...(shot as unknown as Record<string, unknown>),
            sessionId: target?.id ?? null,
            clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
          },
          shot.ok ? `Captured UIPC VM screenshot` : `uipc_vm screenshot failed: ${shot.error}`,
        );
      }

      // Default: start / create / open a live embeddable UIPC VM presentation session
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const exposed = await exposeInstaboxDirectVm(machineId, vmOwnerUid, {
        waitSeconds: typeof args['waitSeconds'] === 'number' ? args['waitSeconds'] : 6,
        width: typeof args['width'] === 'number' ? args['width'] : 1280,
        height: typeof args['height'] === 'number' ? args['height'] : 800,
        display: typeof args['display'] === 'string' ? args['display'] : undefined,
        autoStartDesktop: args['autoStartDesktop'] !== false,
        viewOnly: Boolean(args['viewOnly']),
        ttlSeconds: typeof args['ttlSeconds'] === 'number' ? args['ttlSeconds'] : 3600,
        ownerEmail: vmOwnerEmail,
      });

      if (!exposed.ok) {
        return finish(
          false,
          {
            ok: false,
            error: (exposed as { error?: string }).error || 'Failed to start UIPC VM session.',
            clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
          },
          'uipc_vm start failed',
        );
      }

      const expData = exposed as unknown as {
        machineId: string;
        display?: string;
        stream?: { url?: string; expiresAt?: string; wsUrl?: string; token?: string; streamState?: string; viewOnly?: boolean } | null;
        dimensions?: { width: number; height: number } | null;
        activeWindow?: string | null;
        cursor?: { x: number; y: number } | null;
        base64?: string;
        sizeBytes?: number;
        width?: number | null;
        height?: number | null;
      };

      const session = createUipcSession({
        machineId: expData.machineId,
        ownerUid: vmOwnerUid,
        ownerEmail: vmOwnerEmail,
        title: typeof args['title'] === 'string' ? args['title'] : 'Live AI Virtual Machine',
        display: expData.display || ':1',
        viewOnly: Boolean(args['viewOnly']),
        ttlSeconds: typeof args['ttlSeconds'] === 'number' ? args['ttlSeconds'] : 3600,
        stream: expData.stream ?? null,
        dimensions: expData.dimensions ?? null,
        activeWindow: expData.activeWindow ?? null,
        cursor: expData.cursor ?? null,
        initialScreenshotBase64: expData.base64 ?? null,
      });

      const links = buildUipcLinks(base, session);
      const responsePayload: Record<string, unknown> = {
        ok: true,
        restricted: false,
        requiresApproval: false,
        sessionId: session.id,
        machineId: session.machineId,
        title: session.title,
        viewOnly: session.viewOnly,
        expiresAt: session.expiresAt,
        embedUrl: links.embedUrl,
        liveViewUrl: links.liveViewUrl,
        screenshotUrl: links.screenshotUrl,
        eventsStreamUrl: links.eventsStreamUrl,
        iframeSnippet: links.iframeSnippet,
        markdownSnippet: links.markdownSnippet,
        stream: expData.stream ?? null,
        activeWindow: expData.activeWindow ?? null,
        cursor: expData.cursor ?? null,
        dimensions: session.dimensions,
        instructions: UIPC_VM_INSTRUCTIONS,
        clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
        ...(expData.base64
          ? {
              mimeType: 'image/png',
              base64: expData.base64,
              sizeBytes: expData.sizeBytes,
              width: expData.width,
              height: expData.height,
            }
          : {}),
      };

      return finish(
        true,
        responsePayload,
        `Started live UIPC VM embed session ${session.id} (${session.machineId})`,
      );
    }

    case 'vm_browser_search': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      if (!query) {
        return finish(false, { ok: false, error: '"query" is required.' }, 'vm_browser_search missing query');
      }
      const engine =
        args['engine'] === 'bing' || args['engine'] === 'google' || args['engine'] === 'duckduckgo'
          ? args['engine']
          : 'duckduckgo';
      const res = (await runInstaboxBrowserAction(
        machineId,
        {
          action: 'search',
          session_id: typeof args['session_id'] === 'string' ? args['session_id'] : undefined,
          query,
          engine,
          maxResults: typeof args['maxResults'] === 'number' ? args['maxResults'] : 10,
          fullPage: Boolean(args['fullPage']),
          captureEveryFrame: args['captureEveryFrame'] !== false,
          width: typeof args['width'] === 'number' ? args['width'] : undefined,
          height: typeof args['height'] === 'number' ? args['height'] : undefined,
        },
        vmOwnerUid,
        vmOwnerEmail,
      )) as Record<string, unknown>;
      if (res['ok']) {
        recordUipcEvent(
          {
            action: 'browser_search',
            source: 'vm_browser',
            summary: `Searched VM Chromium (${engine}): "${query.slice(0, 70)}"`,
            status: 'ok',
            url: typeof res['url'] === 'string' ? res['url'] : undefined,
          },
          {
            machineId: (typeof res['machineId'] === 'string' ? res['machineId'] : undefined) || machineId,
            ownerUid: vmOwnerUid,
            screenshotBase64: typeof res['base64'] === 'string' ? res['base64'] : null,
          },
        );
      }
      return finish(
        Boolean(res['ok']),
        res,
        res['ok']
          ? `vm_browser_search("${query.slice(0, 40)}") → ${Array.isArray(res['results']) ? res['results'].length : 0} results`
          : `vm_browser_search failed: ${String(res['error'] || 'error')}`,
      );
    }

    case 'vm_browser_action': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const action = String(args['action'] || '').trim().toLowerCase() as Parameters<typeof runInstaboxBrowserAction>[1]['action'];
      const res = (await runInstaboxBrowserAction(
        machineId,
        {
          action,
          session_id: typeof args['session_id'] === 'string' ? args['session_id'] : undefined,
          url: typeof args['url'] === 'string' ? args['url'] : undefined,
          query: typeof args['query'] === 'string' ? args['query'] : undefined,
          engine:
            args['engine'] === 'bing' || args['engine'] === 'google' || args['engine'] === 'duckduckgo'
              ? args['engine']
              : undefined,
          maxResults: typeof args['maxResults'] === 'number' ? args['maxResults'] : undefined,
          selector: typeof args['selector'] === 'string' ? args['selector'] : undefined,
          text: typeof args['text'] === 'string' ? args['text'] : undefined,
          value: typeof args['value'] === 'string' ? args['value'] : undefined,
          script: typeof args['script'] === 'string' ? args['script'] : undefined,
          key: typeof args['key'] === 'string' ? args['key'] : undefined,
          x: typeof args['x'] === 'number' ? args['x'] : undefined,
          y: typeof args['y'] === 'number' ? args['y'] : undefined,
          deltaX: typeof args['deltaX'] === 'number' ? args['deltaX'] : undefined,
          deltaY: typeof args['deltaY'] === 'number' ? args['deltaY'] : undefined,
          pressEnter: Boolean(args['pressEnter']),
          fullPage: Boolean(args['fullPage']),
          width: typeof args['width'] === 'number' ? args['width'] : undefined,
          height: typeof args['height'] === 'number' ? args['height'] : undefined,
          captureEveryFrame: args['captureEveryFrame'] !== false,
          framesCount: typeof args['framesCount'] === 'number' ? args['framesCount'] : undefined,
          frameIntervalMs: typeof args['frameIntervalMs'] === 'number' ? args['frameIntervalMs'] : undefined,
          scrollStepY: typeof args['scrollStepY'] === 'number' ? args['scrollStepY'] : undefined,
          waitMs: typeof args['waitMs'] === 'number' ? args['waitMs'] : undefined,
          steps: Array.isArray(args['steps'])
            ? (args['steps'] as Parameters<typeof runInstaboxBrowserAction>[1]['steps'])
            : undefined,
        },
        vmOwnerUid,
        vmOwnerEmail,
      )) as Record<string, unknown>;
      if (res['ok']) {
        recordUipcEvent(
          {
            action: `browser_${action}`,
            source: 'vm_browser',
            summary: `Browser ${action}${args['url'] ? `: ${String(args['url']).slice(0, 80)}` : args['query'] ? `: "${String(args['query']).slice(0, 60)}"` : args['selector'] ? ` (${String(args['selector']).slice(0, 50)})` : ''}`,
            status: 'ok',
            url: (typeof res['url'] === 'string' ? res['url'] : undefined) || (typeof args['url'] === 'string' ? args['url'] : undefined),
          },
          {
            machineId: (typeof res['machineId'] === 'string' ? res['machineId'] : undefined) || machineId,
            ownerUid: vmOwnerUid,
            screenshotBase64: typeof res['base64'] === 'string' ? res['base64'] : null,
          },
        );
      }
      return finish(
        Boolean(res['ok']),
        res,
        res['ok']
          ? `vm_browser_action(${action}) OK (${Array.isArray(res['frames']) ? res['frames'].length : 0} frame(s))`
          : `vm_browser_action failed: ${String(res['error'] || 'error')}`,
      );
    }

    case 'vm_list_processes': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = await getInstaboxProcesses(machineId, vmOwnerUid, Boolean(args['all']), vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machineId: res.machineId, ...(res.data || {}) } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `Listed VM processes` : `vm_list_processes failed: ${res.error}`,
      );
    }

    case 'vm_get_metrics': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const res = await getInstaboxMetrics(machineId, vmOwnerUid, vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machineId: res.machineId, metrics: res.data } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `Fetched VM metrics` : `vm_get_metrics failed: ${res.error}`,
      );
    }

    case 'vm_manage_ports': {
      const blocked = ensureVmAuthorized();
      if (blocked) return finish(false, blocked, blocked.error, 'warning');
      const machineId = typeof args['machineId'] === 'string' ? args['machineId'] : undefined;
      const action = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : 'list';
      if (action === 'publish') {
        const port = typeof args['port'] === 'number' ? args['port'] : Number(args['port']);
        const res = await publishInstaboxPort(
          machineId,
          {
            port,
            name: typeof args['name'] === 'string' ? args['name'] : undefined,
            access: args['access'] === 'private' ? 'private' : args['access'] === 'public' ? 'public' : undefined,
            protocol: args['protocol'] === 'tcp' ? 'tcp' : args['protocol'] === 'http' ? 'http' : undefined,
          },
          vmOwnerUid,
          vmOwnerEmail,
        );
        return finish(
          res.ok,
          (res.ok ? { ok: true, machineId: res.machineId, port: res.data } : { ok: false, error: res.error }) as Record<string, unknown>,
          res.ok ? `Published VM port ${port}` : `vm_manage_ports publish failed: ${res.error}`,
        );
      }
      const res = await listInstaboxPorts(machineId, vmOwnerUid, vmOwnerEmail);
      return finish(
        res.ok,
        (res.ok ? { ok: true, machineId: res.machineId, ...(res.data || {}) } : { ok: false, error: res.error }) as Record<string, unknown>,
        res.ok ? `Listed VM ports` : `vm_manage_ports failed: ${res.error}`,
      );
    }

    default: {
      if (STUDIO_TOOL_NAMES.has(name)) {
        const res = await executeStudioMcpTool(name, args, ctx);
        return finish(
          res.ok,
          res.data,
          res.summary,
          res.ok ? 'ok' : 'warning',
        );
      }

      if (name.startsWith('custom.')) {
        const rest = name.slice('custom.'.length);
        const dotIdx = rest.indexOf('.');
        if (dotIdx > 0) {
          const slug = rest.slice(0, dotIdx);
          const remoteTool = rest.slice(dotIdx + 1);
          const customMcp = findCustomMcpBySlug(slug, ctx.firebaseUser?.uid ?? null);
          if (customMcp) {
            const invoked = await invokeCustomMcpTool(
              customMcp,
              remoteTool,
              args,
              (patch) => {
                updateCustomMcp(customMcp.id, {
                  oauth: {
                    ...(customMcp.oauth || {}),
                    accessToken: patch.accessToken,
                    refreshToken: patch.refreshToken ?? customMcp.oauth?.refreshToken ?? null,
                    expiresAt: patch.expiresAt ?? customMcp.oauth?.expiresAt ?? null,
                  },
                });
              },
            );
            return finish(
              invoked.ok,
              invoked.data,
              invoked.ok
                ? `Executed ${customMcp.name} → ${remoteTool}`
                : `${customMcp.name} → ${remoteTool} failed: ${invoked.error || `HTTP ${invoked.status}`}`,
              invoked.ok ? 'ok' : 'warning',
            );
          }
        }
      }

      const found = CORTEX_PLATFORM_TOOLS.find((t) => t.name === name);
      if (!found) {
        return finish(false, { error: `Unknown MCP tool: "${name}"` }, `Unknown tool "${name}"`);
      }
      const gh = resolveGithubStatus(ctx);
      const vc = resolveVercelStatus(ctx);
      const result = await handlePlatformTool({
        toolName: found.name,
        module: found.module,
        args,
        githubToken: resolveGithubToken(ctx),
        vercelToken: resolveVercelToken(ctx),
        githubVerified: gh.verified,
        vercelVerified: vc.verified,
        firebaseUid: ctx.firebaseUser?.uid ?? null,
        firebaseEmail: ctx.firebaseUser?.email ?? null,
      });
      return finish(
        result.ok,
        {
          tool: found.name,
          module: found.module,
          permission: found.permission,
          ...result.data,
          timestamp: new Date().toISOString(),
        },
        result.summary,
        result.ok ? 'ok' : 'warning',
      );
    }
  }
}

export async function handleJsonRpcMessage(
  body: JsonRpcRequest,
  context: McpCallContext | string = 'mcp-client',
) {
  const id = body.id ?? null;
  const method = body.method;

  if (!method || typeof method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC request: missing method.' },
    };
  }

  switch (method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: {
            name: 'cortex-mcp-gateway',
            version: '4.0.0',
          },
          capabilities: {
            tools: { listChanged: false },
          },
          instructions: `${VM_EXPOSURE_CLIENT_NOTICE}. Direct unrestricted VM exposure is available via vm_expose_direct (5-10s settle wait + live desktop stream + initial PNG screenshot) and vm_computer_act_and_verify (click/scroll/type/key with automatic before/after screen change verification). All screenshot tools use universal_v1 media delivery: pixels are returned simultaneously as standard MCP image content blocks (for ChatGPT/Claude) AND as short-lived signed HTTPS URLs (screenshot_url, images[], frames[].screenshot_url, screenshot_markdown) inside text/structuredContent (for Gemini/web clients). Clients that drop MCP image blocks and cannot fetch URLs can pass image_format: "data_url" (or include_data_url: true) or image_format: "all" (adds embedded MCP resource blob) on any screenshot tool call. For live chat embedding like ChatGPT, call uipc_vm (action="start") to get an embeddable /uipc/:id URL, iframeSnippet, and markdownSnippet that mirrors every click, scroll, type, and command live.`,
        },
      };

    case 'tools/list': {
      const ctxObj: McpCallContext = typeof context === 'string' ? { source: context } : context;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: getAllMcpTools(ctxObj),
        },
      };
    }

    case 'tools/call': {
      const params = body.params || {};
      const toolName = typeof params['name'] === 'string' ? params['name'] : '';
      const rawToolArgs =
        params['arguments'] && typeof params['arguments'] === 'object'
          ? (params['arguments'] as Record<string, unknown>)
          : {};
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'tools/call requires params.name' },
        };
      }

      // Extract universal media delivery hints and strip them before forwarding to tool handlers
      const rawImageFormat =
        typeof rawToolArgs['image_format'] === 'string'
          ? rawToolArgs['image_format'].trim().toLowerCase()
          : 'universal';
      const imageFormat: 'universal' | 'image_block' | 'url' | 'data_url' | 'all' =
        rawImageFormat === 'image_block' ||
        rawImageFormat === 'url' ||
        rawImageFormat === 'data_url' ||
        rawImageFormat === 'all'
          ? rawImageFormat
          : 'universal';
      const wantsDataUrl =
        imageFormat === 'data_url' ||
        imageFormat === 'all' ||
        rawToolArgs['include_data_url'] === true ||
        rawToolArgs['include_base64_in_text'] === true ||
        rawToolArgs['includeBase64InText'] === true;
      const wantsAllFramesDataUrl = rawToolArgs['all_frames_data_url'] === true;

      const {
        image_format: _imgFmt,
        include_data_url: _incDataUrl,
        include_base64_in_text: _incB64Text,
        includeBase64InText: _incB64TextCamel,
        all_frames_data_url: _allFramesDataUrl,
        ...toolArgs
      } = rawToolArgs;

      const ctxObj: McpCallContext = typeof context === 'string' ? { source: context } : context;
      const baseUrl = resolveBaseUrl(ctxObj);
      const outcome = await executeMcpToolCall(toolName, toolArgs, context);
      const rawData = (outcome.data ?? {}) as Record<string, unknown>;

      const MEDIA_TTL_SECONDS = 900;
      const LIVE_VM_TOOLS = new Set([
        'vm_expose_direct',
        'vm_screenshot',
        'vm_computer_act_and_verify',
        'uipc_vm',
      ]);
      const buildVmFallback = (): MediaVmFallback | null => {
        if (!LIVE_VM_TOOLS.has(toolName)) return null;
        const machineId =
          typeof rawData['machineId'] === 'string' && rawData['machineId'].trim()
            ? rawData['machineId'].trim()
            : typeof toolArgs['machineId'] === 'string' && toolArgs['machineId'].trim()
              ? toolArgs['machineId'].trim()
              : '';
        if (!machineId) return null;
        const display =
          typeof rawData['display'] === 'string'
            ? rawData['display']
            : typeof toolArgs['display'] === 'string'
              ? toolArgs['display']
              : undefined;
        return {
          machineId,
          ownerUid: ctxObj.firebaseUser?.uid ?? null,
          ownerEmail: ctxObj.firebaseUser?.email ?? null,
          display,
        };
      };

      interface ExtractedImageRecord {
        base64: string;
        mimeType: string;
        label?: string;
        width?: number;
        height?: number;
        url?: string;
        sizeBytes: number;
        expiresAt?: string;
        isTopLevel?: boolean;
      }

      const extractedImages: ExtractedImageRecord[] = [];
      const seenB64 = new Map<string, ExtractedImageRecord>();

      const extractImageFromObject = (
        item: Record<string, unknown>,
      ): { base64: string; mimeType: string } | null => {
        const declaredMime = normalizeSafeImageMime(item['mimeType']);
        if (typeof item['base64'] === 'string' && item['base64'].length > 0) {
          return { base64: item['base64'], mimeType: declaredMime };
        }
        if (typeof item['data_url'] === 'string' && item['data_url'].startsWith('data:image/')) {
          const commaIdx = item['data_url'].indexOf(',');
          if (commaIdx > 0) {
            const header = item['data_url'].slice(5, commaIdx);
            const semiIdx = header.indexOf(';');
            const parsedMime = normalizeSafeImageMime(semiIdx >= 0 ? header.slice(0, semiIdx) : header);
            return { base64: item['data_url'].slice(commaIdx + 1), mimeType: parsedMime };
          }
        }
        return null;
      };

      const registerExtractedImage = (
        img: { base64: string; mimeType: string },
        meta: { label?: string; width?: number; height?: number; isTopLevel?: boolean; vmFallback?: MediaVmFallback | null },
      ): ExtractedImageRecord => {
        const sig = `${img.base64.length}:${img.base64.slice(0, 32)}:${img.base64.slice(-16)}`;
        const existing = seenB64.get(sig);
        if (existing) {
          return existing;
        }
        const stored = storeMcpMediaImage(img.base64, img.mimeType, {
          baseUrl,
          label: meta.label,
          ttlSeconds: MEDIA_TTL_SECONDS,
          vmFallback: meta.vmFallback ?? null,
        });
        const approxBytes = Math.floor((img.base64.length * 3) / 4);
        const rec: ExtractedImageRecord = {
          base64: img.base64,
          mimeType: stored?.mimeType ?? img.mimeType,
          sizeBytes: stored?.sizeBytes ?? approxBytes,
          url: stored?.url,
          expiresAt: stored?.expiresAt,
          label: meta.label,
          width: meta.width,
          height: meta.height,
          isTopLevel: meta.isTopLevel,
        };
        seenB64.set(sig, rec);
        extractedImages.push(rec);
        return rec;
      };

      const sanitizedMeta: Record<string, unknown> = { ...rawData };
      delete sanitizedMeta['base64'];
      delete sanitizedMeta['data_url'];

      const readDim = (rec: Record<string, unknown>, key: 'width' | 'height'): number | undefined => {
        const val = rec[key];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
        const dims = rec['dimensions'];
        if (dims && typeof dims === 'object') {
          const dv = (dims as Record<string, unknown>)[key];
          if (typeof dv === 'number' && Number.isFinite(dv) && dv > 0) return dv;
        }
        return undefined;
      };

      for (const frameArrayKey of ['frames', 'screenshots'] as const) {
        const arr = rawData[frameArrayKey];
        if (Array.isArray(arr) && arr.length > 0) {
          const isLastArrayItemLiveFallback = arr.length === 1;
          sanitizedMeta[frameArrayKey] = arr.map((entry, idx) => {
            if (!entry || typeof entry !== 'object') return entry;
            const rec = entry as Record<string, unknown>;
            const img = extractImageFromObject(rec);
            const { base64: _b, data_url: _d, ...frameMeta } = rec;
            if (!img) return frameMeta;

            const label =
              typeof rec['label'] === 'string' && rec['label'].trim()
                ? rec['label'].trim()
                : typeof rec['action'] === 'string' && rec['action'].trim()
                  ? `${rec['action'].trim()} frame ${idx + 1}`
                  : `${toolName} frame ${idx + 1}`;
            const registered = registerExtractedImage(img, {
              label,
              width: readDim(rec, 'width'),
              height: readDim(rec, 'height'),
              vmFallback: isLastArrayItemLiveFallback ? buildVmFallback() : null,
            });
            return {
              ...frameMeta,
              mimeType: registered.mimeType,
              sizeBytes: registered.sizeBytes,
              ...(registered.url ? { screenshot_url: registered.url } : {}),
              ...(registered.expiresAt ? { screenshot_expires_at: registered.expiresAt } : {}),
            };
          });
        }
      }

      const topImg = extractImageFromObject(rawData);
      if (topImg) {
        registerExtractedImage(topImg, {
          label: `${toolName} screenshot`,
          width: readDim(rawData, 'width'),
          height: readDim(rawData, 'height'),
          isTopLevel: true,
          vmFallback: buildVmFallback(),
        });
      }

      if (extractedImages.length > 0) {
        const primaryImage =
          extractedImages.find((img) => img.isTopLevel) ??
          extractedImages[extractedImages.length - 1];
        const primaryIndex = extractedImages.indexOf(primaryImage);

        const signedUrlsCount = extractedImages.filter((img) => Boolean(img.url)).length;
        const imageDescriptors = extractedImages.map((img, index) => {
          const includeThisDataUrl =
            wantsDataUrl &&
            (index === primaryIndex || (wantsAllFramesDataUrl && index >= extractedImages.length - 4));
          return {
            index,
            ...(img.url ? { url: img.url } : {}),
            mimeType: img.mimeType,
            sizeBytes: img.sizeBytes,
            ...(img.expiresAt ? { expiresAt: img.expiresAt } : {}),
            ...(img.label ? { label: img.label } : {}),
            ...(img.width ? { width: img.width } : {}),
            ...(img.height ? { height: img.height } : {}),
            ...(includeThisDataUrl
              ? { data_url: `data:${img.mimeType};base64,${img.base64}` }
              : {}),
          };
        });

        if (primaryImage.url) {
          sanitizedMeta['screenshot_url'] = primaryImage.url;
          sanitizedMeta['screenshot_markdown'] = `![${primaryImage.label || 'VM Screenshot'}](${primaryImage.url})`;
        }
        sanitizedMeta['screenshot_mime_type'] = primaryImage.mimeType;
        sanitizedMeta['screenshot_size_bytes'] = primaryImage.sizeBytes;
        if (primaryImage.expiresAt) {
          sanitizedMeta['screenshot_expires_at'] = primaryImage.expiresAt;
        }
        sanitizedMeta['images'] = imageDescriptors;
        if (wantsDataUrl) {
          sanitizedMeta['data_url'] = `data:${primaryImage.mimeType};base64,${primaryImage.base64}`;
        }

        const includeImageBlocks = imageFormat !== 'url';
        const includeResourceBlock = imageFormat === 'all';
        const contentItems: Array<Record<string, unknown>> = [];

        if (includeImageBlocks) {
          for (const img of extractedImages) {
            contentItems.push({
              type: 'image',
              data: img.base64,
              mimeType: img.mimeType,
            });
          }
        }

        if (includeResourceBlock && primaryImage.url) {
          contentItems.push({
            type: 'resource',
            resource: {
              uri: primaryImage.url,
              mimeType: primaryImage.mimeType,
              blob: primaryImage.base64,
            },
          });
        }

        sanitizedMeta['media_delivery'] = {
          format: 'universal_v1',
          requested_mode: imageFormat,
          image_count: extractedImages.length,
          inline_image_blocks: includeImageBlocks ? extractedImages.length : 0,
          embedded_resource_blocks: includeResourceBlock && primaryImage.url ? 1 : 0,
          signed_urls_included: signedUrlsCount > 0,
          url_ttl_seconds: MEDIA_TTL_SECONDS,
          inline_data_url_included: wantsDataUrl,
          ...(primaryImage.url ? { primary_screenshot_url: primaryImage.url } : {}),
          supported_modes: ['universal', 'image_block', 'url', 'data_url', 'all'],
          note: wantsDataUrl
            ? 'Screenshot pixels are delivered via inline MCP image blocks, signed HTTPS URLs, and inline data_url inside text/structuredContent.'
            : 'Screenshot pixels are attached as standard MCP image content blocks AND mirrored as short-lived signed HTTPS URLs (screenshot_url, images[], frames[].screenshot_url, screenshot_markdown). If your client strips MCP image blocks and cannot fetch URLs, re-call with image_format: "data_url" (or include_data_url: true) to embed the PNG data_url directly in text/structuredContent.',
        };

        contentItems.push({
          type: 'text',
          text: JSON.stringify(sanitizedMeta, null, 2),
        });

        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: Boolean(outcome.isError),
            content: contentItems,
            structuredContent: sanitizedMeta,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: Boolean(outcome.isError),
          content: [
            {
              type: 'text',
              text: JSON.stringify(outcome.data, null, 2),
            },
          ],
          structuredContent: outcome.data,
        },
      };
    }

    case 'health/status': {
      const status = await executeMcpToolCall('cortex.get_platform_status', {}, context);
      return {
        jsonrpc: '2.0',
        id,
        result: status.data,
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}
