import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  inMemoryPersistence,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  User,
  UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  BROWSER_LOCAL_STORAGE_KEYS,
  PINNED_FIRESTORE_DATABASE_ID,
} from './constants/storageKeys';

const app = initializeApp(firebaseConfig);
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';
const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  PINNED_FIRESTORE_DATABASE_ID;
export const db = getFirestore(app, firestoreDatabaseId);
export const auth = getAuth(app);
auth.languageCode = 'vi';

// Ensure persistent session storage across page reloads (configured once at startup,
// NEVER awaited inside a click handler so Chrome/Edge preserve user-gesture activation).
void setPersistence(auth, browserLocalPersistence).catch(() =>
  setPersistence(auth, browserSessionPersistence).catch(() => {
    // Keep default Firebase persistence if browser restricts storage APIs
  })
);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function hasPasswordAuthProvider(user: User | null): boolean {
  if (!user) return false;
  return user.providerData.some((item) => item.providerId === 'password');
}

export function hasGoogleAuthProvider(user: User | null): boolean {
  if (!user) return false;
  return user.providerData.some((item) => item.providerId === 'google.com');
}

/**
 * Direct Email & Password sign-in (zero OAuth popups).
 */
export function signInWithEmailPassword(
  email: string,
  password: string
): Promise<UserCredential> {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

/**
 * Registers a new Email & Password account, saves displayName, and sends a
 * verification email (required by Firestore security rules for verified accounts).
 */
export async function registerWithEmailPassword(params: {
  displayName: string;
  email: string;
  password: string;
}): Promise<UserCredential> {
  const credential = await createUserWithEmailAndPassword(
    auth,
    params.email.trim(),
    params.password
  );
  const trimmedName = params.displayName.trim();
  if (trimmedName) {
    await updateProfile(credential.user, { displayName: trimmedName });
  }
  try {
    await sendEmailVerification(credential.user);
  } catch (err) {
    // Do not fail account creation if verification dispatch hits rate limit; user can resend in UI.
    console.warn('Unable to dispatch initial verification email:', err);
  }
  return credential;
}

/**
 * Resends email verification link for the currently signed-in unverified account.
 */
export async function resendVerificationEmailForCurrentUser(): Promise<void> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Không tìm thấy phiên tài khoản cần xác minh email.');
  }
  await sendEmailVerification(current);
}

/**
 * Reloads the current Firebase Auth user and forces a fresh ID token so
 * updated email_verified claims take effect immediately.
 */
export async function reloadCurrentAuthUser(): Promise<User | null> {
  const current = auth.currentUser;
  if (!current) return null;
  await reload(current);
  await current.getIdToken(true);
  return auth.currentUser;
}

/**
 * Sends a Firebase password reset link to the specified email address.
 */
export function requestPasswordReset(email: string): Promise<void> {
  return sendPasswordResetEmail(auth, email.trim());
}

/**
 * Links an Email & Password credential to an existing Google-signed-in account
 * so subsequent sign-ins work directly with Email & Password without OAuth popups.
 */
export async function linkPasswordToCurrentUser(
  newPassword: string
): Promise<UserCredential> {
  const current = auth.currentUser;
  if (!current || !current.email) {
    throw new Error('Không xác định được email tài khoản hiện tại để thiết lập mật khẩu.');
  }
  const credential = EmailAuthProvider.credential(current.email, newPassword);
  return linkWithCredential(current, credential);
}

/**
 * Changes the password for a user who already has the Email & Password provider linked.
 */
export async function changePasswordForCurrentUser(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email) {
    throw new Error('Không tìm thấy tài khoản hiện tại để đổi mật khẩu.');
  }
  const credential = EmailAuthProvider.credential(current.email, currentPassword);
  await reauthenticateWithCredential(current, credential);
  await updatePassword(current, newPassword);
}

/**
 * Invokes signInWithPopup synchronously within the user click call stack
 * (zero awaits beforehand) so Chrome/Edge never block the OAuth popup.
 */
export function signInWithGooglePopup(): Promise<UserCredential> {
  return signInWithPopup(auth, googleProvider);
}

/**
 * Fallback redirect sign-in for browsers/environments where popups are blocked
 * or unsupported.
 */
export function signInWithGoogleRedirect(): Promise<never> {
  return signInWithRedirect(auth, googleProvider);
}

/**
 * Completes a pending Google OAuth redirect sign-in on page load (if any).
 */
export function resolveGoogleRedirectResult(): Promise<UserCredential | null> {
  return getRedirectResult(auth);
}

/**
 * Isolated secondary Firebase App solely for Google Workspace (Drive & Sheets) OAuth.
 * Uses in-memory persistence so linking or switching to a DIFFERENT Google storage account
 * NEVER overwrites or signs out the primary Admin Firebase Auth session.
 */
const WORKSPACE_AUTH_APP_NAME = 'workspace-storage-oauth';
const workspaceAuthApp =
  getApps().find((a) => a.name === WORKSPACE_AUTH_APP_NAME) ??
  initializeApp(firebaseConfig, WORKSPACE_AUTH_APP_NAME);
const workspaceAuth = getAuth(workspaceAuthApp);
void setPersistence(workspaceAuth, inMemoryPersistence).catch(() => {
  // Ignore persistence fallback errors in restricted environments
});

