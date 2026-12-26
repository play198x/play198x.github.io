// An LHA archive holding one stored file, which is the shape nearly every
// `.ym` tune is passed round in. Built from the published header layout, so
// no archive is committed.

/** @param {Uint8Array} bytes */
function crc16(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

/**
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
export function storedLha(name, bytes) {
  const title = new TextEncoder().encode(name);
  const header = new Uint8Array(24 + title.length);
  const view = new DataView(header.buffer);
  header[0] = header.length - 2;
  header.set(new TextEncoder().encode('-lh0-'), 2);
  view.setUint32(7, bytes.length, true);
  view.setUint32(11, bytes.length, true);
  header[19] = 0x20;
  header[21] = title.length;
  header.set(title, 22);
  view.setUint16(22 + title.length, crc16(bytes), true);
  header[1] = header.subarray(2).reduce((sum, byte) => (sum + byte) & 0xff, 0);
  return new Uint8Array([...header, ...bytes, 0]);
}
