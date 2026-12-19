import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { ActivityEvent, BearerTokenMeta, DisposableProject } from '../types/cortex';

export interface SyncedConnectionDoc {
  ownerId: string;
  provider: string;
  authMethod: 'pkce' | 'client_id' | 'firebase' | 'token';
  verified: boolean;
  accountLabel?: string;
  maskedHint?: string;
  scopes?: string[];
  updatedAt: string;
}

export function subscribeUserConnections(
  userId: string,
  onUpdate: (connections: Record<string, SyncedConnectionDoc>) => void,
): Unsubscribe {
  const path = `users/${userId}/connections`;
  const colRef = collection(db, 'users', userId, 'connections');
  return onSnapshot(
    colRef,
    (snap) => {
      const map: Record<string, SyncedConnectionDoc> = {};
      snap.forEach((docSnap) => {
        map[docSnap.id] = docSnap.data() as SyncedConnectionDoc;
      });
      onUpdate(map);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeUserTokens(
  userId: string,
  onUpdate: (tokens: BearerTokenMeta[]) => void,
): Unsubscribe {
  const path = `users/${userId}/mcpTokens`;
  const q = query(collection(db, 'users', userId, 'mcpTokens'), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list: BearerTokenMeta[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as BearerTokenMeta;
        list.push({
          id: d.id,
          label: d.label,
          client: d.client,
          prefix: d.prefix,
          createdAt: d.createdAt,
        });
      });
      onUpdate(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeUserActivity(
  userId: string,
  onUpdate: (events: ActivityEvent[]) => void,
): Unsubscribe {
  const path = `users/${userId}/activity`;
  const q = query(collection(db, 'users', userId, 'activity'), orderBy('timestamp', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: ActivityEvent[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as ActivityEvent;
        list.push({
          id: d.id,
          timestamp: d.timestamp,
          source: d.source,
          tool: d.tool,
          status: d.status,
          summary: d.summary,
          durationMs: d.durationMs,
        });
      });
      onUpdate(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export async function syncConnectionRecord(
  userId: string,
  provider: string,
  payload: {
    authMethod: 'pkce' | 'client_id' | 'firebase' | 'token';
    verified: boolean;
    accountLabel?: string;
    maskedHint?: string;
    scopes?: string[];
  },
): Promise<void> {
  const path = `users/${userId}/connections/${provider}`;
  try {
    await setDoc(
      doc(db, 'users', userId, 'connections', provider),
      {
        ownerId: userId,
        provider,
        authMethod: payload.authMethod,
        verified: payload.verified,
        ...(payload.accountLabel ? { accountLabel: payload.accountLabel.slice(0, 120) } : {}),
        ...(payload.maskedHint ? { maskedHint: payload.maskedHint.slice(0, 64) } : {}),
        ...(payload.scopes ? { scopes: payload.scopes.slice(0, 20) } : {}),
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteConnectionRecord(userId: string, provider: string): Promise<void> {
  const path = `users/${userId}/connections/${provider}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'connections', provider));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncTokenMetaRecord(userId: string, meta: BearerTokenMeta): Promise<void> {
  const path = `users/${userId}/mcpTokens/${meta.id}`;
  try {
    await setDoc(doc(db, 'users', userId, 'mcpTokens', meta.id), {
      id: meta.id,
      ownerId: userId,
      label: meta.label.slice(0, 100),
      client: meta.client,
      prefix: meta.prefix.slice(0, 32),
      createdAt: meta.createdAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteTokenMetaRecord(userId: string, tokenId: string): Promise<void> {
  const path = `users/${userId}/mcpTokens/${tokenId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'mcpTokens', tokenId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncActivityRecord(userId: string, event: ActivityEvent): Promise<void> {
  const path = `users/${userId}/activity/${event.id}`;
  try {
    await setDoc(doc(db, 'users', userId, 'activity', event.id), {
      id: event.id,
      ownerId: userId,
      source: event.source.slice(0, 120),
      tool: event.tool.slice(0, 120),
      status: event.status,
      summary: event.summary.slice(0, 500),
      durationMs: Math.max(0, Math.min(600000, event.durationMs)),
      timestamp: event.timestamp,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveUserSecret(
  userId: string,
  provider: string,
  value: string,
): Promise<void> {
  const path = `users/${userId}/secrets/${provider}`;
  try {
    await setDoc(doc(db, 'users', userId, 'secrets', provider), {
      ownerId: userId,
      provider,
      value: value.trim(),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getUserSecret(userId: string, provider: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'secrets', provider));
    if (!snap.exists()) return null;
    const data = snap.data() as { value?: string };
    return typeof data.value === 'string' && data.value.trim().length > 0 ? data.value.trim() : null;
  } catch {
    return null;
  }
}

export async function deleteUserSecret(userId: string, provider: string): Promise<void> {
  const path = `users/${userId}/secrets/${provider}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'secrets', provider));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveUserCustomMcp(
  userId: string,
  item: {
    id: string;
    name: string;
    url: string;
    authMode: 'none' | 'bearer' | 'oauth' | 'pkce';
    bearerHint?: string | null;
    description?: string;
    source?: 'app' | 'mcp';
    createdAt: string;
  },
): Promise<void> {
  const path = `users/${userId}/customMcps/${item.id}`;
  try {
    await setDoc(doc(db, 'users', userId, 'customMcps', item.id), {
      id: item.id,
      ownerId: userId,
      name: item.name.slice(0, 80),
      url: item.url,
      authMode: item.authMode,
      ...(item.bearerHint ? { bearerHint: item.bearerHint } : {}),
      description: (item.description || '').slice(0, 300),
      source: item.source || 'app',
      createdAt: item.createdAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteUserCustomMcp(userId: string, mcpId: string): Promise<void> {
  const path = `users/${userId}/customMcps/${mcpId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'customMcps', mcpId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveDisposableProjectDoc(
  userId: string,
  project: {
    id: string;
    name: string;
    description: string;
    html: string;
    files: Array<{ path: string; content: string }>;
    ttlMinutes: number;
    createdAt: string;
    expiresAt: string;
  },
): Promise<void> {
  const path = `disposableProjects/${project.id}`;
  try {
    await setDoc(doc(db, 'disposableProjects', project.id), {
      id: project.id,
      ownerId: userId,
      name: project.name.slice(0, 120),
      description: project.description.slice(0, 500),
      html: project.html,
      files: project.files,
      ttlMinutes: Math.max(5, Math.min(43200, Math.round(project.ttlMinutes))),
      createdAt: project.createdAt,
      expiresAt: project.expiresAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function getDisposableProjectDoc(projectId: string) {
  try {
    const snap = await getDoc(doc(db, 'disposableProjects', projectId));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      id: string;
      name: string;
      description?: string;
      html?: string;
      files?: Array<{ path: string; content: string }>;
      ttlMinutes: number;
      createdAt: string;
      expiresAt: string;
    };
    if (Date.parse(data.expiresAt) <= Date.now()) {
      return { expired: true as const, project: null };
    }
    return {
      expired: false as const,
      project: {
        id: data.id,
        name: data.name,
        description: data.description || '',
        html: data.html || '',
        files: Array.isArray(data.files) ? data.files : [],
        ttlMinutes: data.ttlMinutes,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
      },
    };
  } catch {
    return null;
  }
}

export async function deleteDisposableProjectDoc(projectId: string): Promise<void> {
  const path = `disposableProjects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'disposableProjects', projectId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeUserDisposableProjects(
  userId: string,
  onUpdate: (projects: DisposableProject[]) => void,
): Unsubscribe {
  const path = 'disposableProjects';
  const q = query(
    collection(db, 'disposableProjects'),
    where('ownerId', '==', userId),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const list: DisposableProject[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Partial<DisposableProject>;
        if (!d.id || !d.name || !d.expiresAt) return;
        const expMs = Date.parse(d.expiresAt);
        if (!Number.isFinite(expMs) || expMs <= now) return;
        list.push({
          id: d.id,
          name: d.name,
          description: d.description || '',
          html: d.html || '',
          files: Array.isArray(d.files) ? d.files : [],
          ttlMinutes: typeof d.ttlMinutes === 'number' ? d.ttlMinutes : 60,
          createdAt: d.createdAt || new Date().toISOString(),
          expiresAt: d.expiresAt,
          url: `${window.location.origin}/p/${d.id}`,
        });
      });
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onUpdate(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

