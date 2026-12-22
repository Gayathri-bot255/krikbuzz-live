import './backend.ts';
import { createRoot } from 'react-dom/client';
import '../web/src/fonts.css';
import '../web/src/styles.css';
import { App } from '../web/src/App.tsx';

createRoot(document.getElementById('root')!).render(<App />);
