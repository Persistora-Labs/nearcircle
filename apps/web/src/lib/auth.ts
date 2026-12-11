/**
 * Session handling.
 *
 * - Local development (VITE_AUTH_MODE=dev, the default): the API issues a short-lived dev token.
 * - Deployed (VITE_AUTH_MODE=cognito): Authorization Code + PKCE against Cognito managed login
 *   (Google, Apple, email). Tokens are kept in sessionStorage, which a strict CSP protects; see
 *   docs/security/threat-model.md for the planned move to an httpOnly-cookie token handler.
 *   NOTE: the Cognito flow is implemented but has not yet been exercised against a real user pool.
 */

const KEY = 'nc.session';
const listeners = new Set<() => void>();

export const AUTH_MODE = (import.meta.env.VITE_AUTH_MODE as 'dev' | 'cognito' | undefined) ?? 'dev';

interface Stored {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

function storage(): Storage {
  return AUTH_MODE === 'dev' ? localStorage : sessionStorage;
}

function read(): Stored | null {
  try {
    const raw = storage().getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  const s = read();
  if (!s) return null;
  if (s.expiresAt < Date.now()) {
    if (s.refreshToken) void refresh(s.refreshToken);
    return null;
  }
  return s.accessToken;
}

export function setSession(s: Stored) {
  storage().setItem(KEY, JSON.stringify(s));
  listeners.forEach((l) => l());
}

export function signOutLocal() {
  storage().removeItem(KEY);
  listeners.forEach((l) => l());
}

export function onAuthChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---- Cognito (managed login with PKCE) ----------------------------------------------------

const cognito = {
  domain: import.meta.env.VITE_COGNITO_DOMAIN as string | undefined,
  clientId: import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined,
};

/** Social providers configured on the user pool, e.g. "Google,SignInWithApple". Email always works. */
export const COGNITO_PROVIDERS = new Set(
  ((import.meta.env.VITE_COGNITO_PROVIDERS as string | undefined) ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export async function startCognitoSignIn(provider?: 'Google' | 'SignInWithApple') {
  if (!cognito.domain || !cognito.clientId) throw new Error('Cognito is not configured');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('nc.pkce', JSON.stringify({ verifier, state }));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cognito.clientId,
    redirect_uri: `${location.origin}/auth/callback`,
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    ...(provider ? { identity_provider: provider } : {}),
  });
  location.assign(`https://${cognito.domain}/oauth2/authorize?${params}`);
}

export async function completeCognitoSignIn(search: string): Promise<void> {
  const params = new URLSearchParams(search);
  const saved = JSON.parse(sessionStorage.getItem('nc.pkce') ?? 'null') as { verifier: string; state: string } | null;
  sessionStorage.removeItem('nc.pkce');
  if (!saved || params.get('state') !== saved.state || !params.get('code')) throw new Error('Sign-in could not be verified');
  const res = await fetch(`https://${cognito.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cognito.clientId!,
      code: params.get('code')!,
      redirect_uri: `${location.origin}/auth/callback`,
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) throw new Error('Sign-in failed');
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  setSession({ accessToken: t.access_token, ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}), expiresAt: Date.now() + (t.expires_in - 60) * 1000 });
}

let refreshing: Promise<void> | null = null;
async function refresh(refreshToken: string) {
  if (AUTH_MODE !== 'cognito' || refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const res = await fetch(`https://${cognito.domain}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', client_id: cognito.clientId!, refresh_token: refreshToken }),
      });
      if (!res.ok) throw new Error('refresh failed');
      const t = (await res.json()) as { access_token: string; expires_in: number };
      setSession({ accessToken: t.access_token, refreshToken, expiresAt: Date.now() + (t.expires_in - 60) * 1000 });
    } catch {
      signOutLocal();
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export function cognitoSignOutUrl(): string | null {
  if (!cognito.domain || !cognito.clientId) return null;
  return `https://${cognito.domain}/logout?${new URLSearchParams({ client_id: cognito.clientId, logout_uri: `${location.origin}/` })}`;
}
