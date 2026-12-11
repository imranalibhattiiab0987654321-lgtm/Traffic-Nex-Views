import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiClientError, apiFetch, getAuthToken, setAuthToken, setUnauthorizedListener } from './api';
import {
  consumeGoogleRedirectResult,
  OWNER_GMAIL,
  onFirebaseAuthStateChanged,
  signInWithGooglePopup,
  signInWithGoogleRedirect,
  signOutFirebase,
  syncFirebaseUserAndWorkspace,
} from './firebase';
import type { UserProfile } from '../types';

const USER_STORAGE_KEY = 'tn_auth_user';
const MANUAL_SIGNOUT_KEY = 'tn_manual_signout';
export const OWNER_REDIRECT_KEY = 'tn_owner_redirect';

function readStoredUser(): UserProfile | null {
  if (typeof window === 'undefined') return null;
  const token = getAuthToken();
  if (!token) {
    try {
      window.localStorage.removeItem(USER_STORAGE_KEY);
    } catch {
      // ignore storage failure
    }
    return null;
  }
  try {
    const raw = window.localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && typeof parsed.email === 'string' && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function persistStoredUser(nextUser: UserProfile | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (nextUser) {
      window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    } else {
      window.localStorage.removeItem(USER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  error: string | null;
  errorCode: string | null;
  signInWithGoogle: (loginHint?: string) => Promise<void>;
  signInAsOwner: () => Promise<void>;
  signInAsGuest: (displayName?: string) => Promise<void>;
  clearError: () => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(() => readStoredUser());
  const [loading, setLoading] = useState<boolean>(() => Boolean(getAuthToken() && !readStoredUser()));
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const clearSessionState = useCallback(() => {
    setAuthToken(null);
    persistStoredUser(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedListener(() => {
      clearSessionState();
    });
    return () => setUnauthorizedListener(null);
  }, [clearSessionState]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setLoading(false);
    } else {
      let cancelled = false;
      void apiFetch<{ user: UserProfile }>('/api/v1/me')
        .then((res) => {
          if (cancelled) return;
          persistStoredUser(res.user);
          setUser(res.user);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof ApiClientError && err.status === 401) {
            clearSessionState();
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [clearSessionState]);

  // Consume Firebase redirect sign-in result if popup fallback used redirect
  useEffect(() => {
    let active = true;
    void consumeGoogleRedirectResult().then((res) => {
      if (!active || !res) return;
      void apiFetch<{ token: string; user: UserProfile; siteId?: string }>('/api/v1/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: res.idToken }),
      })
        .then((data) => {
          if (!active) return;
          try {
            window.sessionStorage.removeItem(MANUAL_SIGNOUT_KEY);
            if (data.user.role === 'owner' && data.user.email.toLowerCase() === OWNER_GMAIL) {
              window.sessionStorage.setItem(OWNER_REDIRECT_KEY, '1');
            }
          } catch {
            // ignore
          }
          setAuthToken(data.token);
          persistStoredUser(data.user);
          setUser(data.user);
          void syncFirebaseUserAndWorkspace({
            uid: res.firebaseUser.uid,
            email: res.firebaseUser.email ?? data.user.email,
            displayName: res.firebaseUser.displayName ?? data.user.displayName,
            photoUrl: res.firebaseUser.photoURL,
            role: data.user.role,
            siteId: data.siteId ?? 'site-tn-main',
          }).catch(() => {});
        })
        .catch(() => {});
    });

    const unsubscribe = onFirebaseAuthStateChanged((fbUser) => {
      if (!active || !fbUser) return;
      try {
        if (window.sessionStorage.getItem(MANUAL_SIGNOUT_KEY) === '1') return;
      } catch {
        // ignore storage restrictions
      }
      if (getAuthToken()) return;

      void fbUser
        .getIdToken()
        .then((idToken) =>
          apiFetch<{ token: string; user: UserProfile; siteId?: string }>('/api/v1/auth/google', {
            method: 'POST',
            body: JSON.stringify({ idToken }),
          }),
        )
        .then((data) => {
          if (!active) return;
          setAuthToken(data.token);
          persistStoredUser(data.user);
          setUser(data.user);
          void syncFirebaseUserAndWorkspace({
            uid: fbUser.uid,
            email: fbUser.email ?? data.user.email,
            displayName: fbUser.displayName ?? data.user.displayName,
            photoUrl: fbUser.photoURL,
            role: data.user.role,
            siteId: data.siteId ?? 'site-tn-main',
          }).catch(() => {});
        })
        .catch(() => {
          // Ignore silent auto-restore errors; user can click Continue with Google anytime
        });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async (loginHint?: string) => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      try {
        window.sessionStorage.removeItem(MANUAL_SIGNOUT_KEY);
      } catch {
        // ignore
      }
      const { idToken, firebaseUser } = await signInWithGooglePopup(loginHint);
      const data = await apiFetch<{ token: string; user: UserProfile; siteId?: string }>('/api/v1/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });

      const signedEmail = data.user.email.toLowerCase();
      if (signedEmail === OWNER_GMAIL && data.user.role === 'owner') {
        try {
          window.sessionStorage.setItem(OWNER_REDIRECT_KEY, '1');
        } catch {
          // ignore
        }
      }

      setAuthToken(data.token);
      persistStoredUser(data.user);
      setUser(data.user);

      // Sync public profile, isolated PII record, and workspace to Firestore cleanly
      void syncFirebaseUserAndWorkspace({
        uid: firebaseUser.uid,
        email: firebaseUser.email ?? data.user.email,
        displayName: firebaseUser.displayName ?? data.user.displayName,
        photoUrl: firebaseUser.photoURL,
        role: data.user.role,
        siteId: data.siteId ?? 'site-tn-main',
      }).catch((syncErr) => {
        console.warn('Firestore workspace sync deferred:', syncErr);
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        setErrorCode(err.code);
      } else if (err && typeof err === 'object' && 'code' in err) {
        const fbCode = String((err as { code?: string }).code ?? '');
        if (fbCode === 'auth/popup-blocked' || fbCode === 'auth/operation-not-supported-in-this-environment') {
          if (typeof window !== 'undefined' && window.self === window.top) {
            try {
              await signInWithGoogleRedirect(loginHint);
              return;
            } catch {
              setError('Your browser blocked the Google popup. Please allow popups for this site and try again.');
            }
          } else {
            setError('Your browser blocked the Google popup inside the preview frame. Please allow popups for this site and click again.');
          }
        } else if (fbCode === 'auth/popup-closed-by-user' || fbCode === 'auth/cancelled-popup-request') {
          setError('Google sign-in popup was closed before selecting an account. Please click Continue with Google again.');
        } else {
          setError(err instanceof Error ? err.message : 'Google sign-in failed');
        }
        setErrorCode(fbCode);
      } else {
        setError(err instanceof Error ? err.message : 'Google sign-in failed');
        setErrorCode(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const signInAsOwner = useCallback(async () => {
    try {
      window.sessionStorage.setItem(OWNER_REDIRECT_KEY, '1');
    } catch {
      // ignore
    }
    await signInWithGoogle(OWNER_GMAIL);
  }, [signInWithGoogle]);

  const signInAsGuest = useCallback(async (displayName?: string) => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      try {
        window.sessionStorage.removeItem(MANUAL_SIGNOUT_KEY);
      } catch {
        // ignore
      }
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/v1/auth/guest', {
        method: 'POST',
        body: JSON.stringify(displayName ? { displayName } : {}),
      });
      setAuthToken(res.token);
      persistStoredUser(res.user);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start instant workspace');
      setErrorCode(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setErrorCode(null);
  }, []);

  const signOut = useCallback(() => {
    try {
      window.sessionStorage.setItem(MANUAL_SIGNOUT_KEY, '1');
    } catch {
      // ignore
    }
    void apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
    void signOutFirebase();
    clearSessionState();
    setError(null);
    setErrorCode(null);
  }, [clearSessionState]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        error,
        errorCode,
        signInWithGoogle,
        signInAsOwner,
        signInAsGuest,
        clearError,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
