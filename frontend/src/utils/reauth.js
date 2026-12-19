// A session that ran out while the person was in the middle of entering something (a form window is open) must not
// throw them to the sign-in page and lose what they typed. Instead the screen asks for the password in place, and the
// request that was refused is sent again. This file holds the logic; the window itself is components/ReauthDialog.jsx.

// should this refused request be answered with the in-place sign-in (rather than going to the sign-in page)?
export function wantsInPlaceSignIn(error, doc = globalThis.document) {
  const cfg = error?.config;
  if (error?.response?.status !== 401 || !cfg || cfg._reauthTried) return false;
  if (String(cfg.url || '').includes('/auth/login')) return false;            // a wrong password on the sign-in page itself
  return !!doc?.querySelector?.('[data-modal-card]');                          // a form window is open: something may be typed in it
}

// One question at a time, however many requests were refused together: they all wait for the same answer.
export function createReauth() {
  let pending = null;
  let show = null;
  return {
    // the dialog registers itself here; `show(settle)` opens it, settle(true) = signed in again, settle(false) = gave up
    attach(fn) { show = fn; return () => { if (show === fn) show = null; }; },
    ask() {
      if (!show) return Promise.resolve(false);
      if (!pending) {
        pending = new Promise((resolve) => {
          show((ok) => { pending = null; resolve(!!ok); });
        });
      }
      return pending;
    },
  };
}

export const reauth = createReauth();
