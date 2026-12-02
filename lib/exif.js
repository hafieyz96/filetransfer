// Masa gambar diambil dalam EXIF, supaya galeri tunjuk masa snap, bukan masa muat turun.
// Gambar daripada canvas browser tak bawa maklumat ni.

// cari segmen APP1 "Exif" dalam header JPEG
function findExif(b) {
  for (let i = 2, end; i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda; i = end) {
    end = i + 2 + b.readUInt16BE(i + 2);
    if (b[i + 1] === 0xe1 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0') return { start: i, end, tiff: b.subarray(i + 10, end) };
  }
  return null;
}

function hasTakenTime(t) {
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (o + 2 <= t.length ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0);
  const u32 = (o) => (o + 4 <= t.length ? (le ? t.readUInt32LE(o) : t.readUInt32BE(o)) : 0);
  const find = (ifd, tag) => {
    for (let n = 0; n < u16(ifd); n++) if (u16(ifd + 2 + n * 12) === tag) return ifd + 2 + n * 12;
    return -1;
  };
  const sub = find(u32(4), 0x8769); // pointer ke Exif IFD
  return sub >= 0 && find(u32(sub + 8), 0x9003) >= 0; // DateTimeOriginal
}

// ms = masa diambil; tz = Date#getTimezoneOffset() dari browser (Malaysia: -480)
function exifSegment(ms, tz) {
  const when = new Date(ms - tz * 60000).toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, ':');
  const two = (n) => String(n).padStart(2, '0');
  const zone = `${tz > 0 ? '-' : '+'}${two(Math.floor(Math.abs(tz) / 60))}:${two(Math.abs(tz) % 60)}`;

  const t = Buffer.alloc(143); // TIFF: IFD0 @8, masa @38, Exif IFD @58, zon @136
  t.write('II');
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4);
  const ifd = (at, entries) => {
    t.writeUInt16LE(entries.length, at);
    entries.forEach(([tag, type, count, value], i) => {
      const o = at + 2 + i * 12;
      t.writeUInt16LE(tag, o);
      t.writeUInt16LE(type, o + 2);
      t.writeUInt32LE(count, o + 4);
      if (typeof value === 'string') t.write(value, o + 8, 'latin1'); else t.writeUInt32LE(value, o + 8);
    });
  };
  ifd(8, [[0x0132, 2, 20, 38], [0x8769, 4, 1, 58]]); // DateTime, Exif IFD
  t.write(when, 38, 'latin1');
  ifd(58, [
    [0x9000, 7, 4, '0232'], // ExifVersion
    [0x9003, 2, 20, 38], [0x9004, 2, 20, 38], // DateTimeOriginal, DateTimeDigitized
    [0x9010, 2, 7, 136], [0x9011, 2, 7, 136], [0x9012, 2, 7, 136], // zon masa
  ]);
  t.write(zone, 136, 'latin1');

  const head = Buffer.from([0xff, 0xe1, 0, 0, ...Buffer.from('Exif\0\0', 'latin1')]);
  head.writeUInt16BE(t.length + 8, 2);
  return Buffer.concat([head, t]);
}

// pulangkan buffer asal kalau JPEG dah ada masa diambil
function addTakenTime(jpeg, ms, tz) {
  const old = findExif(jpeg);
  if (old && hasTakenTime(old.tiff)) return jpeg;
  const [from, to] = old ? [old.start, old.end] : [2, 2]; // ganti Exif tanpa tarikh, atau sisip selepas SOI
  return Buffer.concat([jpeg.subarray(0, from), exifSegment(ms, tz), jpeg.subarray(to)]);
}

module.exports = { addTakenTime };
