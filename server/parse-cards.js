import { parseSongs } from './parse-songs.js';

/** Reads "1876", "105 AD" or "3500 BC", which becomes -3500. Years before 1000 need AD or BC, so a typo like "187" is noticed. */
function parseYear(text) {
  const [, digits, era] = text.match(/^(\d+)(?: (AD|BC))?$/) ?? [];
  const year = Number(digits);
  return year > 0 && (era || year >= 1000) && (era === 'BC' || year <= 2100) ? (era === 'BC' ? -year : year) : null;
}

/** Parses a list of cards that are not songs, one per line. The fields are in the same order as in the file, and `section` is the [header] above the line. */
function parseLines(text, file, example, toCard) {
  const cards = new Map();
  let section = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const header = line.match(/^\[(\w+)\]$/);
    if (header) {
      section = header[1].toLowerCase();
      return;
    }
    const [yearText, ...fields] = line.split('|').map((part) => part.trim());
    const year = parseYear(yearText);
    const card = toCard(fields, section);
    if (!year || !card.artist || !card.title) {
      throw new Error(`${file} line ${index + 1} should look like "${example}"`);
    }
    const id = `${card.kind}|${card.artist}|${card.title}`.toLowerCase();
    if (!cards.has(id)) cards.set(id, { id, year, ...card });
  });
  return [...cards.values()];
}

export const parseInventions = (text) => parseLines(text, 'inventions.txt', '1876 | Inventor | Invention | https://picture',
  ([artist, title, picture = '']) => ({ kind: 'invention', artist, title, picture: picture.startsWith('https://') ? picture : null, groups: ['inventions'] }));

/** Quotes under [dutch] are in both quote categories. */
export const parseQuotes = (text) => parseLines(text, 'quotes.txt', '1969 | Who said it | Quote',
  ([artist, title], section) => ({ kind: 'quote', artist, title, groups: section === 'dutch' ? ['quotes', 'dutchquotes'] : ['quotes'] }));

/** Every card in the game: songs, inventions and quotes. */
export const parseCards = ({ songs, inventions, quotes }) => [...parseSongs(songs), ...parseInventions(inventions), ...parseQuotes(quotes)];
