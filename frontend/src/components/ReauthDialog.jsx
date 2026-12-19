import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { reauth } from '../utils/reauth';
import { sessionGet, sessionSave, sessionClear } from '../utils/session';

// «انتهت الجلسة»: asks for the password of the same account right where the person is, so a long invoice that was
// being typed is not lost. Once signed in again the refused save is sent again by the axios interceptor.
export default function ReauthDialog() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const settleRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => reauth.attach((settle) => {
    settleRef.current = settle;
    setPassword(''); setError(''); setOpen(true);
  }), []);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 50); }, [open]);

  const savedUser = () => { try { return JSON.parse(sessionGet('user') || 'null'); } catch { return null; } };
  const finish = (ok) => { setOpen(false); setPassword(''); const s = settleRef.current; settleRef.current = null; s?.(ok); };

  const signIn = async (e) => {
    e.preventDefault();
    const me = savedUser();
    if (!me?.username) return leave();
    setBusy(true); setError('');
    try {
      // a plain axios call: the app's own client would treat a refusal here as another expired session
      const { data } = await axios.post('/api/auth/login', { username: me.username, password });
      if (data.user?.id !== me.id) { setError('الحساب مختلف'); return; }
      sessionSave(data.token, data.user);
      finish(true);
    } catch (err) {
      setError(err.response?.data?.error || 'تعذّر تسجيل الدخول');
    } finally { setBusy(false); }
  };

  const leave = () => { finish(false); sessionClear(); window.location.href = '/login'; };

  if (!open) return null;
  const me = savedUser();
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/50" style={{ zIndex: 100 }}>
      <form onSubmit={signIn} className="bg-white rounded-xl shadow-xl w-full max-w-sm mx-4 p-5 space-y-3" data-reauth>
        <h2 className="font-bold text-gray-800">انتهت الجلسة</h2>
        <p className="text-sm text-gray-600">اكتب كلمة المرور علشان تكمّل من غير ما يضيع اللي كتبته{me?.username ? ` (الحساب: ${me.username})` : ''}.</p>
        <input ref={inputRef} type="password" className="erp-input" placeholder="كلمة المرور" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" data-enter-self />
        {error && <div className="text-sm text-red-600">{error}</div>}
        <div className="flex gap-2">
          <button type="submit" disabled={busy || !password} className="erp-btn erp-btn-primary disabled:opacity-50">{busy ? 'جاري الدخول...' : 'متابعة'}</button>
          <button type="button" onClick={leave} className="erp-btn erp-btn-secondary">الخروج</button>
        </div>
      </form>
    </div>
  );
}
