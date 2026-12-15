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
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { ActivityEvent, BearerTokenMeta } from '../types/cortex';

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
