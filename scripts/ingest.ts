// Turns the Playwright docs and your own notes (my-docs) into vectors and saves them in the database. Safe to run again.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Document } from '@langchain/core/documents';
import { CloudflareEmbeddings, convertFile } from '../src/ai.ts';
import { config } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { loadMyDocs } from '../src/my-docs.ts';
import { countDocs, saveDocs } from '../src/store.ts';

const { version, chunks } = JSON.parse(await readFile(new URL('../data/docs.json', import.meta.url), 'utf8'));
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const mine = await loadMyDocs(path('../my-docs/'), {
  convert: (name, data) => { console.log(`Reading ${name}...`); return convertFile(config, name, new Uint8Array(data)); },
  savedFile: path('../data/my-docs-text.json'),
}).catch((err: Error) => { console.error(err.message); process.exit(1); });
console.log(`my-docs: ${mine.files.length} files, ${mine.chunks.length} parts.`);
for (const warning of mine.warnings) console.warn(warning);
if (mine.skipped.length) console.warn(`Skipped, this file type does not work: ${mine.skipped.join(', ')}`);
const pool = await openDatabase({ url: config.databaseUrl, localPath: config.localDb });
try {
  await saveDocs(pool, new CloudflareEmbeddings(config), [...chunks.map(({ content, page, title, url }: Record<string, string>) =>
    new Document({ pageContent: content, metadata: { page, title, url } })), ...mine.chunks]);
  console.log(`Saved ${await countDocs(pool)} parts (Playwright ${version} docs and your notes) in ${config.databaseUrl ? 'PostgreSQL' : 'the local database'}.`);
} finally { await pool.end(); }
