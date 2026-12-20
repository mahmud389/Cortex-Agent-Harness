import fs from 'node:fs';
import path from 'node:path';
import type { StoredDisposableProject } from './cortexStore.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

function readFirebaseConfig(): FirebaseAppletConfig {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseAppletConfig;
    }
  } catch {
    // Ignore read errors on restricted serverless runtimes
  }
  return {};
}

function resolveFirestoreTarget() {
  const cfg = readFirebaseConfig();
  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['VITE_FIREBASE_PROJECT_ID']?.trim() ||
    cfg.projectId ||
    '';
  const databaseId =
    process.env['FIREBASE_DATABASE_ID']?.trim() ||
    cfg.firestoreDatabaseId ||
    'ai-studio-cortex-daa3cef7-bfbd-4fc3-a1a1-b4145fe09831';
  const apiKey =
    process.env['FIREBASE_API_KEY']?.trim() ||
    process.env['VITE_FIREBASE_API_KEY']?.trim() ||
    cfg.apiKey ||
    '';
  return { projectId, databaseId, apiKey };
}

function getDocumentsBaseUrl(): string | null {
  const { projectId, databaseId } = resolveFirestoreTarget();
  if (!projectId || projectId === 'remixed-project-id') return null;
  const dbSegment = encodeURIComponent(databaseId || '(default)');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${dbSegment}/documents`;
}

function isValidFirestoreId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

// ---------- Firestore REST Value Encoding / Decoding ----------

interface FsValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
}

function encodeProjectFields(proj: StoredDisposableProject, ownerId: string): Record<string, FsValue> {
  return {
    id: { stringValue: proj.id },
    ownerId: { stringValue: ownerId },
    name: { stringValue: proj.name.slice(0, 120) },
    description: { stringValue: proj.description.slice(0, 500) },
    html: { stringValue: proj.html },
    files: {
      arrayValue: {
        values: proj.files.slice(0, 50).map((f) => ({
          mapValue: {
            fields: {
              path: { stringValue: f.path.slice(0, 200) },
              content: { stringValue: f.content },
            },
          },
        })),
      },
    },
    ttlMinutes: { integerValue: String(Math.max(5, Math.min(43200, Math.round(proj.ttlMinutes)))) },
    createdAt: { stringValue: proj.createdAt },
    expiresAt: { stringValue: proj.expiresAt },
  };
}

function decodeProjectDoc(fields: Record<string, FsValue> | undefined): StoredDisposableProject | null {
  if (!fields) return null;
  const id = fields['id']?.stringValue;
  const name = fields['name']?.stringValue;
  const createdAt = fields['createdAt']?.stringValue;
  const expiresAt = fields['expiresAt']?.stringValue;
  if (!id || !name || !createdAt || !expiresAt) return null;

  const expiresAtMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresAtMs)) return null;

  const ttlRaw = fields['ttlMinutes']?.integerValue ?? fields['ttlMinutes']?.doubleValue;
  const ttlMinutes = Number(ttlRaw) || 60;
  const rawFiles = fields['files']?.arrayValue?.values || [];
  const files: Array<{ path: string; content: string }> = [];
  for (const item of rawFiles) {
    const f = item.mapValue?.fields;
    if (f?.['path']?.stringValue && typeof f?.['content']?.stringValue === 'string') {
      files.push({
        path: f['path'].stringValue,
        content: f['content'].stringValue,
      });
    }
  }

  return {
    id,
    ownerUid: fields['ownerId']?.stringValue || null,
    name,
    description: fields['description']?.stringValue || '',
    html: fields['html']?.stringValue || '',
    files,
    ttlMinutes,
    createdAt,
    expiresAt,
    expiresAtMs,
  };
}

// ---------- Public / Authenticated Firestore REST Operations ----------

/**
 * Fetches a single disposableProjects/{id} doc via Firestore REST.
 * Works with zero IAM because firestore.rules allows direct `get` by valid projectId.
 */
export async function firestoreGetDisposableProject(projectId: string): Promise<{
  found: boolean;
  expired: boolean;
  project: StoredDisposableProject | null;
  error?: string;
}> {
  if (!isValidFirestoreId(projectId)) {
    return { found: false, expired: false, project: null, error: 'Invalid project ID format.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base) {
    return { found: false, expired: false, project: null, error: 'Firestore project not configured.' };
  }

  const url = `${base}/disposableProjects/${encodeURIComponent(projectId)}${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, { method: 'GET' });
    if (resp.status === 404) {
      return { found: false, expired: false, project: null };
    }
    if (!resp.ok) {
      return { found: false, expired: false, project: null, error: `Firestore HTTP ${resp.status}` };
    }
    const doc = (await resp.json()) as { fields?: Record<string, FsValue> };
    const project = decodeProjectDoc(doc.fields);
    if (!project) return { found: false, expired: false, project: null };
    if (project.expiresAtMs <= Date.now()) {
      return { found: false, expired: true, project: null };
    }
    return { found: true, expired: false, project };
  } catch (err) {
    return {
      found: false,
      expired: false,
      project: null,
      error: err instanceof Error ? err.message : 'Firestore read failed.',
    };
  }
}

