import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (stride + 1);
    raw[rowOffset] = 0; // filter type None
    rgba.copy(raw, rowOffset + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

/**
 * Encodes an uncompressed 32-bit BGRA TGA with descriptor 0x08 (8 alpha bits, bottom-left origin).
 * Matches Mojang/bedrock-samples entity_emissive textures (e.g. spider.tga, enderman.tga).
 * Alpha polarity for entity_emissive: low alpha (e.g. 3) = full emissive, 90 = medium emissive, 255 = matte.
 */
function encodeTgaBgra(width, height, rgba) {
  const header = Buffer.alloc(18);
  header[0] = 0; // id length
  header[1] = 0; // color map type
  header[2] = 2; // uncompressed true-color image
  header.writeUInt16LE(width, 12);
  header.writeUInt16LE(height, 14);
  header[16] = 32; // bits per pixel
  header[17] = 0x08; // 8 alpha bits, bottom-left origin

  const body = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const outRow = height - 1 - y; // bottom-to-top row order
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      const dst = (outRow * width + x) * 4;
      body[dst] = rgba[src + 2]; // B
      body[dst + 1] = rgba[src + 1]; // G
      body[dst + 2] = rgba[src]; // R
      body[dst + 3] = rgba[src + 3]; // A
    }
  }
  return Buffer.concat([header, body]);
}

function writeBinary(relPath, buf) {
  const fullPath = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buf);
  console.log(`Generated ${relPath} (${buf.length} bytes)`);
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpRgb(c1, c2, t) {
  return [
    lerp(c1[0], c2[0], t),
    lerp(c1[1], c2[1], t),
    lerp(c1[2], c2[2], t)
  ];
}

function hash2D(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}

function valueNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const aa = hash2D(xi, yi, seed);
  const ba = hash2D(xi + 1, yi, seed);
  const ab = hash2D(xi, yi + 1, seed);
  const bb = hash2D(xi + 1, yi + 1, seed);
  return lerp(lerp(aa, ba, u), lerp(ab, bb, u), v);
}

function fbm(x, y, seed, octaves = 3) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += valueNoise(x * freq, y * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return val / norm;
}

function setPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx < 0 || idx + 3 >= buf.length) return;
  buf[idx] = clampByte(r);
  buf[idx + 1] = clampByte(g);
  buf[idx + 2] = clampByte(b);
  buf[idx + 3] = clampByte(a);
}

function ridgeNoise(x, y, seed, octaves = 3) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise(x * freq, y * freq, seed + i * 47);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    val += r * r * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return val / norm;
}

function warpedFbm(x, y, seed, warpStrength = 2.2, octaves = 3) {
  const wx = fbm(x * 0.8 + 3.1, y * 0.8 + 1.7, seed + 13, 2) - 0.5;
  const wy = fbm(x * 0.8 - 2.3, y * 0.8 + 4.9, seed + 29, 2) - 0.5;
  return fbm(x + wx * warpStrength, y + wy * warpStrength, seed, octaves);
}

