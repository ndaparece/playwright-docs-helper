// Shows the AI's Markdown as page elements. Everything is added as text, so an answer can never run as code.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function inline(text, sources) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|(?<![\w*])\*[^*\s](?:[^*]*[^*\s])?\*(?![\w*])|\[\d+\])/).filter(Boolean).map((part) => {
    if (/^`.+`$/.test(part)) return el('code', { textContent: part.slice(1, -1) });
    if (/^\*\*.+\*\*$/.test(part)) return el('strong', {}, ...inline(part.slice(2, -2), sources));
    if (/^\*[^*]+\*$/.test(part)) return el('em', {}, ...inline(part.slice(1, -1), sources));
    const source = /^\[\d+\]$/.test(part) && sources[part.slice(1, -1) - 1];
    if (source && !source.url) return el('span', { title: `${source.page}: ${source.title}`, textContent: part }); // your own notes have no link
    if (source) return el('a', { href: source.url, target: '_blank', rel: 'noopener', title: `${source.page}: ${source.title}`, textContent: part });
    return part;
  });
}

function codeBlock(code, onCopy) {
  const button = el('button', { type: 'button', textContent: 'Copy code', onclick: () => onCopy(button, code) });
  return el('div', { className: 'code' }, el('pre', { tabIndex: 0 }, el('code', { textContent: code })), button);
}

export function render(markdown, sources, onCopy) {
  const nodes = [];
  let list = null, paragraph = [];
  const endParagraph = () => { if (paragraph.length) nodes.push(el('p', {}, ...inline(paragraph.join(' '), sources))); paragraph = []; };
  const end = () => { endParagraph(); list = null; };
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```/);
    const item = line.match(/^\s*(?:([-*])|\d+[.)])\s+(.+)$/);
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (fence) {
      end();
      const code = [];
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i]);
      nodes.push(codeBlock(code.join('\n'), onCopy));
    } else if (heading) { end(); nodes.push(el('h3', {}, ...inline(heading[1], sources))); }
    else if (item) {
      endParagraph();
      const tag = item[1] ? 'UL' : 'OL';
      if (list?.tagName !== tag) nodes.push(list = el(tag));
      list.append(el('li', {}, ...inline(item[2], sources)));
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) end();
    else if (!line.trim()) endParagraph();
    else if (list && /^\s+/.test(line)) list.lastChild.append(' ', ...inline(line.trim(), sources));
    else { list = null; paragraph.push(line.trim()); }
  }
  end();
  return nodes;
}
