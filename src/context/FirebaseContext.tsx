import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
  workspaceGoogleProvider,
} from '../lib/firebase';
import { setGoogleWorkspaceTokenMemory } from '../lib/mcpClient';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  idToken: string | null;
  workspaceAccessToken: string | null;
  workspaceConnecting: boolean;
  workspaceError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  connectGoogleWorkspace: () => Promise<string | null>;
  disconnectGoogleWorkspace: () => void;
  signOutUser: () => Promise<void>;
  getFreshIdToken: () => Promise<string | null>;
}

const FirebaseContext = createContext<FirebaseContextValue | undefined>(undefined);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [workspaceAccessToken, setWorkspaceAccessToken] = useState<string | null>(null);
  const [workspaceConnecting, setWorkspaceConnecting] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void testFirestoreConnection();

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          const token = await nextUser.getIdToken();
          setIdToken(token);
          // Sync owner-only user profile document
          const profilePath = `users/${nextUser.uid}`;
          try {
            await setDoc(
              doc(db, 'users', nextUser.uid),
              {
                uid: nextUser.uid,
                displayName: (nextUser.displayName || 'Cortex User').slice(0, 120),
                email: (nextUser.email || '').slice(0, 200),
                updatedAt: new Date().toISOString(),
              },
              { merge: true },
            );
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, profilePath);
          }
        } catch {
          // Non-fatal profile sync error during auth bootstrap
        }
      } else {
        setIdToken(null);
        setWorkspaceAccessToken(null);
        setGoogleWorkspaceTokenMemory(null);
      }
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const token = await cred.user.getIdToken();
      setIdToken(token);
      return cred.user;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
      return null;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const connectGoogleWorkspace = useCallback(async (): Promise<string | null> => {
    setWorkspaceConnecting(true);
    setWorkspaceError(null);
    try {
      const cred = await signInWithPopup(auth, workspaceGoogleProvider);
      const idTok = await cred.user.getIdToken();
      setIdToken(idTok);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      const accessToken = oauthCred?.accessToken || null;
      if (!accessToken) {
        setWorkspaceError('Google did not return an OAuth access token. Ensure Gmail & Drive scopes are approved.');
        return null;
      }
      setWorkspaceAccessToken(accessToken);
      setGoogleWorkspaceTokenMemory(accessToken);
      return accessToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Workspace authorization failed.';
      setWorkspaceError(msg);
      return null;
    } finally {
      setWorkspaceConnecting(false);
    }
  }, []);

  const disconnectGoogleWorkspace = useCallback(() => {
    setWorkspaceAccessToken(null);
    setWorkspaceError(null);
    setGoogleWorkspaceTokenMemory(null);
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setUser(null);
    setIdToken(null);
    setWorkspaceAccessToken(null);
    setWorkspaceError(null);
    setGoogleWorkspaceTokenMemory(null);
  }, []);

  const getFreshIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth.currentUser) return null;
    const token = await auth.currentUser.getIdToken();
    setIdToken(token);
    return token;
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        signingIn,
        authError,
        idToken,
        workspaceAccessToken,
        workspaceConnecting,
        workspaceError,
        signInWithGoogle,
        connectGoogleWorkspace,
        disconnectGoogleWorkspace,
        signOutUser,
        getFreshIdToken,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebaseAuth(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
}
