import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MIN_TTL_MINUTES = 5;
export const MAX_TTL_MINUTES = 43200; // 30 days (1 month)
export const DEFAULT_TTL_MINUTES = 60;

export type CustomMcpAuthMode = 'none' | 'bearer' | 'oauth' | 'pkce';

export interface StoredCustomMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface StoredCustomMcpOAuth {
  authorizationServer?: string | null;
  authorizationEndpoint?: string | null;
  tokenEndpoint?: string | null;
  registrationEndpoint?: string | null;
  supportsDcr?: boolean;
  supportsPkceS256?: boolean;
  scopes?: string[];
  clientId?: string | null;
  clientSecret?: string | null;
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresAt?: number | null;
}

export interface StoredCustomMcp {
  id: string;
  slug: string;
  ownerUid: string | null;
  name: string;
  url: string;
  authMode: CustomMcpAuthMode;
  status: 'connected' | 'requires_auth' | 'error';
  lastError?: string | null;
  bearerToken?: string;
  bearerHint?: string | null;
  description?: string;
  source: 'app' | 'mcp';
  oauth?: StoredCustomMcpOAuth | null;
  tools?: StoredCustomMcpTool[];
  serverInfo?: { name?: string; version?: string } | null;
  lastSyncedAt?: string | null;
  lastCheckedAt?: string | null;
  createdAt: string;
}

export interface StoredDisposableProject {
  id: string;
  ownerUid: string | null;
  name: string;
  description: string;
  html: string;
  files: Array<{ path: string; content: string }>;
  ttlMinutes: number;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

const globalCortexStore = globalThis as typeof globalThis & {
  __cortexCustomMcpsMap?: Map<string, StoredCustomMcp>;
  __cortexProjectsMap?: Map<string, StoredDisposableProject>;
  __cortexRevokedProjectIds?: Map<string, string>;
  __cortexCatalogSecretsMap?: Map<string, { value: string; hint: string; updatedAt: string }>;
};

const customMcpsMap = (globalCortexStore.__cortexCustomMcpsMap ??= new Map());
const projectsMap = (globalCortexStore.__cortexProjectsMap ??= new Map());
const revokedProjectIds = (globalCortexStore.__cortexRevokedProjectIds ??= new Map());
const catalogSecretsMap = (globalCortexStore.__cortexCatalogSecretsMap ??= new Map());

const SECRETS_CACHE_FILE = path.join(process.cwd(), '.cortex_secrets_cache.json');

function persistCatalogSecretsToDisk() {
  try {
    const obj: Record<string, { value: string; hint: string; updatedAt: string }> = {};
    for (const [k, v] of catalogSecretsMap.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(SECRETS_CACHE_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {}
}

function loadCatalogSecretsFromDisk() {
  try {
    if (fs.existsSync(SECRETS_CACHE_FILE)) {
      const raw = fs.readFileSync(SECRETS_CACHE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, { value: string; hint: string; updatedAt: string }>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v.value === 'string') {
            catalogSecretsMap.set(k, v);
          }
        }
      }
    }
  } catch {}
}

loadCatalogSecretsFromDisk();

export function clampTtlMinutes(raw: unknown): number {
  const coerced =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim().length > 0
        ? Number(raw.trim())
        : NaN;
  const n = Number.isFinite(coerced) ? Math.round(coerced) : DEFAULT_TTL_MINUTES;
  return Math.max(MIN_TTL_MINUTES, Math.min(MAX_TTL_MINUTES, n));
}

function maskToken(token: string): string {
  const t = token.trim();
  if (t.length <= 8) return `${t.slice(0, 2)}••••`;
  return `${t.slice(0, 4)}••••${t.slice(-4)}`;
}

function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'project';
}

function pruneExpiredProjects(): void {
  const now = Date.now();
  for (const [id, proj] of projectsMap.entries()) {
    if (proj.expiresAtMs <= now) {
      projectsMap.delete(id);
    }
  }
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function makeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'custom'
  );
}