function generateNukeCloudTga() {
  const W = 256;
  const H = 256;
  const TILE = 64;
  const rgba = Buffer.alloc(W * H * 4);

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / TILE);
    const ty = y % TILE;
    const v = ty / (TILE - 1); // 0=top, 1=bottom
    const by = Math.floor(ty / 2);

    for (let x = 0; x < W; x++) {
      const col = Math.floor(x / TILE);
      const tx = x % TILE;
      const u = tx / (TILE - 1);
      const bx = Math.floor(tx / 2);

      // Blend chunky 2x2 Minecraft pixel-art grain with subtle 1px crispness
      const nFine = hash2D(tx, ty, 211 + row * 17 + col * 31) - 0.5;
      const nBlock = hash2D(bx, by, 389 + row * 23 + col * 41) - 0.5;
      const cx = (tx - 31.5) / 31.5;
      const cy = (ty - 31.5) / 31.5;
      const rad = Math.min(1, Math.hypot(cx, cy));

      let rgb = [128, 128, 128];
      let alpha = 255;

      if (row === 0) {
        // Row 0: Incandescent plasma & core (alpha=3 full emissive; slight rim variation on plasmaVein)
        if (col === 0) {
          // (0,0) White-hot plasma A
          const w = warpedFbm(bx / 6.5, by / 6.5, 101, 2.4, 3);
          const core = 1.0 - rad * 0.42;
          const heat = Math.max(0, Math.min(1, core * 0.55 + w * 0.58 + nFine * 0.08));
          if (heat > 0.72) {
            rgb = lerpRgb([255, 240, 128], [255, 255, 240], (heat - 0.72) / 0.28);
          } else if (heat > 0.42) {
            rgb = lerpRgb([255, 154, 28], [255, 240, 128], (heat - 0.42) / 0.30);
          } else {
            rgb = lerpRgb([230, 82, 16], [255, 154, 28], heat / 0.42);
          }
          alpha = 3;
        } else if (col === 1) {
          // (1,0) Golden plasma swirl B
          const w = warpedFbm(bx / 5.2 + 4.0, by / 5.2 - 1.5, 131, 3.0, 3);
          const r = ridgeNoise(bx / 6.0, by / 6.0, 149, 2);
          const heat = Math.max(0, Math.min(1, w * 0.62 + r * 0.38 + (1.0 - rad) * 0.16 + nBlock * 0.08));
          if (heat > 0.74) {
            rgb = lerpRgb([255, 232, 108], [255, 253, 224], (heat - 0.74) / 0.26);
          } else if (heat > 0.44) {
            rgb = lerpRgb([255, 140, 22], [255, 232, 108], (heat - 0.44) / 0.30);
          } else {
            rgb = lerpRgb([214, 68, 16], [255, 140, 22], heat / 0.44);
          }
          alpha = 3;
        } else if (col === 2) {
          // (2,0) Vertical rising stem plasma veins
          const stretch = warpedFbm(bx / 3.4, by / 11.5, 167, 1.9, 3);
          const streaks = ridgeNoise(bx / 2.8, by / 13.0, 181, 3);
          const vein = Math.max(0, Math.min(1, streaks * 0.66 + stretch * 0.40 + nFine * 0.08));
          if (vein > 0.68) {
            rgb = lerpRgb([255, 232, 118], [255, 254, 232], (vein - 0.68) / 0.32);
            alpha = 3;
          } else if (vein > 0.38) {
            rgb = lerpRgb([255, 128, 22], [255, 232, 118], (vein - 0.38) / 0.30);
            alpha = 3 + Math.round((1.0 - (vein - 0.38) / 0.30) * 14);
          } else {
            rgb = lerpRgb([188, 52, 16], [255, 128, 22], vein / 0.38);
            alpha = 18 + Math.round((1.0 - vein / 0.38) * 18);
          }
        } else {
          // (3,0) Convective solar flash core
          const cell = ridgeNoise(bx / 5.5, by / 5.5, 199, 3);
          const w = warpedFbm(bx / 7.0, by / 7.0, 223, 2.0, 3);
          const heat = Math.max(0, Math.min(1, 0.25 + w * 0.46 + (1.0 - cell) * 0.32 + (1.0 - rad) * 0.22 + nFine * 0.06));
          if (heat > 0.68) {
            rgb = lerpRgb([255, 246, 168], [255, 255, 248], (heat - 0.68) / 0.32);
          } else if (heat > 0.38) {
            rgb = lerpRgb([255, 174, 48], [255, 246, 168], (heat - 0.38) / 0.30);
          } else {
            rgb = lerpRgb([240, 102, 22], [255, 174, 48], heat / 0.38);
          }
          alpha = 3;
        }
      } else if (row === 1) {
        // Row 1: Cracked molten embers & fiery backlit cap underbelly (alpha=70..118; hotter cracks = lower alpha)
        if (col === 0) {
          // (0,1) Cracked volcanic ember crust A
          const wx = bx / 6.2 + (fbm(bx / 8, by / 8, 251, 2) - 0.5) * 1.6;
          const wy = by / 6.2 + (fbm(bx / 8 + 5, by / 8 - 3, 263, 2) - 0.5) * 1.6;
          const r = ridgeNoise(wx, wy, 277, 3);
          const crack = Math.pow(r, 3.2);
          const crustNoise = fbm(bx / 5.0, by / 5.0, 293, 2);
          const heat = Math.max(0, Math.min(1, crack * 1.15 + crustNoise * 0.20 + nFine * 0.07));
          if (heat > 0.62) {
            rgb = lerpRgb([255, 152, 26], [255, 232, 108], (heat - 0.62) / 0.38);
          } else if (heat > 0.30) {
            rgb = lerpRgb([178, 44, 16], [255, 152, 26], (heat - 0.30) / 0.32);
          } else {
            rgb = lerpRgb([58, 20, 16], [178, 44, 16], heat / 0.30);
          }
          // Hot cracks = 70, cooled crust = 110
          alpha = lerp(110, 70, smoothstep(0.22, 0.78, heat));
        } else if (col === 1) {
          // (1,1) Vertical stem magma fractures B
          const wx = bx / 3.2 + (fbm(bx / 5, by / 10, 311, 2) - 0.5) * 1.2;
          const wy = by / 12.0;
          const r = ridgeNoise(wx, wy, 331, 3);
          const crack = Math.pow(r, 2.7);
          const rib = fbm(bx / 4.2, by / 10.5, 347, 2);
          const heat = Math.max(0, Math.min(1, crack * 1.05 + rib * 0.26 + nBlock * 0.08));
          if (heat > 0.60) {
            rgb = lerpRgb([255, 138, 24], [255, 224, 96], (heat - 0.60) / 0.40);
          } else if (heat > 0.28) {
            rgb = lerpRgb([146, 36, 16], [255, 138, 24], (heat - 0.28) / 0.32);
          } else {
            rgb = lerpRgb([46, 20, 18], [146, 36, 16], heat / 0.28);
          }
          alpha = lerp(108, 72, smoothstep(0.20, 0.78, heat));
        } else if (col === 2) {
          // (2,1) Fiery backlit cap underbelly A (brighter glowing bottom curl rising into cooled soot)
          const w = warpedFbm(bx / 5.5, by / 5.0, 367, 2.4, 3);
          const billow = Math.abs(w * 2.0 - 1.0);
          const bottomGlow = smoothstep(0.05, 0.92, v);
          const heat = Math.max(0, Math.min(1, bottomGlow * 0.62 + (1.0 - billow) * 0.48 + nFine * 0.08));
          if (heat > 0.72) {
            rgb = lerpRgb([255, 146, 28], [255, 218, 92], (heat - 0.72) / 0.28);
          } else if (heat > 0.40) {
            rgb = lerpRgb([172, 46, 18], [255, 146, 28], (heat - 0.40) / 0.32);
          } else {
            rgb = lerpRgb([58, 24, 20], [172, 46, 18], heat / 0.40);
          }
          alpha = lerp(118, 75, smoothstep(0.24, 0.80, heat));
        } else {
          // (3,1) Boiling ember undercut curls B
          const w = warpedFbm(bx / 4.8 + 2.5, by / 4.8, 383, 2.8, 3);
          const r = ridgeNoise(bx / 5.8, by / 5.8, 397, 2);
          const curl = Math.max(0, Math.min(1, w * 0.56 + r * 0.46 + (0.5 - Math.abs(v - 0.55)) * 0.28 + nBlock * 0.08));
          if (curl > 0.70) {
            rgb = lerpRgb([255, 134, 24], [255, 214, 88], (curl - 0.70) / 0.30);
          } else if (curl > 0.36) {
            rgb = lerpRgb([156, 38, 18], [255, 134, 24], (curl - 0.36) / 0.34);
          } else {
            rgb = lerpRgb([50, 22, 20], [156, 38, 18], curl / 0.36);
          }
          alpha = lerp(116, 76, smoothstep(0.22, 0.78, curl));
        }
      } else if (row === 2) {
        // Row 2: Layered dark charcoal/ash smoke billows (alpha=255 matte!)
        alpha = 255;
        if (col === 0) {
          // (0,2) Crown billow A — sunlit highlight top, deep soot crevices
          const w = warpedFbm(bx / 5.6, by / 5.6, 409, 2.3, 3);
          const puff = 1.0 - Math.abs(w * 2.0 - 1.0);
          const topLight = 1.0 - v;
          const underWarm = smoothstep(0.68, 1.0, v) * (0.4 + puff * 0.6);
          const shade = Math.max(0, Math.min(1, puff * 0.58 + topLight * 0.34 + w * 0.16 + nBlock * 0.10 + nFine * 0.06));
          if (shade > 0.68) {
            rgb = lerpRgb([86, 76, 72], [134, 118, 106], (shade - 0.68) / 0.32);
          } else if (shade > 0.34) {
            rgb = lerpRgb([46, 39, 38], [86, 76, 72], (shade - 0.34) / 0.34);
          } else {
            rgb = lerpRgb([24, 20, 22], [46, 39, 38], shade / 0.34);
          }
          rgb = lerpRgb(rgb, [102, 58, 40], underWarm * 0.45);
        } else if (col === 1) {
          // (1,2) Outer cap smoke B — dark billowing ash with warm orange under-bounce
          const w = warpedFbm(bx / 4.9 + 1.8, by / 5.2, 431, 2.6, 3);
          const w2 = fbm(bx / 3.5, by / 3.5, 443, 2);
          const shade = Math.max(0, Math.min(1, w * 0.64 + w2 * 0.24 + (1.0 - v) * 0.16 + nFine * 0.09));
          const warmBounce = smoothstep(0.55, 1.0, v) * (0.45 + w2 * 0.55);
          if (shade > 0.66) {
            rgb = lerpRgb([82, 70, 65], [118, 102, 92], (shade - 0.66) / 0.34);
          } else if (shade > 0.32) {
            rgb = lerpRgb([44, 36, 34], [82, 70, 65], (shade - 0.32) / 0.34);
          } else {
            rgb = lerpRgb([26, 21, 21], [44, 36, 34], shade / 0.32);
          }
          rgb = lerpRgb(rgb, [148, 74, 38], warmBounce * 0.52);
        } else if (col === 2) {
          // (2,2) Stormy ash plume C — high-contrast diagonal cauliflower folds
          const dx = (bx + by * 0.35) / 5.4;
          const dy = (by - bx * 0.22) / 5.4;
          const w = warpedFbm(dx, dy, 463, 2.2, 3);
          const crest = Math.pow(w, 1.15);
          const shade = Math.max(0, Math.min(1, crest * 0.72 + (1.0 - v) * 0.22 + nBlock * 0.11 + nFine * 0.07));
          if (shade > 0.70) {
            rgb = lerpRgb([96, 86, 80], [146, 134, 124], (shade - 0.70) / 0.30);
          } else if (shade > 0.36) {
            rgb = lerpRgb([50, 44, 44], [96, 86, 80], (shade - 0.36) / 0.34);
          } else {
            rgb = lerpRgb([24, 21, 24], [50, 44, 44], shade / 0.36);
          }
        } else {
          // (3,2) Stem outer ash rib D — vertical striated torn charcoal wisps
          const w = warpedFbm(bx / 3.0, by / 11.0, 487, 1.8, 3);
          const stripe = fbm(bx / 2.2, by / 14.0, 499, 2);
          const shade = Math.max(0, Math.min(1, w * 0.58 + stripe * 0.36 + (1.0 - v) * 0.10 + nFine * 0.10));
          const warmEdge = smoothstep(0.60, 1.0, v) * (0.4 + stripe * 0.6);
          if (shade > 0.66) {
            rgb = lerpRgb([86, 76, 69], [128, 114, 102], (shade - 0.66) / 0.34);
          } else if (shade > 0.34) {
            rgb = lerpRgb([46, 40, 38], [86, 76, 69], (shade - 0.34) / 0.32);
          } else {
            rgb = lerpRgb([26, 22, 22], [46, 40, 38], shade / 0.34);
          }
          rgb = lerpRgb(rgb, [132, 68, 38], warmEdge * 0.34);
        }
      } else {
        // Row 3: Ground dust surge & crisp pale Wilson condensation ring (alpha=255 matte!)
        alpha = 255;
        if (col === 0) {
          // (0,3) Outer ground surge dust A — rolling horizontal tan-ochre-grey strata
          const w = warpedFbm(bx / 7.5, by / 4.2, 521, 2.0, 3);
          const strata = Math.sin(v * Math.PI * 3.0 + w * 3.2) * 0.5 + 0.5;
          const topDust = 1.0 - v;
          const tone = Math.max(0, Math.min(1, w * 0.56 + strata * 0.22 + topDust * 0.24 + nBlock * 0.08 + nFine * 0.09));
          if (tone > 0.68) {
            rgb = lerpRgb([166, 142, 114], [206, 180, 148], (tone - 0.68) / 0.32);
          } else if (tone > 0.35) {
            rgb = lerpRgb([118, 100, 82], [166, 142, 114], (tone - 0.35) / 0.33);
          } else {
            rgb = lerpRgb([80, 68, 56], [118, 100, 82], tone / 0.35);
          }
        } else if (col === 1) {
          // (1,3) Inner scorched ground surge dust B
          const w = warpedFbm(bx / 6.2 + 3.0, by / 4.6, 547, 2.4, 3);
          const tone = Math.max(0, Math.min(1, w * 0.68 + (1.0 - v) * 0.24 + nBlock * 0.10 + nFine * 0.08));
          const emberTint = smoothstep(0.65, 1.0, v) * w;
          if (tone > 0.66) {
            rgb = lerpRgb([144, 116, 90], [182, 148, 116], (tone - 0.66) / 0.34);
          } else if (tone > 0.32) {
            rgb = lerpRgb([96, 78, 64], [144, 116, 90], (tone - 0.32) / 0.34);
          } else {
            rgb = lerpRgb([66, 52, 44], [96, 78, 64], tone / 0.32);
          }
          rgb = lerpRgb(rgb, [142, 82, 48], emberTint * 0.36);
        } else if (col === 2) {
          // (2,3) Wilson ring mist A — crisp wispy pale white condensation collar
          const streak = warpedFbm(bx / 11.0, by / 2.8, 571, 1.6, 3);
          const fineWisp = fbm(bx / 6.5, by / 2.0, 587, 2);
          const shade = Math.max(0, Math.min(1, streak * 0.56 + fineWisp * 0.22 + (1.0 - v) * 0.24 + nFine * 0.05));
          if (shade > 0.58) {
            rgb = lerpRgb([232, 238, 244], [254, 255, 255], (shade - 0.58) / 0.42);
          } else if (shade > 0.28) {
            rgb = lerpRgb([204, 214, 226], [232, 238, 244], (shade - 0.28) / 0.30);
          } else {
            rgb = lerpRgb([188, 200, 214], [204, 214, 226], shade / 0.28);
          }
        } else {
          // (3,3) Wilson ring mist B — soft ivory-white vapor w/ delicate warm bottom bounce
          const streak = warpedFbm(bx / 10.0 + 2.1, by / 3.0, 607, 1.8, 3);
          const shade = Math.max(0, Math.min(1, streak * 0.62 + (1.0 - v) * 0.28 + nBlock * 0.06 + nFine * 0.04));
          if (shade > 0.55) {
            rgb = lerpRgb([232, 232, 236], [254, 252, 248], (shade - 0.55) / 0.45);
          } else {
            rgb = lerpRgb([198, 196, 202], [232, 232, 236], shade / 0.55);
          }
          const warm = smoothstep(0.68, 1.0, v) * 0.32;
          rgb = lerpRgb(rgb, [224, 196, 172], warm);
        }
      }

      setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], alpha);
    }
  }

  writeBinary("resource_packs/crep_rp/textures/entity/nuke_cloud.tga", encodeTgaBgra(W, H, rgba));

  // Write debug atlas visualization (RGB left | inverted emissive intensity right) into gitignored out/.
  const GAP = 8;
  const DW = W * 2 + GAP;
  const dbg = Buffer.alloc(DW * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < DW; x++) {
      if (x >= W && x < W + GAP) {
        setPixel(dbg, DW, x, y, 22, 26, 34, 255);
        continue;
      }
      const isRight = x >= W + GAP;
      const sx = isRight ? x - W - GAP : x;
      const src = (y * W + sx) * 4;
      const r = rgba[src];
      const g = rgba[src + 1];
      const b = rgba[src + 2];
      const a = rgba[src + 3];
      const isGrid = sx % TILE === 0 || y % TILE === 0;
      if (isGrid) {
        setPixel(dbg, DW, x, y, 70, 220, 255, 255);
      } else if (!isRight) {
        setPixel(dbg, DW, x, y, r, g, b, 255);
      } else {
        // Inverted entity_emissive alpha visualization: low alpha = bright white/amber glow, 255 = dark matte slate.
        const emissive = 1.0 - a / 255.0;
        let er, eg, eb;
        if (emissive > 0.85) {
          [er, eg, eb] = lerpRgb([255, 228, 128], [255, 255, 245], (emissive - 0.85) / 0.15);
        } else if (emissive > 0.35) {
          [er, eg, eb] = lerpRgb([180, 56, 22], [255, 228, 128], (emissive - 0.35) / 0.50);
        } else {
          [er, eg, eb] = lerpRgb([28, 32, 42], [180, 56, 22], emissive / 0.35);
        }
        setPixel(dbg, DW, x, y, er, eg, eb, 255);
      }
    }
  }
  writeBinary("out/nuke_cloud_atlas_debug.png", encodePng(DW, H, dbg));
}

