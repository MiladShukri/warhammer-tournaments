import { randomBytes } from 'node:crypto';

export interface Config {
  siteName: string;
  port: number;
  databasePath: string;
  adminPassword: string;
  sessionSecret: string;
  production: boolean;
  trustProxy: boolean;
}

/**
 * Reads configuration from the environment. In production the two secrets
 * must be set; in development missing ones are generated for this process
 * and the password is printed so you can log in.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  let adminPassword = env.ADMIN_PASSWORD ?? '';
  let sessionSecret = env.SESSION_SECRET ?? '';

  if (production) {
    const missing = [
      !adminPassword && 'ADMIN_PASSWORD',
      !sessionSecret && 'SESSION_SECRET',
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }
  } else {
    if (!adminPassword) {
      adminPassword = randomBytes(9).toString('base64url');
      console.log(`ADMIN_PASSWORD is not set. Organiser password for this run: ${adminPassword}`);
    }
    if (!sessionSecret) sessionSecret = randomBytes(32).toString('hex');
  }

  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }

  return {
    siteName: env.SITE_NAME?.trim() || 'Warhammer Tournaments',
    port,
    databasePath: env.DATABASE_PATH?.trim() || './data/tournaments.db',
    adminPassword,
    sessionSecret,
    production,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
  };
}
