// Printed pages are built as HTML. Everything typed into the program (names, descriptions, notes, bank names ...)
// must reach that page as plain text, never as HTML: otherwise a description such as <img src=x onerror=...> runs
// as program code in the browser of whoever prints it, with their sign-in.
//
//   html`<td>${item.name}</td>`     every ${value} is escaped
//   html`<tbody>${rows}</tbody>`    a value that is itself html`...` (or a list of them) goes in as it is
//   printPage(html`<html><head>...`) opens the print window; only pages built with html`...` are accepted
//
// printPage also forbids the page to run any script or load anything, in case something ever slips through.

class Html {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function render(value) {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(render).join('');
  if (value === null || value === undefined || value === false) return '';
  return escapeHtml(value);
}

export function html(strings, ...values) {
  return new Html(strings.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ''), ''));
}

const POLICY = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">';

// the page with the no-script rule as the first thing in its <head>
export function withPolicy(page) {
  if (!(page instanceof Html)) throw new Error('a printed page must be built with html`...`');
  if (!/<head>/i.test(page.text)) throw new Error('a printed page needs a <head>');
  return page.text.replace(/<head>/i, (head) => head + POLICY);
}

export function printPage(page) {
  const text = withPolicy(page);
  const win = window.open('', '_blank');
  win.document.write(text);
  win.document.close();
  win.print();
}