function generateBabyCreeperPng() {
  const W = 64;
  const H = 32;
  const rgba = Buffer.alloc(W * H * 4);

  const palette = [
    [76, 140, 39],   // deep mossy lime
    [98, 184, 52],   // classic creeper lime
    [132, 209, 62],  // bright lime-yellow
    [168, 219, 72],  // warm lime-amber highlight
    [115, 171, 48]   // olive-lime mid
  ];

  function paintRect(x0, y0, w, h, seed, amberChance = 0.0) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const h1 = hash2D(x, y, seed);
        const h2 = hash2D(x, y, seed + 17);
        let c = palette[Math.floor(h1 * palette.length) % palette.length];
        if (amberChance > 0 && h2 < amberChance) {
          c = h1 > 0.5 ? [255, 184, 69] : [232, 138, 42];
        }
        setPixel(rgba, W, x, y, c[0], c[1], c[2], 255);
      }
    }
  }

  // Head box [0..32, 0..16]
  paintRect(8, 0, 8, 8, 11, 0.06);   // top
  paintRect(16, 0, 8, 8, 12, 0.03);  // bottom
  paintRect(0, 8, 8, 8, 13, 0.06);   // right
  paintRect(8, 8, 8, 8, 14, 0.05);   // front
  paintRect(16, 8, 8, 8, 15, 0.06);  // left
  paintRect(24, 8, 8, 8, 16, 0.08);  // back

  // Body box [16..40, 16..32]
  paintRect(20, 16, 8, 4, 21, 0.08);
  paintRect(28, 16, 8, 4, 22, 0.06);
  paintRect(16, 20, 4, 12, 23, 0.1);
  paintRect(20, 20, 8, 12, 24, 0.14); // glowing volatile belly flecks
  paintRect(28, 20, 4, 12, 25, 0.1);
  paintRect(32, 20, 8, 12, 26, 0.11);

  // Legs box [0..16, 16..26]
  paintRect(4, 16, 4, 4, 31, 0.04);
  paintRect(8, 16, 4, 4, 32, 0.02);
  paintRect(0, 20, 16, 6, 33, 0.05);

  // Slightly scorched/charred toes on bottom row of legs (y=25)
  for (let x = 0; x < 16; x++) {
    const idx = (25 * W + x) * 4;
    setPixel(rgba, W, x, 25, rgba[idx] * 0.52, rgba[idx + 1] * 0.52, rgba[idx + 2] * 0.48, 255);
  }

  // Volatile ember core accent band on chest center (front body: x=22..25, y=24..27)
  const corePixels = [
    [23, 24, [255, 196, 72]], [24, 24, [255, 156, 44]],
    [22, 25, [238, 134, 38]], [23, 25, [255, 226, 112]], [24, 25, [255, 196, 72]], [25, 25, [224, 116, 32]],
    [23, 26, [255, 158, 46]], [24, 26, [255, 212, 92]],
    [23, 27, [218, 108, 30]]
  ];
  for (const [px, py, c] of corePixels) {
    setPixel(rgba, W, px, py, c[0], c[1], c[2], 255);
  }

  // Iconic creeper face on front head [8..15, 8..15]
  const darkFace = [
    // left eye (x=9..10, y=10..11)
    [9, 10], [10, 10], [9, 11], [10, 11],
    // right eye (x=13..14, y=10..11)
    [13, 10], [14, 10], [13, 11], [14, 11],
    // nose / upper mouth (x=11..12, y=12..14)
    [11, 12], [12, 12],
    [10, 13], [11, 13], [12, 13], [13, 13],
    [10, 14], [11, 14], [12, 14], [13, 14],
    // mouth corners (x=10,13, y=15)
    [10, 15], [13, 15]
  ];
  for (const [fx, fy] of darkFace) {
    const shade = ((fx + fy) % 2 === 0) ? [28, 22, 17] : [42, 31, 22];
    setPixel(rgba, W, fx, fy, shade[0], shade[1], shade[2], 255);
  }
  // Tiny warm amber glints inside upper inner eyes
  setPixel(rgba, W, 10, 10, 92, 52, 22, 255);
  setPixel(rgba, W, 13, 10, 92, 52, 22, 255);

  writeBinary("resource_packs/crep_rp/textures/entity/baby_creeper.png", encodePng(W, H, rgba));
}

