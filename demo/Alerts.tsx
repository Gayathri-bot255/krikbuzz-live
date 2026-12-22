import { Bell } from 'lucide-react';

/** Notifications need a service worker and a server, so the demo only explains them. */
export const Alerts = ({ say }: { say: (t: string) => void; [k: string]: unknown }) => (
  <li><button className="line" role="switch" aria-checked={false} onClick={() => say('Wicket notifications work on the deployed app, not in this demo.')}><Bell aria-hidden /><span>Wicket notifications</span><i className="switch" /></button></li>
);
