// Turns Playwright's Markdown source into clean sections for TypeScript users.
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { Document } from '@langchain/core/documents';

export type DocMeta = { page: string; title: string; url: string };
export type DocChunk = Document<DocMeta>;

const OTHER_LANGUAGE = /^(java|csharp|c#|python|py|xml|kotlin|groovy)\b/i;
const slug = (s: string) => s.toLowerCase().replace(/`/g, '').replace(/[^\w\s-]/g, '').replace(/\s/g, '-');
const kebab = (s: string) => s.replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase();
const lowerFirst = (s: string) => s[0].toLowerCase() + s.slice(1);
const instance = (cls: string) => (/Assertions$/.test(cls) ? `expect(${cls === 'APIResponseAssertions' ? 'response' : cls === 'GenericAssertions' ? 'value' : lowerFirst(cls.replace(/Assertions$/, ''))})` : /^API[A-Z]/.test(cls) ? cls.replace('API', 'api') : lowerFirst(cls));

// [`method: Page.goto`] -> `page.goto()`, [`option: Page.goto.timeout`] -> `timeout`
function plainReferences(text: string): string {
  return text
    .replace(/\[`(?:async )?method: (\w+)\.([^`]+)`\]/g, (_, c, m) => `\`${instance(c)}.${m}()\``)
    .replace(/\[`(?:option|param): [^`]*?([\w-]+)`\]/g, '`$1`')
    .replace(/\[`(?:property|event): (\w+)\.([^`]+)`\]/g, (_, c, m) => `\`${instance(c)}.${m}\``)
    .replace(/\[([^\]]+)\]\((?!https?:)[^)]*\)/g, '$1');
}

type Section = { level: number; heading: string; lines: string[]; langs: string | null };

function toSections(markdown: string): Section[] {
  const sections: Section[] = [{ level: 1, heading: '', lines: [], langs: null }];
  let fence: string | null = null; // the closing marks we are waiting for
  let skipping = false;
  for (const line of markdown.split('\n')) {
    const mark = line.match(/^\s*(`{3,})(.*)$/);
    if (fence) {
      if (!skipping) sections.at(-1)!.lines.push(line);
      if (mark && mark[1].length >= fence.length && !mark[2].trim()) { fence = null; skipping = false; }
      continue;
    }
    if (mark) {
      fence = mark[1];
      skipping = OTHER_LANGUAGE.test(mark[2].trim());
      if (!skipping) sections.at(-1)!.lines.push(line.replace(/(`{3,}\w*).*/, '$1'));
      continue;
    }
    const heading = line.match(/^(#{1,4}) (.+)$/);
    if (heading) { sections.push({ level: heading[1].length, heading: heading[2].trim(), lines: [], langs: null }); continue; }
    const langs = line.match(/^\* langs: ?(.*)$/);
    if (langs) { sections.at(-1)!.langs = langs[1]; continue; }
    if (/^\s*[*-] (since|alias|deprecated|discouraged)/.test(line) || /^:::/.test(line)) continue;
    sections.at(-1)!.lines.push(line);
  }
  // A section for another language hides everything nested under it.
  let hidden = Infinity;
  return sections.filter((s) => {
    if (s.level <= hidden) hidden = Infinity;
    if (hidden === Infinity && s.langs && !/\bjs\b/.test(s.langs)) hidden = s.level;
    return hidden === Infinity;
  });
}

const clean = (lines: string[]) => plainReferences(lines.join('\n')).replace(/\n{3,}/g, '\n\n').trim();

function parseGuide(source: string): { page: string; parts: { title: string; url: string; text: string }[] } {
  const front = source.match(/^---\n([\s\S]*?)\n---\n/);
  const id = front?.[1].match(/^id: *(.+)$/m)?.[1].trim() ?? '';
  const page = front?.[1].match(/^title: *"?(.+?)"?$/m)?.[1] ?? id;
  const url = `https://playwright.dev/docs/${id}`;
  let parent = '';
  const parts = toSections(source.slice(front?.[0].length ?? 0)).map((s) => {
    const heading = plainReferences(s.heading).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`/g, '');
    if (s.level <= 2) parent = heading;
    const title = s.level > 2 && parent && parent !== page ? `${parent}: ${heading}` : heading || 'Introduction';
    return { title, url: heading && heading !== 'Introduction' ? `${url}#${slug(heading)}` : url, text: clean(s.lines) };
  });
  return { page, parts };
}

function parseApi(source: string) {
  const sections = toSections(source);
  const cls = sections.find((s) => s.heading.startsWith('class: '))!.heading.slice(7);
  const url = `https://playwright.dev/docs/api/class-${cls.toLowerCase()}`;
  const parts: { title: string; url: string; text: string }[] = [];
  for (const s of sections) {
    const member = s.heading.match(/^(?:async )?(method|property|event|optionalMethod): \w+\.(.+)$/);
    if (s.heading.startsWith('class: ')) parts.push({ title: cls, url, text: clean(s.lines) });
    else if (member) {
      const name = member[2].replace(/ = %%.*$/, ''); // the value comes from a shared template
      const call = /^\(call\)/.test(name) ? `${instance(cls)}()` : `${instance(cls)}.${name}${member[1] === 'method' ? '()' : ''}`;
      parts.push({ title: call, url: `${url}#${slug(`${kebab(cls)}-${member[1] === 'event' ? 'event-' : ''}${kebab(name).replace(/[.#]/g, '-')}`)}`, text: clean(s.lines.filter((l) => !/^- returns:/.test(l))) });
    } else {
      // Name the options of a method, without their long shared descriptions.
      const option = s.heading.match(/^option: \w+\.(?:.+\.)?(\w+)$/);
      const last = parts.at(-1);
      if (option && last) last.text += last.text.includes('\nOptions: ') ? `, ${option[1]}` : `\n\nOptions: ${option[1]}`;
    }
  }
  return { page: `${cls} API`, parts };
}

export const splitter = RecursiveCharacterTextSplitter.fromLanguage('markdown', { chunkSize: 2200, chunkOverlap: 150 });

export async function toChunks(source: string, version = ''): Promise<DocChunk[]> {
  const text = source.replace(/\r\n/g, '\n').replaceAll('%%VERSION%%', version);
  const { page, parts } = /^# class: /m.test(text) ? parseApi(text) : parseGuide(text);
  const chunks: DocChunk[] = [];
  for (const { title, url, text: body } of parts) {
    if (body.length < 60) continue; // headings with no real content
    for (const piece of await splitter.splitText(body)) {
      chunks.push(new Document({ pageContent: `${page} - ${title}\n\n${piece}`, metadata: { page, title, url } }));
    }
  }
  return chunks;
}