function generateShockwavePng() {
  const W = 128;
  const H = 128;
  const rgba = Buffer.alloc(W * H * 4);
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - cx) / cx;
      const dy = (y - cy) / cy;
      const r = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const wobble = (Math.sin(angle * 7.0) * 0.015 + Math.cos(angle * 13.0) * 0.01) +
        (fbm(x / 18, y / 18, 401, 2) - 0.5) * 0.04;
      const rw = r + wobble;

      if (rw >= 0.97 || rw <= 0.42) {
        setPixel(rgba, W, x, y, 255, 240, 200, 0);
        continue;
      }

      // Bright crisp shock front centered around rw=0.80
      let alpha = 0;
      if (rw <= 0.80) {
        const t = Math.max(0, (rw - 0.44) / 0.36);
        alpha = Math.pow(t, 2.2) * 0.95;
      } else {
        const t = Math.max(0, 1.0 - (rw - 0.80) / 0.16);
        alpha = Math.pow(t, 1.45) * 0.98;
      }

      const crest = Math.max(0, 1.0 - Math.abs(rw - 0.81) / 0.09);
      const rgb = lerpRgb([255, 198, 128], [255, 252, 236], crest);
      setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], alpha * 255);
    }
  }

  writeBinary("resource_packs/crep_rp/textures/particle/nuke_shockwave.png", encodePng(W, H, rgba));
}

