export type AppView =
  | 'landing'
  | 'overview'
  | 'playground'
  | 'studio'
  | 'oauth'
  | 'chat'
  | 'hub'
  | 'explore'
  | 'terminal'
  | 'library'
  | 'files'
  | 'history'
  | 'intelligence'
  | 'agents'
  | 'browser'
  | 'vm'
  | 'security'
  | 'observability';

export interface McpServerItem {
  id: string;
  custom_mcp_id?: string;
  name: string;
  shortName: string;
  category: string;
  authMode:
    | 'pkce'
    | 'client_id'
    | 'bearer_token'
    | 'workspace_session'
    | 'google_workspace'
    | 'firebase_auth'
    | 'custom_pkce'
    | 'custom_oauth'
    | 'custom_bearer'
    | 'custom_none';
  isPrimary: boolean;
  description: string;
  namespace: string;
  sampleTools: string[];
  url?: string;
  tool_count?: number;
  status: 'connected' | 'requires_auth' | 'ready' | 'error';
  env_configured: boolean;
  envVarKey?: string;
}

export interface CatalogProviderSecretMeta {
  configured: boolean;
  hint: string;
  updatedAt: string;
}

export interface McpToolItem {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    module: string;
    permission: string;
    mutating: boolean;
    requiresApproval: boolean;
    customMcpId?: string;
    customMcpName?: string;
    remoteToolName?: string;
  };
}

export interface GithubConnectionStatus {
  connected: boolean;
  verified: boolean;
  auth_method: string | null;
  auth_mode?: 'pat' | 'token' | 'pkce' | 'env' | 'none';
  pkce_verified: boolean;
  lifetime?: boolean;
  masked_token?: string | null;
  scopes: string[];
  client_id_configured: boolean;
  redirect_uri: string;
  account?: string;
  reason?: string;
  token_valid?: boolean;
  token_expired?: boolean;
  refresh_available?: boolean;
  auto_refreshed?: boolean;
  expires_at?: string | null;
}

export interface VercelConnectionStatus {
  connected: boolean;
  verified: boolean;
  client_id_env_var: string;
  client_id_present: boolean;
  client_id_format_valid: boolean;
  client_id_matched: boolean;
  masked_client_id: string | null;
  token_configured: boolean;
  auth_mode?: 'user_token' | 'token' | 'client_id' | 'none';
  account?: { username: string | null; email: string | null; name: string | null } | null;
  reason?: string;
}

export interface EnvReadinessVar {
  key: string;
  configured: boolean;
  required: boolean;
  category: string;
  note: string;
}

export interface BearerTokenMeta {
  id: string;
  label: string;
  client: 'Claude' | 'Gemini' | 'ChatGPT' | 'Custom';
  prefix: string;
  createdAt: string;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  source: string;
  tool: string;
  status: 'ok' | 'warning' | 'error';
  summary: string;
  durationMs: number;
}

export interface WorkspaceFile {
  path: string;
  content: string;
  updatedAt: string;
}

export interface MemoryEntry {
  id: string;
  key: string;
  scope: 'global' | 'session';
  value: string;
  createdAt: string;
}

export interface SavedPrompt {
  id: string;
  title: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  toolResult?: {
    tool: string;
    ok: boolean;
    data: unknown;
  };
}

export interface SavedAppItem {
  id: string;
  name: string;
  description: string;
  filesCount: number;
  entry: string;
  repo?: string;
}

export interface CustomMcpOAuthInfo {
  authorizationServer: string | null;
  authorizationEndpoint: string | null;
  tokenEndpoint: string | null;
  registrationEndpoint: string | null;
  supportsDcr: boolean;
  supportsPkceS256: boolean;
  scopes: string[];
  clientIdConfigured: boolean;
  authenticated: boolean;
  refreshAvailable: boolean;
  expiresAt: string | null;
}

export interface CustomMcpDiscoveredTool {
  name: string;
  namespacedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface CustomMcpServer {
  id: string;
  slug?: string;
  name: string;
  url: string;
  authMode: 'none' | 'bearer' | 'oauth' | 'pkce';
  status?: 'connected' | 'requires_auth' | 'error';
  lastError?: string | null;
  bearerHint?: string | null;
  description?: string;
  source?: 'app' | 'mcp';
  oauth?: CustomMcpOAuthInfo | null;
  serverInfo?: { name?: string; version?: string } | null;
  toolCount?: number;
  tools?: CustomMcpDiscoveredTool[];
  lastSyncedAt?: string | null;
  lastCheckedAt?: string | null;
  createdAt: string;
}

export interface DisposableProject {
  id: string;
  name: string;
  description: string;
  html: string;
  files: Array<{ path: string; content: string }>;
  ttlMinutes: number;
  createdAt: string;
  expiresAt: string;
  url?: string;
}

