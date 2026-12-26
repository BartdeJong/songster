/** "A", "A & B" or "A, B & C". */
const listed = (names) => (names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`);

/** Parses songs.txt ("year | artist; other artist | title" lines grouped under [section] headers). */
export function parseSongs(text) {
  const songs = [];
  const seen = new Set();
  let group = 'international';
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const section = line.match(/^\[(\w+)\]$/);
    if (section) {
      group = section[1].toLowerCase();
      return;
    }
    const [yearText, credit = '', ...rest] = line.split('|').map((part) => part.trim());
    const title = rest.join('|');
    const year = Number(yearText);
    const artists = credit.split(';').map((name) => name.trim()).filter(Boolean);
    if (!Number.isInteger(year) || year < 1900 || year > 2100 || !artists.length || !title) {
      throw new Error(`songs.txt line ${index + 1} should look like "1999 | Artist | Title"`);
    }
    const id = `${artists[0]}|${title}`.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    songs.push({ id, year, artist: listed(artists), artists, title, group });
  });
  return songs;
}
