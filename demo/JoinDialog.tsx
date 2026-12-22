import { useEffect, useRef, type FormEvent } from 'react';
import type { Session } from '../web/src/api.ts';
import { join } from './backend.ts';

/** Replaces the real log-in dialog: this page has no accounts, so it never asks for a password. */
export function AuthDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (s: Session) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name')).trim();
    if (name) onDone(join(name));
  };
  return (
    <dialog ref={ref} aria-labelledby="join-h" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <form onSubmit={submit}>
        <h2 id="join-h">Join the match</h2>
        <p>Pick a name to predict overs and chat. This demo has no accounts, and nothing leaves this page.</p>
        <label>Name<input id="join-name" name="name" required maxLength={40} autoComplete="nickname" /></label>
        <button className="primary">Join</button>
        <button type="button" className="more" onClick={onClose}>Close</button>
      </form>
    </dialog>
  );
}
