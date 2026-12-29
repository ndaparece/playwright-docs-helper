// Saves and searches the docs with LangChain's pgvector store.
import { PGVectorStore } from '@langchain/pgvector';
import type { EmbeddingsInterface } from '@langchain/core/embeddings';
import type { Pool } from 'pg';
import type { DocChunk, DocMeta } from './docs.ts';

const TABLE = 'playwright_docs';
export const DIMENSIONS = 1024; // must match the embedding model

const RANK_SMOOTHING = 60;

export type Source = DocMeta & { content: string };
export type Search = (query: string, limit?: number) => Promise<Source[]>;

async function open(pool: Pool, embeddings: EmbeddingsInterface, dimensions: number) {
  const store = await PGVectorStore.initialize(embeddings, { pool, tableName: TABLE, distanceStrategy: 'cosine', dimensions });
  // LangChain keeps one connection that it never uses again. Give it back: a kept connection stops the
  // program from closing, and crashes it when the database goes to sleep.
  store.client?.release();
  store.client = undefined;
  return store;
}

export async function saveDocs(pool: Pool, embeddings: EmbeddingsInterface, chunks: DocChunk[], dimensions = DIMENSIONS) {
  const vectors = await embeddings.embedDocuments(chunks.map((c) => c.pageContent)); // first, so a failure keeps the old data
  await pool.query(`DROP TABLE IF EXISTS ${TABLE}`);
  const store = await open(pool, embeddings, dimensions);
  await addWordIndex(pool);
  await store.addVectors(vectors, chunks);
}

// Prepares the words of every part once, so exact-word search stays fast. Symbols become spaces,
// because PostgreSQL would read "page.goto" as a website address and miss "goto".
export async function addWordIndex(pool: Pool) {
  await pool.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS words tsvector GENERATED ALWAYS AS (to_tsvector('english', regexp_replace(text, '[^a-zA-Z0-9]+', ' ', 'g'))) STORED`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ${TABLE}_words ON ${TABLE} USING gin (words)`);
}

export async function countDocs(pool: Pool): Promise<number> {
  try {
    return Number((await pool.query(`SELECT count(*) AS n FROM ${TABLE}`)).rows[0].n);
  } catch (err) {
    if ((err as { code?: string }).code === '42P01') return 0; // table not created yet
    throw err;
  }
}

export async function createSearch(pool: Pool, embeddings: EmbeddingsInterface, { dimensions = DIMENSIONS, wordWeight = 0.25 } = {}): Promise<Search> {
  const store = await open(pool, embeddings, dimensions);
  // Two searches: by meaning (vectors) and by exact words, such as "toBeVisible". A part that
  // ranks well in both lists comes first (reciprocal rank fusion).
  return async (query, limit = 6) => {
    const words = [...new Set(query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])].join(' | ');
    const [byMeaning, byWords] = await Promise.all([
      store.similaritySearch(query, 20),
      words ? pool.query(`SELECT text, metadata FROM ${TABLE}, to_tsquery('english', $1) q WHERE words @@ q
        ORDER BY ts_rank(words, q, 1) DESC LIMIT 20`, [words]) : { rows: [] },
    ]);
    const scored = new Map<string, { source: Source; score: number }>();
    const add = (source: Source, rank: number, weight: number) => {
      const entry = scored.get(source.content) ?? { source, score: 0 };
      entry.score += weight / (RANK_SMOOTHING + rank);
      scored.set(source.content, entry);
    };
    byMeaning.forEach((d, i) => add({ ...(d.metadata as DocMeta), content: d.pageContent }, i, 1));
    byWords.rows.forEach((r, i) => add({ ...(r.metadata as DocMeta), content: r.text }, i, wordWeight));
    return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.source);
  };
}