/**
 * Lists disposableProjects owned by the caller using their verified Firebase ID token.
 * Respects `allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid;` verbatim.
 */
export async function firestoreListUserProjects(
  ownerUid: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; projects: StoredDisposableProject[]; error?: string }> {
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !ownerUid || !firebaseIdToken) {
    return { ok: false, projects: [], error: 'Missing Firestore config or Firebase ID token.' };
  }

  const url = `${base}:runQuery${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firebaseIdToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'disposableProjects' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: ownerUid },
            },
          },
          limit: 50,
        },
      }),
    });
    if (!resp.ok) {
      return { ok: false, projects: [], error: `Firestore query HTTP ${resp.status}` };
    }
    const rows = (await resp.json()) as Array<{ document?: { fields?: Record<string, FsValue> } }>;
    const now = Date.now();
    const projects: StoredDisposableProject[] = [];
    for (const row of rows) {
      const p = decodeProjectDoc(row.document?.fields);
      if (p && p.expiresAtMs > now) projects.push(p);
    }
    projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, projects };
  } catch (err) {
    return {
      ok: false,
      projects: [],
      error: err instanceof Error ? err.message : 'Firestore query failed.',
    };
  }
}

/**
 * Persists a disposableProjects/{id} doc as the signed-in user via Firestore REST.
 * Note: firestore.rules enforces ownerId == request.auth.uid and `allow update: if false`,
 * so this creates a new doc under the caller's verified identity.
 */
export async function firestoreCreateUserProject(
  project: StoredDisposableProject,
  ownerUid: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidFirestoreId(project.id)) {
    return { ok: false, error: 'Invalid project ID format.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !ownerUid || !firebaseIdToken) {
    return { ok: false, error: 'Missing Firestore config or Firebase ID token.' };
  }

  const params = new URLSearchParams({ documentId: project.id });
  if (apiKey) params.set('key', apiKey);
  const url = `${base}/disposableProjects?${params.toString()}`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firebaseIdToken}`,
      },
      body: JSON.stringify({
        fields: encodeProjectFields(project, ownerUid),
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        error: `Firestore write HTTP ${resp.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Firestore write failed.' };
  }
}

/**
 * Deletes a disposableProjects/{id} doc as the verified owner via Firestore REST.
 */
export async function firestoreDeleteUserProject(
  projectId: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidFirestoreId(projectId)) {
    return { ok: false, error: 'Invalid project ID format.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !firebaseIdToken) {
    return { ok: false, error: 'Missing Firestore config or Firebase ID token.' };
  }
  const url = `${base}/disposableProjects/${encodeURIComponent(projectId)}${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${firebaseIdToken}`,
      },
    });
    if (!resp.ok && resp.status !== 404) {
      return { ok: false, error: `Firestore delete HTTP ${resp.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Firestore delete failed.' };
  }
}

/**
 * Reads a signed-in user's own Firestore collections (connections, memories, mcpTokens, activity, customMcps).
 * Strictly runs with the caller's Firebase ID token so firestore.rules owner isolation is enforced.
 */
export async function firestoreGetUserCollectionSummary(
  ownerUid: string,
  firebaseIdToken: string,
  collectionName: 'connections' | 'memories' | 'mcpTokens' | 'activity' | 'customMcps',
): Promise<{ ok: boolean; count: number; items: Array<Record<string, unknown>>; error?: string }> {
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !ownerUid || !firebaseIdToken) {
    return { ok: false, count: 0, items: [], error: 'Sign in with Firebase Auth to query private Firestore collections.' };
  }
  const url = `${base}/users/${encodeURIComponent(ownerUid)}/${collectionName}${apiKey ? `?key=${encodeURIComponent(apiKey)}&pageSize=25` : '?pageSize=25'}`;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
    });
    if (!resp.ok) {
      return { ok: false, count: 0, items: [], error: `Firestore HTTP ${resp.status}` };
    }
    const json = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, FsValue> }>;
    };
    const items = (json.documents || []).map((doc) => {
      const id = doc.name?.split('/').pop() || '';
      const out: Record<string, unknown> = { id };
      for (const [k, v] of Object.entries(doc.fields || {})) {
        if (typeof v.stringValue === 'string') out[k] = v.stringValue;
        else if (typeof v.booleanValue === 'boolean') out[k] = v.booleanValue;
        else if (typeof v.integerValue === 'string') out[k] = Number(v.integerValue);
        else if (typeof v.doubleValue === 'number') out[k] = v.doubleValue;
      }
      return out;
    });
    return { ok: true, count: items.length, items };
  } catch (err) {
    return {
      ok: false,
      count: 0,
      items: [],
      error: err instanceof Error ? err.message : 'Firestore read failed.',
    };
  }
}

