# Playwright Docs Helper

Ask about Playwright and get answers based on the official docs, with links to the sections used. A personal project built with Claude Code. It is not an official Playwright product.

- **Learn**: a short explanation, an example and a common mistake
- **Interview**: asks a question, then checks your answer against the docs
- **Script**: drafts a TypeScript test, with comments where you must confirm a URL or label

The live app is a private demo: it opens only with an access code from the owner. This page shows what it does.

| Learn | Interview |
|---|---|
| ![An explanation of toBeVisible and isVisible with a code example](screenshots/learn.jpg) | ![A practice answer checked against the docs, with links](screenshots/interview.jpg) |

## How it works

1. `npm run docs` downloads the Playwright docs (v1.66.1), keeps the TypeScript parts and splits them into about 1,470 parts.
2. `npm run ingest` turns each part into a vector and saves it in PostgreSQL with pgvector.
3. For each question, the app searches by meaning (vectors) and by exact words, then joins both lists.
4. The best parts go to the AI model, which answers from them and cites them.

## Access and limits

- Nothing works without a login. The owner has a private code, and can make a code for one person or turn it off on the Admin page.
- The database keeps only a hash of each code, never the code itself. A session is a signed, HTTP-only cookie.
- Each person has a daily limit, and there is a total limit for everybody. Part of it is kept for the owner.
- A request is checked and counted in one database step, so requests at the same moment cannot pass a limit.
- Login stops after 10 tries in 15 minutes from one address.

Built with TypeScript, LangChain.js, PostgreSQL with pgvector, Fastify and Cloudflare Workers AI.

## Run it

Needs Node.js 22.18 or newer and a free Cloudflare account.

1. `npm install`
2. Copy `.env.example` to `.env` and add your Cloudflare values.
3. `npm run admin-code` makes your private owner code and saves it in `.env`.
4. `npm run docs`
5. `npm run ingest`
6. `npm start`, then open http://localhost:8780 and log in with your owner code

Without `DATABASE_URL`, the app uses a small local PostgreSQL (PGlite) in `data/db`, so nothing else needs installing. Stop the app before you run `ingest`, `eval` or `eval:answers`, because only one program can use the local database at a time.

## Add your own notes

1. Put `.md`, `.txt`, `.pdf` or image files (`.png`, `.jpg`, `.webp`, `.gif`, `.bmp`, `.svg`) in `my-docs`. Folders inside it work too.
2. Run `npm run ingest`. It loads them together with the Playwright docs and replaces what was saved before.

PDFs and images are turned into text by Cloudflare. An AI model writes the text for an image, so it can make mistakes: check it in `data/my-docs-text.json`. That file also saves AI use, because a file that did not change is not read again. Scanned PDFs have no text, so save their pages as images instead. Pictures inside a PDF are not read.

If a file cannot be read, ingest stops and the database keeps its old content.

To remove a note, delete the file and run `npm run ingest` again. Git ignores these files, but their text is sent to Cloudflare and saved in your database, and answers can show it to anyone with an access code. Do not add passwords or private company files.

## Put it online

`render.yaml` has the settings for a free Render web service. Run `npm run ingest` with your `DATABASE_URL` first, so the docs are already in PostgreSQL. Then type the four secret values in the Render dashboard.

## Checks

- `npm test`: automated tests, with no AI calls
- `npm run typecheck`
- `npm run eval`: checks search with 18 real questions. Last result: the expected page was in the first 6 results for 17 of 18, and in the first 3 for 15 of 18.
- `npm run eval:answers`: checks 6 AI answers with [promptfoo](https://www.promptfoo.dev). For each answer: was the right page found, is the right keyword there, and does an AI judge find the main point correct. The first run downloads promptfoo and can take a minute. It uses about 12 AI calls and needs Node.js 22.22.2, 24.15 or newer. Last result: 6 of 6. The judge is the same model that writes the answers, so it can be too kind.
- `npm run eval:view`: opens a local page with those results

## Limits

Answers are written by AI and can be wrong, so check the linked docs. The login try limit is kept in memory and resets when the app restarts. The daily counts are saved in the database.

## Docs licence

The docs come from [microsoft/playwright](https://github.com/microsoft/playwright), Copyright (c) Microsoft Corporation, Apache License 2.0. They are downloaded by the script, shortened and reformatted for search, and are not stored in this repository.