export interface WorkspaceConnectedAccount {
  email: string;
  displayName: string;
  photoURL: string;
}

export interface WorkspaceAuthState {
  ready: boolean;
  account: WorkspaceConnectedAccount | null;
}

let workspaceAccessToken: string | null = null;
let workspaceConnectedAccount: WorkspaceConnectedAccount | null = null;

type WorkspaceTokenListener = (ready: boolean) => void;
type WorkspaceAuthListener = (state: WorkspaceAuthState) => void;
const workspaceTokenListeners = new Set<WorkspaceTokenListener>();
const workspaceAuthListeners = new Set<WorkspaceAuthListener>();

function notifyWorkspaceListeners(): void {
  const ready = Boolean(workspaceAccessToken);
  const snapshot: WorkspaceAuthState = {
    ready,
    account: workspaceConnectedAccount ? { ...workspaceConnectedAccount } : null,
  };
  for (const listener of workspaceTokenListeners) {
    listener(ready);
  }
  for (const listener of workspaceAuthListeners) {
    listener(snapshot);
  }
}

export function subscribeWorkspaceTokenChange(
  listener: WorkspaceTokenListener
): () => void {
  workspaceTokenListeners.add(listener);
  return () => {
    workspaceTokenListeners.delete(listener);
  };
}

export function subscribeWorkspaceAuthChange(
  listener: WorkspaceAuthListener
): () => void {
  workspaceAuthListeners.add(listener);
  return () => {
    workspaceAuthListeners.delete(listener);
  };
}

onAuthStateChanged(auth, (user) => {
  if (!user && (workspaceAccessToken !== null || workspaceConnectedAccount !== null)) {
    workspaceAccessToken = null;
    workspaceConnectedAccount = null;
    void signOut(workspaceAuth).catch(() => {
      // Ignore cleanup errors
    });
    notifyWorkspaceListeners();
  }
});

export function getWorkspaceAccessToken(): string | null {
  return workspaceAccessToken;
}

export function getWorkspaceConnectedAccount(): WorkspaceConnectedAccount | null {
  return workspaceConnectedAccount ? { ...workspaceConnectedAccount } : null;
}

export function getSheetsAccessToken(): string | null {
  return workspaceAccessToken;
}

export function getDriveAccessToken(): string | null {
  return workspaceAccessToken;
}

export function clearSheetsAccessToken(): void {
  if (workspaceAccessToken !== null || workspaceConnectedAccount !== null) {
    workspaceAccessToken = null;
    workspaceConnectedAccount = null;
    notifyWorkspaceListeners();
  }
}

export async function disconnectGoogleWorkspace(): Promise<void> {
  workspaceAccessToken = null;
  workspaceConnectedAccount = null;
  try {
    await signOut(workspaceAuth);
  } catch {
    // Ignore secondary auth sign-out errors
  }
  notifyWorkspaceListeners();
}

export interface ConnectWorkspaceOptions {
  /** Force Google Account Picker + consent screen to switch to another storage account */
  forceAccountPicker?: boolean;
  /** Optional email hint when reconnecting the same linked storage account */
  loginHint?: string;
}

export async function connectGoogleWorkspace(
  options?: ConnectWorkspaceOptions
): Promise<{
  user: User;
  accessToken: string;
  account: WorkspaceConnectedAccount;
}> {
  // Note: workspaceAuth persistence is already set to inMemoryPersistence at module init.
  // Do NOT await setPersistence() here—doing so breaks Chrome/Edge's synchronous user-gesture
  // window before signInWithPopup() and causes the browser to block the OAuth popup.
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/spreadsheets');
  provider.addScope('https://www.googleapis.com/auth/drive.file');

  const customParams: Record<string, string> = {
    prompt: options?.forceAccountPicker ? 'select_account consent' : 'select_account',
  };
  if (!options?.forceAccountPicker && options?.loginHint?.trim()) {
    customParams.login_hint = options.loginHint.trim();
  }
  provider.setCustomParameters(customParams);

  const result = await signInWithPopup(workspaceAuth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'Không nhận được mã truy cập Google Drive & Sheets từ cửa sổ đăng nhập Google.'
    );
  }

  const account: WorkspaceConnectedAccount = {
    email: result.user.email ?? '',
    displayName: result.user.displayName ?? '',
    photoURL: result.user.photoURL ?? '',
  };

  workspaceAccessToken = credential.accessToken;
  workspaceConnectedAccount = account;
  notifyWorkspaceListeners();
  return { user: result.user, accessToken: credential.accessToken, account };
}

export const connectGoogleSheets = connectGoogleWorkspace;
export const connectGoogleDrive = connectGoogleWorkspace;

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const info: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) ?? [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(info));
  throw new Error(JSON.stringify(info));
}

async function verifyFirestoreConnection(): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      const mode = window.localStorage.getItem(
        BROWSER_LOCAL_STORAGE_KEYS.workspaceStorageMode
      );
      if (mode === 'sheets_drive_primary') {
        return;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (err) {
    if (err instanceof Error && err.message.includes('the client is offline')) {
      console.error('Không thể kết nối Firestore. Vui lòng kiểm tra cấu hình Firebase.');
    }
  }
}

void verifyFirestoreConnection();