export async function firestoreGetUserSecret(
  ownerUid: string,
  providerId: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; value: string | null; error?: string }> {
  if (!isValidFirestoreId(ownerUid) || !isValidFirestoreId(providerId)) {
    return { ok: false, value: null, error: 'Invalid secret path ID.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !firebaseIdToken) {
    return { ok: false, value: null, error: 'Missing Firestore config or Firebase ID token.' };
  }
  const url = `${base}/users/${encodeURIComponent(ownerUid)}/secrets/${encodeURIComponent(providerId)}${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
    });
    if (resp.status === 404) {
      return { ok: true, value: null };
    }
    if (!resp.ok) {
      return { ok: false, value: null, error: `Firestore secret HTTP ${resp.status}` };
    }
    const doc = (await resp.json()) as { fields?: Record<string, FsValue> };
    const value = doc.fields?.['value']?.stringValue;
    return { ok: true, value: typeof value === 'string' && value.trim() ? value.trim() : null };
  } catch (err) {
    return {
      ok: false,
      value: null,
      error: err instanceof Error ? err.message : 'Firestore secret read failed.',
    };
  }
}

export async function firestoreSetUserSecret(
  ownerUid: string,
  providerId: string,
  value: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidFirestoreId(ownerUid) || !isValidFirestoreId(providerId)) {
    return { ok: false, error: 'Invalid secret path ID.' };
  }
  const clean = value.trim();
  if (clean.length < 10 || clean.length > 512) {
    return { ok: false, error: 'Secret length must be between 10 and 512 characters.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !firebaseIdToken) {
    return { ok: false, error: 'Missing Firestore config or Firebase ID token.' };
  }
  const url = `${base}/users/${encodeURIComponent(ownerUid)}/secrets/${encodeURIComponent(providerId)}${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firebaseIdToken}`,
      },
      body: JSON.stringify({
        fields: {
          ownerId: { stringValue: ownerUid },
          provider: { stringValue: providerId },
          value: { stringValue: clean },
          updatedAt: { stringValue: new Date().toISOString() },
        },
      }),
    });
    if (!resp.ok) {
      return { ok: false, error: `Firestore secret write HTTP ${resp.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Firestore secret write failed.',
    };
  }
}

export async function firestoreDeleteUserSecret(
  ownerUid: string,
  providerId: string,
  firebaseIdToken: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidFirestoreId(ownerUid) || !isValidFirestoreId(providerId)) {
    return { ok: false, error: 'Invalid secret path ID.' };
  }
  const base = getDocumentsBaseUrl();
  const { apiKey } = resolveFirestoreTarget();
  if (!base || !firebaseIdToken) {
    return { ok: false, error: 'Missing Firestore config or Firebase ID token.' };
  }
  const url = `${base}/users/${encodeURIComponent(ownerUid)}/secrets/${encodeURIComponent(providerId)}${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
  try {
    const resp = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
    });
    if (!resp.ok && resp.status !== 404) {
      return { ok: false, error: `Firestore secret delete HTTP ${resp.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Firestore secret delete failed.',
    };
  }
}

export function getFirestoreTargetInfo() {
  const { projectId, databaseId, apiKey } = resolveFirestoreTarget();
  return {
    projectId: projectId || null,
    databaseId: databaseId || '(default)',
    restConfigured: Boolean(projectId && apiKey),
  };
}
