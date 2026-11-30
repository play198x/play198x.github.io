/**
 * Builds Amiga ADF disk-image fixtures in memory: a double-density (880K)
 * OFS disk holding files in its root directory. No media lives in this
 * repository, so a disk to open is written block by block at the point of
 * use, the same rule scripts/zip-fixture.mjs follows for archives.
 *
 * The layout is AmigaDOS's original file system: a "DOS\0" boot block, the
 * root block in the middle of the disk (block 880), a bitmap block, and for
 * each file a header block listing its data blocks and OFS data blocks
 * carrying 488 bytes each behind a 24-byte header. Every header-type block
 * carries a checksum that makes its big-endian longwords sum to zero.
 * Checked against amitools' xdftool, which lists and reads these disks.
 */

const BLOCK = 512;
const BLOCKS = 1760;
const ROOT = 880;
const BITMAP = 881;
const HASH_SIZE = 72;
const OFS_DATA = 488;

const T_HEADER = 2;
const T_DATA = 8;
const ST_ROOT = 1;
const ST_FILE = -3;

/** AmigaDOS's filename hash: the slot a name occupies in a directory's
 * 72-entry table. */
function nameHash(name) {
  let hash = name.length;
  for (const char of name) {
    hash = (hash * 13 + char.toUpperCase().charCodeAt(0)) & 0x7ff;
  }
  return hash % HASH_SIZE;
}

/** Write `value` as a signed or unsigned big-endian longword. */
function put32(disk, block, offset, value) {
  new DataView(disk.buffer).setUint32(block * BLOCK + offset, value >>> 0);
}

function get32(disk, block, offset) {
  return new DataView(disk.buffer).getUint32(block * BLOCK + offset);
}

function putName(disk, block, name) {
  disk[block * BLOCK + 432] = name.length;
  disk.set(new TextEncoder().encode(name), block * BLOCK + 433);
}

/** Make the block's longwords sum to zero through the longword at
 * `checksumOffset`. */
function checksum(disk, block, checksumOffset) {
  put32(disk, block, checksumOffset, 0);
  let sum = 0;
  for (let offset = 0; offset < BLOCK; offset += 4) {
    sum = (sum + get32(disk, block, offset)) >>> 0;
  }
  put32(disk, block, checksumOffset, -sum);
}

/**
 * An 880K OFS disk holding `files` — `[{ name, bytes }]` — in its root
 * directory. Names are plain ASCII, at most 30 characters; each file fits in
 * one header block's 72 data-block pointers (35,136 bytes), which is plenty
 * for a fixture.
 */
export function ofsDisk(files, volume = 'Fixture') {
  const disk = new Uint8Array(BLOCK * BLOCKS);
  disk.set(new TextEncoder().encode('DOS\0'), 0);

  put32(disk, ROOT, 0, T_HEADER);
  put32(disk, ROOT, 12, HASH_SIZE);
  put32(disk, ROOT, 312, 0xffffffff); // bitmap valid
  put32(disk, ROOT, 316, BITMAP);
  putName(disk, ROOT, volume);
  put32(disk, ROOT, 508, ST_ROOT);

  let next = BITMAP + 1;
  const used = new Set([0, 1, ROOT, BITMAP]);
  for (const { name, bytes } of files) {
    const header = next++;
    used.add(header);
    const count = Math.max(1, Math.ceil(bytes.length / OFS_DATA));
    if (count > HASH_SIZE) throw new Error(`${name}: too large for one header block`);
    const data = Array.from({ length: count }, () => next++);
    data.forEach((block) => used.add(block));

    put32(disk, header, 0, T_HEADER);
    put32(disk, header, 4, header);
    put32(disk, header, 8, count);
    put32(disk, header, 16, data[0]);
    data.forEach((block, i) => put32(disk, header, 308 - 4 * i, block));
    put32(disk, header, 324, bytes.length);
    putName(disk, header, name);
    put32(disk, header, 500, ROOT);
    put32(disk, header, 508, ST_FILE);

    // Chained behind whatever already holds this hash slot.
    const slot = 24 + 4 * nameHash(name);
    put32(disk, header, 496, get32(disk, ROOT, slot));
    put32(disk, ROOT, slot, header);

    data.forEach((block, i) => {
      const chunk = bytes.subarray(i * OFS_DATA, (i + 1) * OFS_DATA);
      put32(disk, block, 0, T_DATA);
      put32(disk, block, 4, header);
      put32(disk, block, 8, i + 1);
      put32(disk, block, 12, chunk.length);
      put32(disk, block, 16, data[i + 1] ?? 0);
      disk.set(chunk, block * BLOCK + 24);
      checksum(disk, block, 20);
    });
    checksum(disk, header, 20);
  }
  checksum(disk, ROOT, 20);

  // Free blocks are set bits, from block 2 on; the checksum is longword 0.
  for (let block = 2; block < BLOCKS; block += 1) {
    if (used.has(block)) continue;
    const bit = block - 2;
    const at = BITMAP * BLOCK + 4 + Math.floor(bit / 32) * 4;
    const view = new DataView(disk.buffer);
    view.setUint32(at, view.getUint32(at) | (1 << (bit % 32)));
  }
  checksum(disk, BITMAP, 0);
  return disk;
}
