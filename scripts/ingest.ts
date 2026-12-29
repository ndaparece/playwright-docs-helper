// Turns the docs into vectors and saves them in the database. Safe to run again.
import { readFile } from 'node:fs/promises';
import { Document } from '@langchain/core/documents';
import { CloudflareEmbeddings } from '../src/ai.ts';
import { config } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { countDocs, saveDocs } from '../src/store.ts';

const { version, chunks } = JSON.parse(await readFile(new URL('../data/docs.json', import.meta.url), 'utf8'));
const pool = await openDatabase({ url: config.databaseUrl, localPath: config.localDb });
try {
  await saveDocs(pool, new CloudflareEmbeddings(config), chunks.map(({ content, page, title, url }: Record<string, string>) =>
    new Document({ pageContent: content, metadata: { page, title, url } })));
  console.log(`Saved ${await countDocs(pool)} parts of the Playwright ${version} docs in ${config.databaseUrl ? 'PostgreSQL' : 'the local database'}.`);
} finally { await pool.end(); }
