const fsp = require('node:fs').promises;

// Masa rakaman daripada box moov > mvhd (MP4/MOV/3GP), dalam ms. null kalau tiada atau tak boleh dibaca.
// Baca header box sahaja, jadi video besar tak dimuatkan ke RAM.
async function videoTakenAt(file) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    let pos = 0;
    let end = (await fh.stat()).size;
    const h = Buffer.alloc(16);
    for (let i = 0; i < 200 && pos + 8 <= end; i++) {
      h.fill(0);
      await fh.read(h, 0, 16, pos);
      let size = h.readUInt32BE(0);
      let head = 8;
      if (size === 1) { size = Number(h.readBigUInt64BE(8)); head = 16; }
      else if (size === 0) size = end - pos;
      const type = h.toString('latin1', 4, 8);
      if (type === 'moov') { end = Math.min(end, pos + size); pos += head; continue; }
      if (type === 'mvhd') {
        const b = Buffer.alloc(12);
        await fh.read(b, 0, 12, pos + head);
        const secs = b[0] === 1 ? Number(b.readBigUInt64BE(4)) : b.readUInt32BE(4);
        return (secs - 2082844800) * 1000; // kiraan MP4 bermula 1904
      }
      if (size < head) break;
      pos += size;
    }
    return null;
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

module.exports = { videoTakenAt };
