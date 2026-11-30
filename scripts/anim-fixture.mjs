/**
 * Builds Amiga ANIM fixtures in memory, for anything here that needs an
 * animation to open. No media lives in this repository; see
 * scripts/zip-fixture.mjs for why fixtures are shared rather than copied.
 *
 * The animation is `width × height`, one bitplane, black and white, with a
 * blank initial frame and `frames - 1` operation-5 deltas, each held
 * `reltime` jiffies. Delta n writes `n & 0xff` into the top row of byte
 * column 0, so successive frames differ.
 */

function chunk(id, payload) {
  const out = new Uint8Array(8 + payload.length + (payload.length % 2));
  out.set(new TextEncoder().encode(id), 0);
  new DataView(out.buffer).setUint32(4, payload.length);
  out.set(payload, 8);
  return out;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const form = (kind, children) => chunk('FORM', concat(new TextEncoder().encode(kind), children));

export function anim({ frames = 4, reltime = 2, width = 16, height = 1 } = {}) {
  const rowBytes = Math.ceil(width / 16) * 2;
  const bmhd = new Uint8Array(20);
  const view = new DataView(bmhd.buffer);
  view.setUint16(0, width);
  view.setUint16(2, height);
  bmhd[8] = 1;
  bmhd[14] = 10;
  bmhd[15] = 11;
  view.setUint16(16, width);
  view.setUint16(18, height);
  const parts = [
    form(
      'ILBM',
      concat(
        chunk('BMHD', bmhd),
        chunk('CMAP', new Uint8Array([0, 0, 0, 255, 255, 255])),
        chunk('BODY', new Uint8Array(rowBytes * height)),
      ),
    ),
  ];
  for (let n = 1; n < frames; n += 1) {
    const anhd = new Uint8Array(40);
    anhd[0] = 5;
    new DataView(anhd.buffer).setUint32(14, reltime);
    // Column 0 writes one byte; every other column has no ops.
    const dlta = new Uint8Array(64 + 4 + (rowBytes - 1));
    new DataView(dlta.buffer).setUint32(0, 64);
    dlta.set([1, 0, 1, n & 0xff], 64);
    parts.push(form('ILBM', concat(chunk('ANHD', anhd), chunk('DLTA', dlta))));
  }
  return form('ANIM', concat(...parts));
}
