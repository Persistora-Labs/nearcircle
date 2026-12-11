import { createHash } from 'node:crypto';
import { SignJWT, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Config } from '../config';
import type { Identity } from '../context';
import { unauthorized } from './errors';

const DEV_ISSUER = 'nearcircle-dev';
const DEV_AUDIENCE = 'nearcircle-api';

/** Local development only: a stable subject derived from the email address. */
export function devSubject(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
}

export async function issueDevToken(config: Config, email: string): Promise<string> {
  if (config.authMode !== 'dev' || !config.devJwtSecret) throw new Error('Dev tokens are disabled');
  return new SignJWT({ email: email.trim().toLowerCase() })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(devSubject(email))
    .setIssuer(DEV_ISSUER)
    .setAudience(DEV_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(config.devJwtSecret);
}

export function devVerifier(secret: Uint8Array) {
  return async (token: string): Promise<Identity> => {
    try {
      const { payload } = await jwtVerify(token, secret, {
        issuer: DEV_ISSUER,
        audience: DEV_AUDIENCE,
        algorithms: ['HS256'],
      });
      if (!payload.sub) throw new Error('missing sub');
      return {
        provider: 'dev',
        subject: payload.sub,
        ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
      };
    } catch {
      throw unauthorized('Your session has expired. Please sign in again.');
    }
  };
}

/**
 * Verifies Amazon Cognito access tokens (RS256, JWKS cached by jose).
 * Checks issuer, token_use=access and the app client id, as AWS recommends.
 */
export function cognitoVerifier(
  cfg: { region: string; userPoolId: string; clientId: string },
  jwks?: JWTVerifyGetKey,
) {
  const issuer = `https://cognito-idp.${cfg.region}.amazonaws.com/${cfg.userPoolId}`;
  const keys = jwks ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return async (token: string): Promise<Identity> => {
    try {
      const { payload } = await jwtVerify(token, keys, { issuer, algorithms: ['RS256'] });
      if (payload.token_use !== 'access') throw new Error('not an access token');
      if (payload.client_id !== cfg.clientId) throw new Error('wrong client');
      if (!payload.sub) throw new Error('missing sub');
      return { provider: 'cognito', subject: payload.sub };
    } catch {
      throw unauthorized('Your session has expired. Please sign in again.');
    }
  };
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header.trim());
  return m?.[1] ?? null;
}
