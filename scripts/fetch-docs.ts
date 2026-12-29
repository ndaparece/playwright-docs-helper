// Downloads the Playwright docs (Apache 2.0) for one release and saves clean chunks in data/docs.json.
import { mkdir, writeFile } from 'node:fs/promises';
import { toChunks } from '../src/docs.ts';

const TAG = process.argv[2] ?? 'v1.66.1';
const SKIP = /release-notes|protractor|puppeteer|selenium|webview2|canary|junit|threading|-(java|csharp|python)(-|\.md)/;
const API = ['page', 'locator', 'locatorassertions', 'pageassertions', 'genericassertions', 'apiresponseassertions', 'snapshotassertions',
  'browsercontext', 'browser', 'browsertype', 'request', 'response', 'route', 'apirequest', 'apirequestcontext', 'apiresponse',
  'framelocator', 'dialog', 'download', 'filechooser', 'keyboard', 'mouse', 'clock', 'tracing', 'consolemessage', 'websocketroute'];
const TEST_API = ['test', 'fixtures', 'testinfo', 'testconfig', 'testoptions', 'testproject', 'workerinfo'];

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}
const list = await (await get(`https://api.github.com/repos/microsoft/playwright/contents/docs/src?ref=${TAG}`)).json() as { name: string }[];
const files = [
  ...list.map((f) => f.name).filter((n) => n.endsWith('.md') && !SKIP.test(n.replace(/-js(-python)?\.md$/, '.md'))),
  ...API.map((n) => `api/class-${n}.md`),
  ...TEST_API.map((n) => `test-api/class-${n}.md`),
];
const chunks: { file: string; content: string; page: string; title: string; url: string }[] = [];
const queue = [...files];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let file = queue.shift(); file; file = queue.shift()) {
    const source = await (await get(`https://raw.githubusercontent.com/microsoft/playwright/${TAG}/docs/src/${file}`)).text();
    for (const c of await toChunks(source, TAG.slice(1))) chunks.push({ file, content: c.pageContent, ...c.metadata });
  }
}));
chunks.sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file));
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/docs.json', import.meta.url), JSON.stringify({ version: TAG, chunks }));
console.log(`Playwright ${TAG}: ${files.length} files, ${chunks.length} chunks, ${Math.round(chunks.reduce((n, c) => n + c.content.length, 0) / 1024)} KB`);