export function sanitizeCustomMcp(entry: StoredCustomMcp) {
  const oauth = entry.oauth
    ? {
        authorizationServer: entry.oauth.authorizationServer ?? null,
        authorizationEndpoint: entry.oauth.authorizationEndpoint ?? null,
        tokenEndpoint: entry.oauth.tokenEndpoint ?? null,
        registrationEndpoint: entry.oauth.registrationEndpoint ?? null,
        supportsDcr: Boolean(entry.oauth.supportsDcr),
        supportsPkceS256: Boolean(entry.oauth.supportsPkceS256),
        scopes: entry.oauth.scopes ?? [],
        clientIdConfigured: Boolean(entry.oauth.clientId),
        authenticated: Boolean(entry.oauth.accessToken),
        refreshAvailable: Boolean(entry.oauth.refreshToken),
        expiresAt: entry.oauth.expiresAt ? new Date(entry.oauth.expiresAt).toISOString() : null,
      }
    : null;
  const tools = entry.tools ?? [];
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    url: entry.url,
    authMode: entry.authMode,
    status: entry.status,
    lastError: entry.lastError ?? null,
    bearerHint: entry.bearerHint ?? null,
    description: entry.description || '',
    source: entry.source,
    oauth,
    serverInfo: entry.serverInfo ?? null,
    toolCount: tools.length,
    tools: tools.map((t) => ({
      name: t.name,
      namespacedName: `custom.${entry.slug}.${t.name}`,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
    lastSyncedAt: entry.lastSyncedAt ?? null,
    lastCheckedAt: entry.lastCheckedAt ?? null,
    createdAt: entry.createdAt,
  };
}

export function addCustomMcp(input: {
  ownerUid?: string | null;
  name: string;
  url: string;
  authMode?: CustomMcpAuthMode;
  bearerToken?: string;
  description?: string;
  source?: 'app' | 'mcp';
  status?: 'connected' | 'requires_auth' | 'error';
  lastError?: string | null;
  oauth?: StoredCustomMcpOAuth | null;
  tools?: StoredCustomMcpTool[];
  serverInfo?: { name?: string; version?: string } | null;
  lastSyncedAt?: string | null;
  lastCheckedAt?: string | null;
}): StoredCustomMcp {
  const id = `cmcp_${crypto.randomBytes(6).toString('hex')}`;
  const cleanToken = input.bearerToken?.trim() || '';
  const authMode: CustomMcpAuthMode = input.authMode || (cleanToken ? 'bearer' : 'none');
  const slugBase = makeSlug(input.name);
  let slug = slugBase;
  const existingSlugs = new Set(Array.from(customMcpsMap.values()).map((m) => m.slug));
  if (existingSlugs.has(slug)) {
    slug = `${slugBase}_${id.slice(-4)}`;
  }
  const initialStatus: StoredCustomMcp['status'] =
    input.status ||
    (authMode === 'none'
      ? 'connected'
      : authMode === 'bearer' && cleanToken
        ? 'connected'
        : input.oauth?.accessToken
          ? 'connected'
          : 'requires_auth');
  const record: StoredCustomMcp = {
    id,
    slug,
    ownerUid: input.ownerUid ?? null,
    name: input.name.trim().slice(0, 80),
    url: input.url.trim(),
    authMode,
    status: initialStatus,
    lastError: input.lastError ?? null,
    ...(cleanToken ? { bearerToken: cleanToken, bearerHint: maskToken(cleanToken) } : { bearerHint: null }),
    description: (input.description || '').trim().slice(0, 300),
    source: input.source || 'app',
    oauth: input.oauth ?? null,
    tools: input.tools ?? [],
    serverInfo: input.serverInfo ?? null,
    lastSyncedAt: input.lastSyncedAt ?? null,
    lastCheckedAt: input.lastCheckedAt ?? null,
    createdAt: new Date().toISOString(),
  };
  customMcpsMap.set(id, record);
  return record;
}

export function getCustomMcpById(id: string, ownerUid?: string | null): StoredCustomMcp | null {
  const existing = customMcpsMap.get(id);
  if (!existing) return null;
  if (ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) return null;
  return existing;
}

export function findCustomMcpBySlug(slug: string, ownerUid?: string | null): StoredCustomMcp | null {
  for (const m of customMcpsMap.values()) {
    if (m.slug !== slug) continue;
    if (ownerUid && m.ownerUid && m.ownerUid !== ownerUid) continue;
    return m;
  }
  return null;
}

export function updateCustomMcp(
  id: string,
  patch: Partial<StoredCustomMcp> & { clearBearer?: boolean },
): StoredCustomMcp | null {
  const existing = customMcpsMap.get(id);
  if (!existing) return null;
  const next: StoredCustomMcp = {
    ...existing,
    ...patch,
    oauth: patch.oauth === undefined ? existing.oauth : patch.oauth ? { ...(existing.oauth || {}), ...patch.oauth } : null,
  };
  if (patch.clearBearer) {
    delete next.bearerToken;
    next.bearerHint = null;
  } else if (typeof patch.bearerToken === 'string' && patch.bearerToken.trim()) {
    next.bearerToken = patch.bearerToken.trim();
    next.bearerHint = maskToken(patch.bearerToken);
  }
  customMcpsMap.set(id, next);
  return next;
}

export function listCustomMcpsRaw(ownerUid?: string | null): StoredCustomMcp[] {
  return Array.from(customMcpsMap.values())
    .filter((m) => !ownerUid || !m.ownerUid || m.ownerUid === ownerUid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listCustomMcps(ownerUid?: string | null) {
  return listCustomMcpsRaw(ownerUid).map(sanitizeCustomMcp);
}

export function removeCustomMcp(id: string, ownerUid?: string | null): boolean {
  const existing = customMcpsMap.get(id);
  if (!existing) return false;
  if (ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) return false;
  return customMcpsMap.delete(id);
}

// Per-user catalog provider API keys (Postgres, Cloudflare, Linear, Notion, Slack, etc.)
function catalogKey(ownerUid: string, providerId: string): string {
  return `${ownerUid}:${providerId}`;
}

export function saveCatalogProviderSecret(ownerUid: string, providerId: string, secretValue: string) {
  const trimmed = secretValue.trim();
  const hint = maskToken(trimmed);
  const updatedAt = new Date().toISOString();
  catalogSecretsMap.set(catalogKey(ownerUid, providerId), { value: trimmed, hint, updatedAt });
  persistCatalogSecretsToDisk();
  return { providerId, configured: true, hint, updatedAt };
}

export function getCatalogProviderSecret(ownerUid: string | null | undefined, providerId: string): string | null {
  if (!ownerUid) return null;
  return catalogSecretsMap.get(catalogKey(ownerUid, providerId))?.value ?? null;
}

export function listCatalogProviderSecrets(ownerUid: string | null | undefined): Record<string, { configured: boolean; hint: string; updatedAt: string }> {
  const out: Record<string, { configured: boolean; hint: string; updatedAt: string }> = {};
  if (!ownerUid) return out;
  const prefix = `${ownerUid}:`;
  for (const [k, v] of catalogSecretsMap.entries()) {
    if (k.startsWith(prefix)) {
      const providerId = k.slice(prefix.length);
      out[providerId] = { configured: true, hint: v.hint, updatedAt: v.updatedAt };
    }
  }
  return out;
}

export function deleteCatalogProviderSecret(ownerUid: string, providerId: string): boolean {
  const deleted = catalogSecretsMap.delete(catalogKey(ownerUid, providerId));
  if (deleted) {
    persistCatalogSecretsToDisk();
  }
  return deleted;
}

export function createDisposableProject(input: {
  ownerUid?: string | null;
  name: string;
  description?: string;
  ttlMinutes?: unknown;
  html?: string;
  files?: Array<{ path: string; content: string }>;
}): StoredDisposableProject {
  pruneExpiredProjects();
  const ttlMinutes = clampTtlMinutes(input.ttlMinutes);
  const now = Date.now();
  const expiresAtMs = now + ttlMinutes * 60 * 1000;
  const slug = slugifyName(input.name);
  const id = `${slug}-${crypto.randomBytes(3).toString('hex')}`;
  const filesRaw = input.files as unknown;
  let files: Array<{ path: string; content: string }> = [];
  if (Array.isArray(filesRaw)) {
    files = filesRaw
      .filter((f) => typeof f?.path === 'string' && typeof f?.content === 'string')
      .slice(0, 50)
      .map((f) => ({ path: f.path.trim().slice(0, 200), content: f.content }));
  } else if (filesRaw && typeof filesRaw === 'object') {
    files = Object.entries(filesRaw as Record<string, unknown>)
      .filter(([, content]) => typeof content === 'string')
      .slice(0, 50)
      .map(([p, content]) => ({ path: p.trim().slice(0, 200), content: content as string }));
  }

  const indexFile = files.find((f) => /(^|\/)index\.html$/i.test(f.path));
  const rawHtml =
    typeof input.html === 'string' && input.html.trim().length > 0
      ? input.html
      : indexFile?.content || '';

  if (files.length === 0 && rawHtml.trim().length > 0) {
    files = [{ path: 'index.html', content: rawHtml }];
  }

  const record: StoredDisposableProject = {
    id,
    ownerUid: input.ownerUid ?? null,
    name: input.name.trim().slice(0, 120),
    description: (input.description || '').trim().slice(0, 500),
    html: rawHtml,
    files,
    ttlMinutes,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
  };
  projectsMap.set(id, record);
  return record;
}

export function isProjectRevoked(id: string): boolean {
  return revokedProjectIds.has(id);
}

export function getRevokedAt(id: string): string | null {
  return revokedProjectIds.get(id) ?? null;
}

export function revokeDisposableProject(id: string, ownerUid?: string | null): boolean {
  const existing = projectsMap.get(id);
  if (existing && ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) {
    return false;
  }
  projectsMap.delete(id);
  revokedProjectIds.set(id, new Date().toISOString());
  // Keep revocation map bounded
  while (revokedProjectIds.size > 5000) {
    const oldest = revokedProjectIds.keys().next().value;
    if (!oldest) break;
    revokedProjectIds.delete(oldest);
  }
  return true;
}

export function searchDisposableProjects(opts: {
  ownerUid?: string | null;
  query?: string;
  extension?: string;
  hasHtml?: boolean;
  limit?: number;
  source?: StoredDisposableProject[];
}): StoredDisposableProject[] {
  pruneExpiredProjects();
  const base = opts.source ?? listDisposableProjects(opts.ownerUid ?? null);
  const q = (opts.query || '').trim().toLowerCase();
  const ext = (opts.extension || '').trim().toLowerCase().replace(/^\./, '');
  const limit = Math.max(1, Math.min(100, opts.limit ?? 50));

  return base
    .filter((p) => {
      if (isProjectRevoked(p.id)) return false;
      if (p.expiresAtMs <= Date.now()) return false;
      if (opts.hasHtml && !p.html.trim()) return false;
      if (ext && !p.files.some((f) => f.path.toLowerCase().endsWith(`.${ext}`))) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.files.some((f) => f.path.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export function getDisposableProject(id: string): {
  found: boolean;
  expired: boolean;
  revoked?: boolean;
  project: StoredDisposableProject | null;
} {
  if (revokedProjectIds.has(id)) {
    return { found: false, expired: false, revoked: true, project: null };
  }
  const existing = projectsMap.get(id);
  if (!existing) return { found: false, expired: false, project: null };
  if (existing.expiresAtMs <= Date.now()) {
    projectsMap.delete(id);
    return { found: false, expired: true, project: null };
  }
  return { found: true, expired: false, project: existing };
}

export function listDisposableProjects(ownerUid?: string | null): StoredDisposableProject[] {
  pruneExpiredProjects();
  return Array.from(projectsMap.values())
    .filter((p) => !revokedProjectIds.has(p.id) && (!ownerUid || !p.ownerUid || p.ownerUid === ownerUid))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteDisposableProject(id: string, ownerUid?: string | null): boolean {
  const existing = projectsMap.get(id);
  if (!existing) return false;
  if (ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) return false;
  revokedProjectIds.set(id, new Date().toISOString());
  return projectsMap.delete(id);
}

export function upsertDisposableProject(project: StoredDisposableProject): StoredDisposableProject {
  pruneExpiredProjects();
  if (revokedProjectIds.has(project.id)) return project;
  projectsMap.set(project.id, project);
  return project;
}

export function updateDisposableProjectFile(
  id: string,
  filePath: string,
  content: string,
  ownerUid?: string | null,
): StoredDisposableProject | null {
  const existing = projectsMap.get(id);
  if (!existing) return null;
  if (existing.expiresAtMs <= Date.now()) {
    projectsMap.delete(id);
    return null;
  }
  if (ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) return null;
  const cleanPath = filePath.trim().slice(0, 200);
  const idx = existing.files.findIndex((f: { path: string; content: string }) => f.path === cleanPath);
  if (idx === -1) {
    existing.files.push({ path: cleanPath, content });
  } else {
    existing.files[idx] = { path: cleanPath, content };
  }
  if (/(^|\/)index\.html$/i.test(cleanPath)) {
    existing.html = content;
  }
  projectsMap.set(id, existing);
  return existing;
}
