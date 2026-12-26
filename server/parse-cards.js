import { parseSongs } from './parse-songs.js';

/** Parses a list of cards that are not songs, one per line. The fields are in the same order as in the file. */
function parseLines(text, file, example, toCard) {
  const cards = new Map();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const [yearText, ...fields] = line.split('|').map((part) => part.trim());
    const year = Number(yearText);
    const card = toCard(...fields);
    if (!Number.isInteger(year) || year < 1000 || year > 2100 || !card.artist || !card.title) {
      throw new Error(`${file} line ${index + 1} should look like "${example}"`);
    }
    const id = `${card.kind}|${card.artist}|${card.title}`.toLowerCase();
    if (!cards.has(id)) cards.set(id, { id, year, ...card });
  });
  return [...cards.values()];
}

export const parseInventions = (text) => parseLines(text, 'inventions.txt', '1876 | Inventor | Invention | https://picture',
  (artist, title, picture = '') => ({ kind: 'invention', artist, title, picture: picture.startsWith('https://') ? picture : null, groups: ['inventions'] }));

export const parseQuotes = (text) => parseLines(text, 'quotes.txt', '1969 | Who said it | Quote',
  (artist, title) => ({ kind: 'quote', artist, title, groups: ['quotes'] }));

/** Every card in the game: songs, inventions and quotes. */
export const parseCards = ({ songs, inventions, quotes }) => [...parseSongs(songs), ...parseInventions(inventions), ...parseQuotes(quotes)];
