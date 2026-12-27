/** Puts H.264 frames in an MP4 file that starts playing before it is fully loaded. */
export function mp4({ width, height, fps, config, frames }) {
  const u16 = (...values) => Buffer.concat(values.map((value) => { const b = Buffer.alloc(2); b.writeUInt16BE(value); return b; }));
  const u32 = (...values) => Buffer.concat(values.map((value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value); return b; }));
  const box = (type, ...parts) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
  };
  const full = (type, flags, ...parts) => box(type, u32(flags), ...parts); // version 0
  const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const count = frames.length;
  const milliseconds = Math.round((count / fps) * 1000);

  const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41'));
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), box('avcC', config));
  const moov = (offset) => box('moov',
    full('mvhd', 0, u32(0, 0, 1000, milliseconds, 0x10000), u16(0x100), Buffer.alloc(10), matrix, Buffer.alloc(24), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0, 0, 1, 0, milliseconds), Buffer.alloc(16), matrix, u32(width * 0x10000, height * 0x10000)),
      box('mdia',
        full('mdhd', 0, u32(0, 0, fps, count), u16(0x55c4, 0)), // 0x55c4: no language
        full('hdlr', 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('Video\0')),
        box('minf',
          full('vmhd', 1, Buffer.alloc(8)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), avc1),
            full('stts', 0, u32(1, count, 1)),
            full('stss', 0, u32(frames.filter(({ key }) => key).length), ...frames.flatMap(({ key }, i) => (key ? [u32(i + 1)] : []))),
            full('stsc', 0, u32(1, 1, count, 1)),
            full('stsz', 0, u32(0, count, ...frames.map(({ data }) => data.length))),
            full('stco', 0, u32(1, offset)))))));
  const start = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(start), box('mdat', ...frames.map(({ data }) => data))]);
}
