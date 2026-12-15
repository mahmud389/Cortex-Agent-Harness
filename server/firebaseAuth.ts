import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  emailVerified: boolean;
}

function resolveProjectId(): string | undefined {
  if (process.env['FIREBASE_PROJECT_ID']?.trim()) {
    return process.env['FIREBASE_PROJECT_ID'].trim();
  }
  if (process.env['VITE_FIREBASE_PROJECT_ID']?.trim()) {
    return process.env['VITE_FIREBASE_PROJECT_ID'].trim();
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Fallback to undefined if config file is unavailable
  }
  return undefined;
}

function getFirebaseAdminAuth() {
  const projectId = resolveProjectId();
  const app = getApps().length
    ? getApp()
    : initializeApp(projectId ? { projectId } : {});
  return getAuth(app);
}

/**
 * Verifies a Firebase ID token from an Authorization: Bearer <token> header.
 * Uses verifyIdToken(token) which requires NO IAM role and works on Starter Tier & Vercel.
 */
export async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.startsWith('ctx_mcp_')) return null;

  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email ?? null,
      name: (decoded['name'] as string | undefined) ?? null,
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}

export function getFirebaseProjectId(): string | null {
  return resolveProjectId() ?? null;
}
