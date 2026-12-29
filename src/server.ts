import { CloudflareEmbeddings, createChat } from './ai.ts';
import { createApp } from './app.ts';
import { createAssistant } from './assistant.ts';
import { config } from './config.ts';
import { openDatabase } from './db.ts';
import { countDocs, createSearch } from './store.ts';

if (!config.accountId || !config.token) {
  console.error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN first (see .env.example).');
  process.exit(1);
}
if (process.env.RENDER && !config.databaseUrl) {
  console.error('Set DATABASE_URL first. The local database is only for work on your own PC.');
  process.exit(1);
}
const pool = await openDatabase({ url: config.databaseUrl, localPath: config.localDb });
const docCount = await countDocs(pool);
if (!docCount) {
  console.error('The database has no docs yet. Run: npm run docs, then npm run ingest');
  process.exit(1);
}
const app = await createApp({
  search: await createSearch(pool, new CloudflareEmbeddings(config)),
  assistant: createAssistant(createChat(config)),
  docCount, logger: true,
  requestsPerVisitor: config.requestsPerVisitor, requestsPerDay: config.requestsPerDay, proxyHops: config.proxyHops,
});
app.addHook('onClose', () => pool.end());
await app.listen({ port: config.port, host: config.host });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => app.close().then(() => process.exit(0)));
