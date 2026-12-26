import { readFileSync } from 'node:fs';
import { parseSongs } from './parse-songs.js';

export { parseSongs };
export const loadSongs = (file) => parseSongs(readFileSync(file, 'utf8'));
