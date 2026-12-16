import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface VerifiedFirebaseGoogleToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  photoURL: string;
  providerId: string;
}

type TokenVerifierFn = (idToken: string) => Promise<VerifiedFirebaseGoogleToken>;

let testVerifierOverride: TokenVerifierFn | null = null;
let cachedFirebaseProjectId: string | null = null;

export function setFirebaseTokenVerifierForTest(
  verifier: TokenVerifierFn | null
): void {
  testVerifierOverride = verifier;
}

export function readFirebaseProjectIdFromConfig(): string {
  if (cachedFirebaseProjectId !== null) return cachedFirebaseProjectId;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      cachedFirebaseProjectId = '';
      return '';
    }
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    const projectId =
      typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    if (!projectId || projectId === 'remixed-project-id') {
      cachedFirebaseProjectId = '';
      return '';
    }
    cachedFirebaseProjectId = projectId;
    return projectId;
  } catch {
    cachedFirebaseProjectId = '';
    return '';
  }
}

function getOrCreateFirebaseAdminApp(): App {
  const projectId = readFirebaseProjectIdFromConfig();
  if (!projectId) {
    throw new Error(
      'Chưa cấu hình dự án Firebase hợp lệ trên máy chủ để xác thực tài khoản Google.'
    );
  }
  return getApps().length ? getApp() : initializeApp({ projectId });
}

export function isFirebaseGoogleAuthConfigured(): boolean {
  return Boolean(readFirebaseProjectIdFromConfig());
}

/**
 * Verifies a Firebase Auth ID token issued by Google Sign-In.
 * Uses verifyIdToken(token) without checkRevoked so it requires zero IAM roles
 * and works on both Starter Tier and user-owned Firebase projects.
 */
export async function verifyFirebaseGoogleIdToken(
  idToken: string
): Promise<VerifiedFirebaseGoogleToken> {
  const cleanToken = typeof idToken === 'string' ? idToken.trim() : '';
  if (!cleanToken || cleanToken.length < 40 || cleanToken.length > 12000) {
    throw new Error('Mã xác thực Google Firebase không hợp lệ.');
  }

  if (testVerifierOverride) {
    return testVerifierOverride(cleanToken);
  }

  const app = getOrCreateFirebaseAdminApp();
  const decoded = await getAuth(app).verifyIdToken(cleanToken);
  const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  if (!email) {
    throw new Error('Tài khoản Google không cung cấp địa chỉ email hợp lệ.');
  }
  const providerId =
    typeof decoded.firebase?.sign_in_provider === 'string'
      ? decoded.firebase.sign_in_provider
      : 'google.com';

  return {
    uid: decoded.uid,
    email,
    emailVerified: decoded.email_verified !== false,
    displayName:
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim()
        : email.split('@')[0] || 'Cán bộ',
    photoURL: typeof decoded.picture === 'string' ? decoded.picture : '',
    providerId,
  };
}
