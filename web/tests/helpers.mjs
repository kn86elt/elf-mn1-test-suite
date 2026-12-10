import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const shared = (p) => JSON.parse(readFileSync(path.join(ROOT, 'shared', p), 'utf8'));
export const sharedBytes = (p) => readFileSync(path.join(ROOT, 'shared', p));
