import fs from 'node:fs';
import path from 'node:path';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  emailVerified: boolean;
}

const FIREBASE_PROJECT_ID_FALLBACK = 'gen-lang-client-0545383741';

function readConfig(): { projectId?: string; apiKey?: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        apiKey?: string;
      };
    }
  } catch {
    // Ignore fs errors on restricted serverless runtimes
  }
  return {};
}

function resolveProjectId(): string | undefined {
  if (process.env['FIREBASE_PROJECT_ID']?.trim()) {
    return process.env['FIREBASE_PROJECT_ID'].trim();
  }
  if (process.env['VITE_FIREBASE_PROJECT_ID']?.trim()) {
    return process.env['VITE_FIREBASE_PROJECT_ID'].trim();
  }
  return readConfig().projectId || FIREBASE_PROJECT_ID_FALLBACK;
}

function resolveApiKey(): string | undefined {
  if (process.env['FIREBASE_API_KEY']?.trim()) {
    return process.env['FIREBASE_API_KEY'].trim();
  }
  if (process.env['VITE_FIREBASE_API_KEY']?.trim()) {
    return process.env['VITE_FIREBASE_API_KEY'].trim();
  }
  return readConfig().apiKey;
}

/**
 * Verifies a Firebase ID token from an Authorization: Bearer <token> header.
 * Uses firebase-admin verifyIdToken when available, and falls back to the
 * Firebase Auth accounts:lookup REST endpoint so verification never crashes
 * on Vercel serverless cold starts.
 */
export async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.startsWith('ctx_mcp_')) return null;

  // Primary: Firebase Admin verifyIdToken (dynamic import so serverless bundling never crashes)
  try {
    const [{ getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
    ]);
    const projectId = resolveProjectId();
    const app = getApps().length
      ? getApp()
      : initializeApp(projectId ? { projectId } : {});
    const decoded = await getAuth(app).verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email ?? null,
      name: (decoded['name'] as string | undefined) ?? null,
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    // Fallback below
  }

  // Fallback: Official Firebase Auth REST verification (works everywhere with zero IAM/native deps)
  const apiKey = resolveApiKey();
  if (!apiKey) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        displayName?: string;
        emailVerified?: boolean;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId) return null;
    return {
      uid: u.localId,
      email: u.email ?? null,
      name: u.displayName ?? null,
      emailVerified: Boolean(u.emailVerified),
    };
  } catch {
    return null;
  }
}

export function getFirebaseProjectId(): string | null {
  return resolveProjectId() ?? null;
}
