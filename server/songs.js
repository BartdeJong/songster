import { readFileSync } from 'node:fs';
import { parseCards } from './parse-cards.js';
import { parseSongs } from './parse-songs.js';

export { parseSongs };
export const loadSongs = (file) => parseSongs(readFileSync(file, 'utf8'));

/** Reads songs.txt, inventions.txt and quotes.txt from a folder. */
export function loadCards(folder) {
  const read = (name) => readFileSync(new URL(`${name}.txt`, folder), 'utf8');
  return parseCards({ songs: read('songs'), inventions: read('inventions'), quotes: read('quotes') });
}
