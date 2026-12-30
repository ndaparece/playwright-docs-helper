// Reads your own notes from the my-docs folder: .md, .txt, .pdf and images.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Document } from '@langchain/core/documents';
import { splitter, type DocChunk } from './docs.ts';

const NOTE = /\.(md|txt)$/i;
const PDF = /\.pdf$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;

export type Convert = (name: string, data: Buffer) => Promise<string>;
type Saved = Record<string, { hash: string; text: string }>;
type Options = {
  convert: Convert; // turns a PDF or an image into text
  savedFile: string; // keeps that text, so a file that did not change is not sent to the AI again
};

// Cuts Markdown at its headings, but not at a "# comment" inside a code block.
function sections(text: string): { title: string; body: string }[] {
  const parts = [{ title: '', lines: [] as string[] }];
  let fence = '';
  for (const line of text.split('\n')) {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (mark && !fence) fence = mark[1];
    else if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
    const heading = !fence && line.match(/^#{1,4} (.+)$/);
    if (heading) parts.push({ title: heading[1].trim(), lines: [] });
    else parts.at(-1)!.lines.push(line);
  }
  return parts.map(({ title, lines }) => ({ title, body: lines.join('\n').trim() }));
}

// A scanned page is a picture, so it has no text. The converter gives it back empty, without an error.
function emptyPages(text: string): { all: boolean; pages: string[] } {
  const [before, ...rest] = text.split(/^### Page (\d+)$/m);
  const pages = rest.filter((_, i) => i % 2 === 0 && !rest[i + 1].trim());
  const other = before.replace(/^#{1,2} .*$/gm, '').trim();
  return { all: !other && pages.length === rest.length / 2, pages };
}

export async function loadMyDocs(folder: string, { convert, savedFile }: Options) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return []; // no folder: only the Playwright docs are used
    throw err;
  });
  const names = entries.filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => join(e.parentPath, e.name).slice(join(folder, '/').length).replaceAll('\\', '/')).sort();
  const files = names.filter((n) => NOTE.test(n) || PDF.test(n) || IMAGE.test(n));
  const saved: Saved = await readFile(savedFile, 'utf8').then(JSON.parse).catch(() => ({}));
  const kept: Saved = {}; // only files that still exist, so the text of a deleted file goes away too
  const texts = new Map<string, string>();
  const problems: string[] = [], warnings: string[] = [];

  async function read(file: string): Promise<string> {
    const data = await readFile(join(folder, file));
    if (NOTE.test(file)) {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/\r\n/g, '\n'); }
      catch { throw new Error('save it as UTF-8 text and try again.'); }
    }
    const hash = createHash('sha256').update(data).digest('hex');
    const text = saved[file]?.hash === hash ? saved[file].text : (await convert(basename(file), data)).replace(/\r\n/g, '\n');
    if (!text.trim()) throw new Error('no text was found.');
    if (PDF.test(file)) {
      const empty = emptyPages(text);
      if (empty.all) throw new Error('this PDF has no text, so it is probably a scan. Save its pages as images and add those instead.');
      if (empty.pages.length) warnings.push(`${file}: no text on page ${empty.pages.join(', ')}.`);
    }
    kept[file] = { hash, text };
    return text;
  }
  const queue = [...files];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try { texts.set(file, await read(file)); }
      catch (err) { problems.push(`- my-docs/${file}: ${(err as Error).message}`); }
    }
  }));
  await mkdir(dirname(savedFile), { recursive: true });
  await writeFile(savedFile, JSON.stringify(kept, null, 2));
  // Stop here: saving without these files would remove them from the database.
  if (problems.length) throw new Error(`Nothing was saved. Fix or remove these files, then try again:\n${problems.sort().join('\n')}`);

  const chunks: DocChunk[] = [];
  for (const file of files) {
    const text = texts.get(file)!;
    const page = `My notes: ${file.replace(NOTE, '')}`;
    // An image is one short text, so it stays together.
    for (const { title, body } of /\.(md|pdf)$/i.test(file) ? sections(text) : [{ title: '', body: text.trim() }]) {
      if (!body) continue;
      for (const piece of await splitter.splitText(body)) {
        // No url: these files are only on your PC, so the page shows their name without a link.
        chunks.push(new Document({ pageContent: `${page}${title && ` - ${title}`}\n\n${piece}`, metadata: { page, title: title || page, url: '' } }));
      }
    }
  }
  return { chunks, files, warnings, skipped: names.filter((n) => !files.includes(n)) };
}
