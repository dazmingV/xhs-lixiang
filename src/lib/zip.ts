import { crc32 } from "node:zlib";

export type ZipEntry = {
  name: string;
  data: Buffer;
};

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, date.getFullYear());
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const day = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

// Build a standard PKWARE ZIP (Store method 0, UTF-8 filename flag 0x0800) using only Node.js built-ins.
export function createZipBuffer(entries: ZipEntry[], mtime = new Date()): Buffer {
  const { time, day } = dosDateTime(mtime);
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    if (!entry.name || entry.name.includes("..") || entry.name.startsWith("/") || entry.name.includes("\\")) {
      throw new Error(`Invalid ZIP entry name: ${entry.name}`);
    }
    const nameBytes = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const checksum = crc32(data) >>> 0;
    const size = data.byteLength;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // Local file header signature
    local.writeUInt16LE(20, 4);         // Version needed to extract (2.0)
    local.writeUInt16LE(0x0800, 6);     // UTF-8 filename flag
    local.writeUInt16LE(0, 8);          // Compression method: 0 (store)
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.byteLength, 26);
    local.writeUInt16LE(0, 28);         // Extra field length

    localChunks.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    central.writeUInt16LE(20, 4);         // Version made by
    central.writeUInt16LE(20, 6);         // Version needed to extract
    central.writeUInt16LE(0x0800, 8);     // UTF-8 filename flag
    central.writeUInt16LE(0, 10);         // Compression method: 0 (store)
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.byteLength, 28);
    central.writeUInt16LE(0, 30);         // Extra field length
    central.writeUInt16LE(0, 32);         // Comment length
    central.writeUInt16LE(0, 34);         // Disk number start
    central.writeUInt16LE(0, 36);         // Internal file attributes
    central.writeUInt32LE(0, 38);         // External file attributes
    central.writeUInt32LE(offset, 42);    // Relative offset of local header

    centralChunks.push(central, nameBytes);
    offset += local.byteLength + nameBytes.byteLength + size;
  }

  const centralBuffer = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);              // End of central directory signature
  eocd.writeUInt16LE(0, 4);                       // Disk number
  eocd.writeUInt16LE(0, 6);                       // Start disk
  eocd.writeUInt16LE(entries.length, 8);          // Total entries on this disk
  eocd.writeUInt16LE(entries.length, 10);         // Total entries
  eocd.writeUInt32LE(centralBuffer.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);                 // Offset of start of central directory
  eocd.writeUInt16LE(0, 20);                      // ZIP comment length

  return Buffer.concat([...localChunks, centralBuffer, eocd]);
}
