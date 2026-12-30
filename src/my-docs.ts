// Reads your own notes (.md and .txt) from the my-docs folder.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document } from '@langchain/core/documents';
import { splitter, type DocChunk } from './docs.ts';

const NOTE = /\.(md|txt)$/i;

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

export async function loadMyDocs(folder: string): Promise<{ chunks: DocChunk[]; files: string[]; skipped: string[] }> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return []; // no folder: only the Playwright docs are used
    throw err;
  });
  const names = entries.filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => join(e.parentPath, e.name).slice(join(folder, '/').length).replaceAll('\\', '/')).sort();
  const files = names.filter((n) => NOTE.test(n));
  const chunks: DocChunk[] = [];
  for (const file of files) {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(join(folder, file))).replace(/\r\n/g, '\n'); }
    catch (err) { throw new Error(`Cannot read my-docs/${file}. Save it as UTF-8 text and try again.`, { cause: err }); }
    const page = `My notes: ${file.replace(NOTE, '')}`;
    for (const { title, body } of /\.md$/i.test(file) ? sections(text) : [{ title: '', body: text.trim() }]) {
      if (!body) continue;
      for (const piece of await splitter.splitText(body)) {
        // No url: these files are only on your PC, so the page shows their name without a link.
        chunks.push(new Document({ pageContent: `${page}${title && ` - ${title}`}\n\n${piece}`, metadata: { page, title: title || page, url: '' } }));
      }
    }
  }
  return { chunks, files, skipped: names.filter((n) => !NOTE.test(n)) };
}
