# Playwright Docs Helper

Ask about Playwright and get answers based on the official docs, with links to the sections used. A personal project built with Claude Code. It is not an official Playwright product.

- **Learn**: a short explanation, an example and a common mistake
- **Interview**: asks a question, then checks your answer against the docs
- **Script**: drafts a TypeScript test, with comments where you must confirm a URL or label

## How it works

1. `npm run docs` downloads the Playwright docs (v1.66.1), keeps the TypeScript parts and splits them into about 1,470 parts.
2. `npm run ingest` turns each part into a vector and saves it in PostgreSQL with pgvector.
3. For each question, the app searches by meaning (vectors) and by exact words, then joins both lists.
4. The best parts go to the AI model, which answers from them and cites them.

Built with TypeScript, LangChain.js, PostgreSQL with pgvector, Fastify and Cloudflare Workers AI.

## Run it

Needs Node.js 22.18 or newer and a free Cloudflare account.

1. `npm install`
2. Copy `.env.example` to `.env` and add your Cloudflare values.
3. `npm run docs`
4. `npm run ingest`
5. `npm start`, then open http://localhost:8780

Without `DATABASE_URL`, the app uses a small local PostgreSQL (PGlite) in `data/db`, so nothing else needs installing. Stop the app before you run `ingest` or `eval`, because only one program can use the local database at a time.

## Put it online

`render.yaml` has the settings for a free Render web service. Run `npm run ingest` with your `DATABASE_URL` first, so the docs are already in PostgreSQL. Then type the three secret values in the Render dashboard.

## Checks

- `npm test`: automated tests, with no AI calls
- `npm run typecheck`
- `npm run eval`: checks search with 18 real questions. Last result: the expected page was in the first 6 results for 17 of 18, and in the first 3 for 15 of 18.

## Limits

Answers are written by AI and can be wrong, so check the linked docs. Visitor limits are kept in memory and reset when the app restarts.

## Docs licence

The docs come from [microsoft/playwright](https://github.com/microsoft/playwright), Copyright (c) Microsoft Corporation, Apache License 2.0. They are downloaded by the script, shortened and reformatted for search, and are not stored in this repository.
