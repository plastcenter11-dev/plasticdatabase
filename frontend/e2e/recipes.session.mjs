// A session that runs out while a form is open must not lose what was typed (2026-12-19, utils/reauth.js +
// components/ReauthDialog.jsx): the screen asks for the password in place, and the refused save is sent again.
// With no form open the person still goes to the sign-in page. A signed-in session that is being used is renewed.
//
// These recipes sign in as their own admin account (known password) instead of the seeded id-1 admin, whose real
// password is not known on a copy of real data.

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { goto, clickText, field, cell, eventually } from './lib.mjs';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend');
const jwt = createRequire(path.join(backendDir, 'package.json'))('jsonwebtoken');

const PASSWORD = 'Reauth-pass-1';
const BAD_TOKEN = 'expired.invalid.token';
const dialogText = (page) => page.evaluate(() => document.querySelector('[data-reauth]')?.innerText.replace(/\s+/g, ' ') || null);

// a new admin with a known password; returns { user, token } the way the sign-in screen gets them
export async function makeAdmin(c) {
  const username = 'e2e_session_' + Date.now().toString().slice(-7);
  const created = await c.api('POST', '/users', { username, password: PASSWORD, role: 'admin' });
  const r = await fetch(`${c.apiUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
  const body = await r.json();
  if (!r.ok) throw new Error('could not sign in as the new admin: ' + (body.error || r.status));
  return { id: created.id, username, user: body.user, token: body.token };
}

// make the open page act as that account, without reloading (a reload would put the seeded admin's session back)
const actAs = (page, who) => page.evaluate((token, user) => { sessionStorage.setItem('token', token); sessionStorage.setItem('user', JSON.stringify(user)); }, who.token, who.user);

export const sessionRecipes = [
  {
    name: 'انتهاء الجلسة وسط فاتورة: كلمة المرور في مكانها والفاتورة تتحفظ',
    async run(c) {
      const who = await makeAdmin(c);
      try {
        const invoicesOf = async () => (await c.api('GET', '/sales-invoices')).rows || (await c.api('GET', '/sales-invoices'));
        // counted over every invoice: with other «E2E عميل…» customers around, the first match may not be c.customer
        const before = (await invoicesOf()).length;

        await goto(c.page, c.base, '/sales-invoices');
        await actAs(c.page, who);
        await clickText(c.page, 'فاتورة جديدة');
        await field(c.page, 'العميل', 'E2E عميل'); await field(c.page, 'المخزن', 'E2E مخزن 1');
        await cell(c.page, 0, 0, 0, 'E2E صنف أ'); await cell(c.page, 0, 0, 1, 100); await cell(c.page, 0, 0, 2, 10); await cell(c.page, 0, 0, 3, 15);

        // the session runs out, then «حفظ»
        await c.page.evaluate((t) => sessionStorage.setItem('token', t), BAD_TOKEN);
        c.w.reset();
        await clickText(c.page, 'حفظ', { within: '[data-enter-scope]' });
        await eventually(async () => !!(await dialogText(c.page)), 'the «انتهت الجلسة» window did not appear');
        if (!(await dialogText(c.page)).includes('انتهت الجلسة')) throw new Error('the window should say the session ended');
        const stay = await c.page.evaluate(() => ({ path: location.pathname, form: !!document.querySelector('[data-modal-card]') }));
        if (stay.path !== '/sales-invoices' || !stay.form) throw new Error('the person was thrown out of the invoice form: ' + JSON.stringify(stay));

        // a wrong password: the message shows, the window and the typed invoice stay
        const box = await c.page.$('[data-reauth] input[type="password"]');
        await box.type('not-the-password', { delay: 5 });
        await clickText(c.page, 'متابعة', { within: '[data-reauth]' });
        await eventually(async () => (await dialogText(c.page) || '').includes('غير صحيحة'), 'a wrong password should show «اسم المستخدم أو كلمة المرور غير صحيحة»');
        const typed = await c.page.evaluate(() => ({ customer: [...document.querySelectorAll('[data-modal-card] input')].map(i => i.value).filter(Boolean).join('|') }));
        if (!typed.customer.includes('E2E عميل')) throw new Error('the typed customer was lost after a wrong password');

        // the right password: signs in again, the refused save is sent again, the invoice is saved
        await box.focus();
        await c.page.keyboard.down('Control'); await c.page.keyboard.press('KeyA'); await c.page.keyboard.up('Control');
        await c.page.keyboard.press('Backspace');
        await box.type(PASSWORD, { delay: 5 });
        await clickText(c.page, 'متابعة', { within: '[data-reauth]' });
        await eventually(async () => !(await dialogText(c.page)), 'the window should close after the right password');
        await eventually(async () => (await invoicesOf()).length === before + 1, 'the invoice typed before the session ended should be saved after the password');
        const path = await c.page.evaluate(() => location.pathname);
        if (path !== '/sales-invoices') throw new Error('the person ended up on ' + path);
      } finally {
        await c.api('DELETE', `/users/${who.id}`).catch(() => {});
      }
    },
  },
  {
    name: 'انتهاء الجلسة بدون شاشة إدخال مفتوحة يرجّع لصفحة الدخول',
    async run(c) {
      const urls = [];
      c.page.on('framenavigated', (f) => { if (f === c.page.mainFrame()) urls.push(f.url()); });
      await goto(c.page, c.base, '/customers');
      await c.page.evaluate((t) => sessionStorage.setItem('token', t), BAD_TOKEN);
      // move to another screen inside the app (no reload): its data request is refused
      await c.page.evaluate(() => { history.pushState({}, '', '/items'); dispatchEvent(new PopStateEvent('popstate')); });
      await eventually(async () => urls.some(u => u.endsWith('/login')), 'with no form open an expired session should go to the sign-in page');
      if (await dialogText(c.page)) throw new Error('the in-place password window must not appear when nothing is being typed');
    },
  },
  {
    name: 'جلسة قاربت على الانتهاء تتجدد وهي مستخدمة',
    async run(c) {
      // a token that has used up more than half of its life: the next answer carries a fresh one (X-Refreshed-Token)
      const who = await makeAdmin(c);
      try {
        const secret = process.env.JWT_SECRET;
        const iat = Math.floor(Date.now() / 1000) - 8 * 3600;
        const old = jwt.sign({ id: who.id, username: who.username, role: 'admin', iat }, secret, { expiresIn: 12 * 3600 });
        const res = await fetch(`${c.apiUrl}/api/customers`, { headers: { Authorization: 'Bearer ' + old } });
        if (res.status !== 200) throw new Error('the aging token should still work, got ' + res.status);
        const fresh = res.headers.get('x-refreshed-token');
        if (!fresh) throw new Error('no fresh token was offered to a session past half of its life');
        const again = await fetch(`${c.apiUrl}/api/customers`, { headers: { Authorization: 'Bearer ' + fresh } });
        if (again.status !== 200) throw new Error('the fresh token was refused: ' + again.status);

        // and in the browser: the app keeps the fresh one
        await goto(c.page, c.base, '/customers');
        await actAs(c.page, { ...who, token: old });
        await c.page.evaluate(() => { history.pushState({}, '', '/items'); dispatchEvent(new PopStateEvent('popstate')); });
        await eventually(async () => (await c.page.evaluate(() => sessionStorage.getItem('token'))) !== old, 'the browser kept using the old token instead of the renewed one');
      } finally {
        await c.api('DELETE', `/users/${who.id}`).catch(() => {});
      }
    },
  },
];
