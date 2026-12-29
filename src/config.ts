import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
if (existsSync(path('../.env'))) process.loadEnvFile(path('../.env')); // real environment variables win
// Optional: reuse the Cloudflare values of another project on this PC instead of copying them.
const shared = process.env.SHARED_ENV_FILE && path(`../${process.env.SHARED_ENV_FILE}`);
if (shared && existsSync(shared)) process.loadEnvFile(shared);

function num(name: string, fallback: number): number {
  const n = Number(process.env[name] || fallback);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a positive number`);
  return n;
}

export const config = {
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '',
  token: process.env.CLOUDFLARE_API_TOKEN?.trim() ?? '',
  chatModel: process.env.CHAT_MODEL || '@cf/openai/gpt-oss-120b',
  embedModel: process.env.EMBED_MODEL || '@cf/baai/bge-m3',
  databaseUrl: process.env.DATABASE_URL?.trim() ?? '', // empty: use a small local database in data/db
  localDb: path('../data/db'),
  port: num('PLAYWRIGHT_HELPER_PORT', num('PORT', 8780)),
  host: process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1'),
  adminCode: process.env.ADMIN_CODE?.trim() ?? '',
  ownerPerDay: num('OWNER_REQUESTS_PER_DAY', 50),
  allPerDay: num('REQUESTS_PER_DAY', 80),
  keptForOwner: num('REQUESTS_KEPT_FOR_OWNER', 30),
  proxyHops: num('PROXY_HOPS', 0),
};
export type Config = typeof config;
