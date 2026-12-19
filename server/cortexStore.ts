import crypto from 'node:crypto';

export const MIN_TTL_MINUTES = 5;
export const MAX_TTL_MINUTES = 43200; // 30 days (1 month)
export const DEFAULT_TTL_MINUTES = 60;

export type CustomMcpAuthMode = 'none' | 'bearer' | 'oauth' | 'pkce';

export interface StoredCustomMcp {
  id: string;
  ownerUid: string | null;
  name: string;
  url: string;
  authMode: CustomMcpAuthMode;
  bearerToken?: string;
  bearerHint?: string | null;
  description?: string;
  source: 'app' | 'mcp';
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

const customMcpsMap = new Map<string, StoredCustomMcp>();
const projectsMap = new Map<string, StoredDisposableProject>();
const revokedProjectIds = new Map<string, string>(); // id -> revokedAt ISO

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

export function sanitizeCustomMcp(entry: StoredCustomMcp) {
  return {
    id: entry.id,
    name: entry.name,
    url: entry.url,
    authMode: entry.authMode,
    bearerHint: entry.bearerHint ?? null,
    description: entry.description || '',
    source: entry.source,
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
}): StoredCustomMcp {
  const id = `cmcp_${crypto.randomBytes(6).toString('hex')}`;
  const cleanToken = input.bearerToken?.trim() || '';
  const authMode: CustomMcpAuthMode = input.authMode || (cleanToken ? 'bearer' : 'none');
  const record: StoredCustomMcp = {
    id,
    ownerUid: input.ownerUid ?? null,
    name: input.name.trim().slice(0, 80),
    url: input.url.trim(),
    authMode,
    ...(cleanToken ? { bearerToken: cleanToken, bearerHint: maskToken(cleanToken) } : { bearerHint: null }),
    description: (input.description || '').trim().slice(0, 300),
    source: input.source || 'app',
    createdAt: new Date().toISOString(),
  };
  customMcpsMap.set(id, record);
  return record;
}

export function listCustomMcps(ownerUid?: string | null) {
  return Array.from(customMcpsMap.values())
    .filter((m) => !ownerUid || !m.ownerUid || m.ownerUid === ownerUid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(sanitizeCustomMcp);
}

export function removeCustomMcp(id: string, ownerUid?: string | null): boolean {
  const existing = customMcpsMap.get(id);
  if (!existing) return false;
  if (ownerUid && existing.ownerUid && existing.ownerUid !== ownerUid) return false;
  return customMcpsMap.delete(id);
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
  const idx = existing.files.findIndex((f) => f.path === cleanPath);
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
