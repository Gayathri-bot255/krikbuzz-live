/**
 * On Vercel the process sleeps between requests, so nothing can run on a timer while nobody is here.
 * keepAlive holds the instance awake until work started by a request is finished.
 */
import { waitUntil } from '@vercel/functions';
import { config } from './config.ts';

export const keepAlive = (work: Promise<unknown>) => { if (config.serverless) waitUntil(work.catch(() => {})); };
