import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseSync } from 'vite';
import { html, escapeHtml, withPolicy, printPage } from './printPage';

const attack = '<img src=x onerror="steal()">';

describe('html', () => {
  it('shows typed text as text, never as HTML', () => {
    expect(String(html`<td>${attack}</td>`)).toBe('<td>&lt;img src=x onerror=&quot;steal()&quot;&gt;</td>');
    expect(String(html`<div title="${'a" onmouseover="b'}">x</div>`)).toBe('<div title="a&quot; onmouseover=&quot;b">x</div>');
    expect(escapeHtml("<script>'&'</script>")).toBe('&lt;script&gt;&#39;&amp;&#39;&lt;/script&gt;');
  });

  it('keeps Arabic text and numbers as they are', () => {
    expect(String(html`<td>${'شركة العميل (١)'} ${1250.5} ${0}</td>`)).toBe('<td>شركة العميل (١) 1250.5 0</td>');
  });

  it('puts in pieces built with html, alone or in lists, without escaping them again', () => {
    const rows = ['أ', '<b>'].map((n) => html`<tr><td>${n}</td></tr>`);
    expect(String(html`<tbody>${rows}</tbody>`)).toBe('<tbody><tr><td>أ</td></tr><tr><td>&lt;b&gt;</td></tr></tbody>');
    expect(String(html`<div>${html`<i>${attack}</i>`}</div>`)).not.toContain('<img');
  });

  it('leaves out empty values instead of printing "undefined"', () => {
    expect(String(html`<td>${undefined}${null}${false}${''}</td>`)).toBe('<td></td>');
  });
});

describe('printPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('forbids scripts in the page, before anything else in its head', () => {
    const page = withPolicy(html`<html dir="rtl"><head><title>${'x'}</title></head><body></body></html>`);
    expect(page).toMatch(/<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*"><title>/);
  });

  it('refuses a page that was not built with html, or has no head', () => {
    expect(() => withPolicy('<html><head></head></html>')).toThrow();
    expect(() => withPolicy(html`<html><body></body></html>`)).toThrow();
  });

  it('writes the page into a new window and prints it', () => {
    const win = { document: { write: vi.fn(), close: vi.fn() }, print: vi.fn() };
    vi.stubGlobal('window', { open: vi.fn(() => win) });
    printPage(html`<html><head></head><body>${attack}</body></html>`);
    expect(win.document.write.mock.calls[0][0]).toContain('&lt;img');
    expect(win.document.write.mock.calls[0][0]).not.toContain('<img');
    expect(win.print).toHaveBeenCalled();
  });
});

// so that a new print screen cannot bring the problem back
describe('every screen', () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = fs.readdirSync(src, { recursive: true }).map(String)
    .filter((f) => /\.(js|jsx)$/.test(f) && !/\.test\./.test(f) && !f.endsWith('printPage.js'));

  const walk = (node, visit, parent) => {
    if (!node || typeof node.type !== 'string') return;
    visit(node, parent);
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach((c) => walk(c, visit, node));
      else if (v && typeof v.type === 'string') walk(v, visit, node);
    }
  };

  it('builds HTML only with html`...`, and prints only through printPage', () => {
    const problems = [];
    for (const file of files) {
      const code = fs.readFileSync(path.join(src, file), 'utf8');
      if (/document\.write|innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/.test(code)) problems.push(`${file}: writes HTML itself`);
      const { program } = parseSync(file, code);
      walk(program, (n, parent) => {
        const tagged = parent?.type === 'TaggedTemplateExpression' && parent.tag.name === 'html';
        if (n.type === 'TemplateLiteral' && !tagged && n.quasis.some((q) => /<[a-zA-Z!/]/.test(q.value.raw))) {
          problems.push(`${file}: HTML in a plain template: ${code.slice(n.start, n.start + 60)}`);
        }
        // joining html`...` pieces turns them back into text, which is then printed as visible code
        if (n.type === 'CallExpression' && n.callee.property?.name === 'join') {
          let found = false;
          walk(n.callee.object, (x) => { if (x.type === 'TaggedTemplateExpression' && x.tag.name === 'html') found = true; });
          if (found) problems.push(`${file}: html pieces are joined: ${code.slice(n.start, n.start + 60)}`);
        }
      });
    }
    expect(files.length).toBeGreaterThan(30);
    expect(problems).toEqual([]);
  });
});