function generateRimSmokePng() {
  const W = 64;
  const H = 64;
  const rgba = Buffer.alloc(W * H * 4);
  const lobes = [
    [32, 32, 22, 0.95],
    [22, 29, 15, 0.72],
    [41, 30, 16, 0.74],
    [29, 22, 14, 0.65],
    [35, 41, 15, 0.68],
    [25, 40, 12, 0.55]
  ];

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let density = 0;
      for (const [lx, ly, rad, weight] of lobes) {
        const d = Math.hypot(x - lx, y - ly) / rad;
        if (d < 1.0) {
          density = Math.max(density, (1.0 - d * d) * weight);
        }
      }
      const edgeDist = Math.hypot(x - 31.5, y - 31.5) / 30.5;
      const edgeFade = Math.max(0, Math.min(1, 1.0 - Math.pow(edgeDist, 3.0)));
      const n = fbm(Math.floor(x / 2) / 5, Math.floor(y / 2) / 5, 509, 3);
      const alpha = Math.max(0, Math.min(1, density * (0.72 + n * 0.45) * edgeFade));
      const shade = 212 + n * 38;
      setPixel(rgba, W, x, y, shade, shade - 3, shade - 7, alpha * 240);
    }
  }

  writeBinary("resource_packs/crep_rp/textures/particle/nuke_rim_smoke.png", encodePng(W, H, rgba));
}

