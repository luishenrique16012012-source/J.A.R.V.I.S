import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buffer) {
  let crc = ~0;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const center = (size - 1) / 2;
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const dx = (x - center) / center;
      const dy = (y - center) / center;
      const distance = Math.hypot(dx, dy);
      let red = 3;
      let green = 7;
      let blue = 10;
      let alpha = 255;
      if (distance > 1.02) alpha = 0;
      else if (distance > 0.78 && distance < 0.9) {
        red = 125;
        green = 228;
        blue = 220;
      } else if (distance <= 0.16) {
        red = 240;
        green = 186;
        blue = 96;
      } else if (distance <= 0.28) {
        red = 18;
        green = 52;
        blue = 54;
      }
      const angle = Math.atan2(dy, dx);
      if (distance > 0.58 && distance < 0.74 && Math.abs(Math.sin(angle * 16)) > 0.93) {
        red = 190;
        green = 244;
        blue = 236;
      }
      const pixel = row + 1 + x * 4;
      raw[pixel] = red;
      raw[pixel + 1] = green;
      raw[pixel + 2] = blue;
      raw[pixel + 3] = alpha;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const directory = path.resolve("public");
fs.mkdirSync(directory, { recursive: true });
for (const size of [180, 192, 512]) {
  fs.writeFileSync(path.join(directory, `icon-${size}.png`), icon(size));
}
