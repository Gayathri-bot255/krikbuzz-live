import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, api, type Session } from './api.ts';

export function AuthDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (s: Session) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'signup' | 'login'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const d = ref.current!; if (open && !d.open) { setMode('login'); setError(''); d.showModal(); } if (!open && d.open) d.close(); }, [open]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError('');
    try { onDone(await api<Session>(`/auth/${mode}`, f)); }
    catch (err) { setError((err as ApiError).message); }
    finally { setBusy(false); }
  }
  const signup = mode === 'signup';
  return (
    <dialog ref={ref} aria-labelledby="auth-h" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <form onSubmit={submit}>
        <h2 id="auth-h">{signup ? 'Create your account' : 'Log in'}</h2>
        <p>{signup ? 'Predict overs, climb the leaderboard and chat with other fans.' : 'Welcome back. Your points are where you left them.'}</p>
        {signup && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={signup ? 6 : 1} autoComplete={signup ? 'new-password' : 'current-password'} aria-describedby={signup ? 'pw-hint' : undefined} /></label>
        {signup && <p className="hint" id="pw-hint">At least 6 characters.</p>}
        <p className="error" role="alert">{error}</p>
        <button className="primary" disabled={busy}>{signup ? 'Create account' : 'Log in'}</button>
        <button type="button" className="more" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(''); }}>{signup ? 'I already have an account' : 'I need an account'}</button>
        <button type="button" className="more" onClick={onClose}>Close</button>
      </form>
    </dialog>
  );
}