function generatePackIcon(relPath, variant) {
  const W = 128;
  const H = 128;
  const rgba = Buffer.alloc(W * H * 4);

  // Fiery sky gradient background + radial blast halo
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Chunky 2x2 pixel look
      const px = Math.floor(x / 2) * 2;
      const py = Math.floor(y / 2) * 2;
      const dx = (px - 64) / 64;
      const dy = (py - 56) / 64;
      const r = Math.hypot(dx, dy);
      const n = fbm(px / 24, py / 24, variant === "bp" ? 601 : 617, 2);

      let rgb;
      if (variant === "bp") {
        rgb = lerpRgb([255, 198, 72], [58, 22, 18], Math.min(1, Math.pow(r, 0.9) + (n - 0.5) * 0.12));
      } else {
        rgb = lerpRgb([255, 220, 110], [38, 28, 42], Math.min(1, Math.pow(r, 0.92) + (n - 0.5) * 0.12));
      }
      setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 255);
    }
  }

  // Ground horizon strip
  for (let y = 96; y < 128; y++) {
    for (let x = 0; x < W; x++) {
      const n = fbm(Math.floor(x / 4), Math.floor(y / 4), 701, 2);
      const rgb = lerpRgb([46, 36, 30], [82, 66, 54], n);
      setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 255);
    }
  }

  function fillBlock(x0, y0, w, h, rgb) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (x >= 0 && y >= 0 && x < W && y < H) {
          setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 255);
        }
      }
    }
  }

  // Chunky mushroom cloud silhouette (stem + fiery core + dark billowing cap + dust skirt)
  fillBlock(22, 86, 84, 14, [132, 112, 92]);
  fillBlock(14, 92, 100, 10, [104, 86, 70]);
  fillBlock(50, 56, 28, 36, [242, 128, 34]);
  fillBlock(56, 56, 16, 36, [255, 224, 102]);
  fillBlock(44, 48, 40, 16, [255, 166, 48]);
  fillBlock(32, 34, 64, 20, [212, 68, 24]);
  fillBlock(44, 38, 40, 16, [255, 236, 138]);
  fillBlock(20, 22, 88, 20, [58, 48, 44]);
  fillBlock(32, 14, 64, 14, [42, 35, 34]);
  fillBlock(46, 8, 36, 10, [74, 62, 58]);
  fillBlock(24, 36, 24, 12, [82, 66, 58]);
  fillBlock(80, 36, 24, 12, [82, 66, 58]);

  // Mini lime-amber Crep badge (bottom center for BP, bottom right for RP)
  const bx = variant === "bp" ? 48 : 80;
  const by = variant === "bp" ? 80 : 80;
  const s = 32;
  fillBlock(bx - 2, by - 2, s + 4, s + 4, [24, 18, 16]);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const h = hash2D(Math.floor(x / 4), Math.floor(y / 4), 809);
      const c = h > 0.72 ? [168, 219, 72] : h > 0.35 ? [116, 194, 54] : [82, 148, 42];
      setPixel(rgba, W, bx + x, by + y, c[0], c[1], c[2], 255);
    }
  }
  // Creeper face scaled 4x inside 32x32 badge
  const f = 4;
  fillBlock(bx + 1 * f, by + 2 * f, 2 * f, 2 * f, [28, 22, 17]);
  fillBlock(bx + 5 * f, by + 2 * f, 2 * f, 2 * f, [28, 22, 17]);
  fillBlock(bx + 3 * f, by + 4 * f, 2 * f, 1 * f, [28, 22, 17]);
  fillBlock(bx + 2 * f, by + 5 * f, 4 * f, 2 * f, [28, 22, 17]);
  fillBlock(bx + 2 * f, by + 7 * f, 1 * f, 1 * f, [28, 22, 17]);
  fillBlock(bx + 5 * f, by + 7 * f, 1 * f, 1 * f, [28, 22, 17]);

  // Crisp outer frame border
  const borderCol = variant === "bp" ? [255, 168, 52] : [132, 209, 62];
  for (let i = 0; i < W; i++) {
    for (let t = 0; t < 4; t++) {
      const c = t < 2 ? [24, 18, 16] : borderCol;
      setPixel(rgba, W, i, t, c[0], c[1], c[2], 255);
      setPixel(rgba, W, i, H - 1 - t, c[0], c[1], c[2], 255);
      setPixel(rgba, W, t, i, c[0], c[1], c[2], 255);
      setPixel(rgba, W, W - 1 - t, i, c[0], c[1], c[2], 255);
    }
  }

  writeBinary(relPath, encodePng(W, H, rgba));
}

generateNukeCloudTga();
generateBabyCreeperPng();
generateShockwavePng();
generateRimSmokePng();
generatePackIcon("behavior_packs/crep_bp/pack_icon.png", "bp");
generatePackIcon("resource_packs/crep_rp/pack_icon.png", "rp");
