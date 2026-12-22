import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from './api.ts';
import type { User } from '../../shared/types.ts';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Turns wicket notifications on and off for this browser. */
export function Alerts({ matchId, user, askLogin, say }: { matchId: string; user: User | null; askLogin: () => void; say: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  // Alerts are chosen match by match, so ask the server about this one.
  useEffect(() => {
    let current = true;
    setOn(false);
    if (supported) void navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then(async (s) => {
      if (!s || Notification.permission !== 'granted') return;
      const { subscribed } = await api(`/matches/${matchId}/push/status`, { endpoint: s.endpoint });
      if (current) setOn(subscribed);
    }).catch(() => {});
    return () => { current = false; };
  }, [matchId]);

  async function toggle() {
    if (!supported) return say('This browser has no notifications. On an iPhone, install the app first.');
    if (!user) return askLogin();
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return say('Wicket alerts work on the published site, not in development mode.');
      const existing = await reg.pushManager.getSubscription();
      if (on && existing) {
        await api(`/matches/${matchId}/push`, { endpoint: existing.endpoint }, 'DELETE');
        setOn(false);
        return say('Wicket alerts are off for this match.');
      }
      if ((await Notification.requestPermission()) !== 'granted') return say('Notifications are blocked. Allow them for this site in your browser settings.');
      const { publicKey } = await api('/push/key');
      const sub = existing ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
      await api(`/matches/${matchId}/push`, sub.toJSON());
      setOn(true);
      say('Wicket alerts are on for this match.');
    } catch (e) { say(e instanceof ApiError ? e.message : 'This browser could not turn on alerts.'); }
    finally { setBusy(false); }
  }
  return <li><button className="line" role="switch" aria-checked={on} disabled={busy} onClick={toggle}><Bell aria-hidden /><span>Wicket notifications</span><i className="switch" /></button></li>;
}
