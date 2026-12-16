import { randomBytes } from 'node:crypto';
import type { FestiveMode } from './views/festive.ts';

export interface Config {
  siteName: string;
  port: number;
  /** Postgres connection string (Supabase). Empty means use the local embedded database. */
  databaseUrl: string;
  /** PEM certificate of the database's certificate authority, to verify its identity. */
  databaseCaCert: string;
  /** Folder for the embedded database used when `databaseUrl` is empty. */
  localDataDir: string;
  adminPassword: string;
  sessionSecret: string;
  production: boolean;
  trustProxy: boolean;
  /**
   * Changes with every release. Added to the stylesheet and script addresses
   * so a browser never pairs a new page with files it cached from an old one.
   */
  assetVersion: string;
  /** Christmas decorations: `auto` puts them up from 1 December to 6 January. */
  festive: FestiveMode;
}

/**
 * Reads configuration from the environment. In production the secrets and a
 * database URL must be set; in development missing secrets are generated for
 * this process (the password is printed so you can log in) and the database
 * falls back to an embedded one stored on disk.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  let adminPassword = env.ADMIN_PASSWORD ?? '';
  let sessionSecret = env.SESSION_SECRET ?? '';
  // POSTGRES_URL is what the Supabase integration for Vercel sets.
  const databaseUrl = (env.DATABASE_URL || env.POSTGRES_URL || '').trim();

  if (production) {
    const missing = [
      !adminPassword && 'ADMIN_PASSWORD',
      !sessionSecret && 'SESSION_SECRET',
      !databaseUrl && 'DATABASE_URL',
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

  const festive = env.FESTIVE?.trim().toLowerCase();

  return {
    siteName: env.SITE_NAME?.trim() || 'Warhammer Tournaments',
    festive: festive === 'on' || festive === 'off' ? festive : 'auto',
    port,
    databaseUrl,
    // Env var editors often turn newlines into the two characters "\n".
    databaseCaCert: (env.DATABASE_CA_CERT ?? '').replace(/\\n/g, '\n').trim(),
    localDataDir: env.LOCAL_DATA_DIR?.trim() || './data/pgdata',
    adminPassword,
    sessionSecret,
    production,
    // Vercel always sets X-Forwarded-For itself, so it can be trusted there.
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true' || Boolean(env.VERCEL),
    // Vercel names each release; anywhere else, each start of the server counts as one.
    assetVersion:
      (env.VERCEL_GIT_COMMIT_SHA || env.VERCEL_DEPLOYMENT_ID || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12) ||
      Date.now().toString(36),
  };
}
