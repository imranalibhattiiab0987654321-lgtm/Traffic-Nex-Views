import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type Unsubscribe,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export const OWNER_GMAIL = 'imranaliking1126@gmail.com';

export async function signInWithGooglePopup(loginHint?: string): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  // If already verified in Firebase Auth with the requested Owner account, reuse fresh ID token immediately
  if (
    loginHint &&
    auth.currentUser &&
    auth.currentUser.email?.toLowerCase() === loginHint.trim().toLowerCase()
  ) {
    const idToken = await auth.currentUser.getIdToken(true);
    return { idToken, firebaseUser: auth.currentUser };
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters(
    loginHint
      ? { prompt: 'select_account', login_hint: loginHint }
      : { prompt: 'select_account' },
  );
  const credential = await signInWithPopup(auth, provider);
  const idToken = await credential.user.getIdToken();
  return { idToken, firebaseUser: credential.user };
}

export async function signInWithGoogleRedirect(loginHint?: string): Promise<void> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters(
    loginHint
      ? { prompt: 'select_account', login_hint: loginHint }
      : { prompt: 'select_account' },
  );
  await signInWithRedirect(auth, provider);
}

export async function consumeGoogleRedirectResult(): Promise<{ idToken: string; firebaseUser: FirebaseUser } | null> {
  const credential = await getRedirectResult(auth).catch(() => null);
  if (!credential?.user) return null;
  const idToken = await credential.user.getIdToken();
  return { idToken, firebaseUser: credential.user };
}

export function onFirebaseAuthStateChanged(cb: (fbUser: FirebaseUser | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export async function signOutFirebase(): Promise<void> {
  await firebaseSignOut(auth).catch(() => {});
}

export async function syncFirebaseUserAndWorkspace(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string | null;
  role: 'owner' | 'admin' | 'analyst' | 'viewer';
  siteId: string;
}): Promise<void> {
  const uid = params.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!uid || !auth.currentUser || auth.currentUser.uid !== params.uid) return;

  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const cleanRole =
      params.role === 'owner' && params.email.trim().toLowerCase() === 'imranaliking1126@gmail.com'
        ? 'owner'
        : 'analyst';
    const cleanName = (params.displayName || params.email.split('@')[0] || 'Operator').slice(0, 100);
    const cleanPhoto = params.photoUrl ? params.photoUrl.slice(0, 512) : undefined;

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: cleanName,
        ...(cleanPhoto ? { photoUrl: cleanPhoto } : {}),
        role: cleanRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: cleanName,
        ...(cleanPhoto ? { photoUrl: cleanPhoto } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const privatePath = `users/${uid}/private/info`;
  try {
    const privRef = doc(db, 'users', uid, 'private', 'info');
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid,
        email: params.email.slice(0, 254),
        emailVerified: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privRef, {
        email: params.email.slice(0, 254),
        emailVerified: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }

  const wsPath = `workspaces/${uid}`;
  try {
    const wsRef = doc(db, 'workspaces', uid);
    const wsSnap = await getDoc(wsRef);
    const cleanSiteId = params.siteId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'site-tn-main';
    if (!wsSnap.exists()) {
      await setDoc(wsRef, {
        ownerId: uid,
        siteId: cleanSiteId,
        concurrentTabs: 24,
        dwellMinSec: 10,
        dwellMaxSec: 60,
        safeClickMode: 'articles_and_images',
        nextStepMode: 'auto_fill_or_rotate',
        focusCountries: ['AU', 'US', 'GB', 'CH', 'CA', 'DE', 'FR', 'ES'],
        proxyEnabled: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }
}
