// Draws the PNG app icons, a lime cricket ball on near-black, with no image library.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const DARK = [15, 18, 23], LIME = [187, 250, 92];
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
/** How much of this point is ball, 0 to 1: a disc of radius 21 cut by a curved seam and its stitches. */
function ball(x, y, soft) {
  const cover = (d) => Math.min(1, Math.max(0, d / soft + 0.5));
  const disc = cover(21 - Math.hypot(x - 32, y - 32));
  // The seam is an arc of a large circle centred up and to the left.
  const [cx, cy, r] = [-2, -4, 48];
  const d = Math.hypot(x - cx, y - cy) - r;
  const along = Math.atan2(y - cy, x - cx) * r;
  const seam = cover(1.4 - Math.abs(d));
  const stitch = Math.abs(d + 4) < 3.2 && Math.abs(((along % 6) + 6) % 6 - 3) < 1 ? 1 : 0;
  return disc * (1 - Math.max(seam, stitch));
}
for (const size of [192, 512]) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = ball(((x + 0.5) * 64) / size, ((y + 0.5) * 64) / size, 64 / size);
    raw.set(DARK.map((c, i) => Math.round(c + (LIME[i] - c) * k)), y * (size * 3 + 1) + 1 + x * 3);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(`web/public/icon-${size}.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
