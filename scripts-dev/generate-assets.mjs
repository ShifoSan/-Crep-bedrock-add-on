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

function generateNukeCloudTga() {
  const W = 128;
  const H = 128;
  const rgba = Buffer.alloc(W * H * 4);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const qx = x % 64;
      const qy = y % 64;
      // Blocky 2x2 Minecraft pixel-art quantization mixed with fine grain
      const bx = Math.floor(qx / 2);
      const by = Math.floor(qy / 2);
      const nMacro = fbm(bx / 7, by / 7, 101, 3);
      const nFine = hash2D(qx, qy, 211);

      if (x < 64 && y < 64) {
        // Q0 [0..64, 0..64]: Incandescent fiery core (alpha=3 full emissive)
        const dx = (qx - 31.5) / 31.5;
        const dy = (qy - 31.5) / 31.5;
        const radial = Math.min(1, Math.hypot(dx, dy));
        const heat = Math.max(0, Math.min(1, 1.0 - radial * 0.58 + (nMacro - 0.5) * 0.55 + (nFine - 0.5) * 0.14));
        let rgb;
        if (heat > 0.72) {
          rgb = lerpRgb([255, 232, 112], [255, 253, 224], (heat - 0.72) / 0.28);
        } else if (heat > 0.4) {
          rgb = lerpRgb([255, 148, 32], [255, 232, 112], (heat - 0.4) / 0.32);
        } else {
          rgb = lerpRgb([232, 86, 18], [255, 148, 32], heat / 0.4);
        }
        setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 3);
      } else if (x >= 64 && y < 64) {
        // Q1 [64..128, 0..64]: Glowing orange-red transitional embers / under-cap glow (alpha=90 medium emissive)
        const verticalGlow = qy / 63; // brighter/hotter toward bottom edge (underbelly)
        const ember = Math.max(0, Math.min(1, verticalGlow * 0.65 + (nMacro - 0.35) * 0.7 + (nFine - 0.5) * 0.16));
        let rgb;
        if (ember > 0.76) {
          rgb = lerpRgb([255, 134, 28], [255, 214, 86], (ember - 0.76) / 0.24);
        } else if (ember > 0.42) {
          rgb = lerpRgb([186, 46, 16], [255, 134, 28], (ember - 0.42) / 0.34);
        } else {
          rgb = lerpRgb([86, 32, 22], [186, 46, 16], ember / 0.42);
        }
        setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 90);
      } else if (x < 64 && y >= 64) {
        // Q2 [0..64, 64..128]: Thick opaque dusty tan-brown-grey ground skirt (alpha=255 matte)
        const dust = Math.max(0, Math.min(1, nMacro * 0.78 + nFine * 0.22));
        const verticalDust = (63 - qy) / 63;
        const tone = Math.max(0, Math.min(1, dust * 0.8 + verticalDust * 0.2));
        let rgb;
        if (tone > 0.65) {
          rgb = lerpRgb([158, 134, 108], [186, 162, 132], (tone - 0.65) / 0.35);
        } else if (tone > 0.35) {
          rgb = lerpRgb([118, 100, 84], [158, 134, 108], (tone - 0.35) / 0.3);
        } else {
          rgb = lerpRgb([84, 72, 62], [118, 100, 84], tone / 0.35);
        }
        setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 255);
      } else {
        // Q3 [64..128, 64..128]: Dark billowing smoke crown (alpha=255 matte)
        const billow = fbm(bx / 6, by / 6, 307, 3);
        const shade = Math.max(0, Math.min(1, billow * 0.82 + nFine * 0.18));
        let rgb;
        if (shade > 0.68) {
          rgb = lerpRgb([82, 70, 65], [112, 96, 86], (shade - 0.68) / 0.32);
        } else if (shade > 0.34) {
          rgb = lerpRgb([48, 41, 39], [82, 70, 65], (shade - 0.34) / 0.34);
        } else {
          rgb = lerpRgb([28, 24, 23], [48, 41, 39], shade / 0.34);
        }
        setPixel(rgba, W, x, y, rgb[0], rgb[1], rgb[2], 255);
      }
    }
  }

  writeBinary("resource_packs/crep_rp/textures/entity/nuke_cloud.tga", encodeTgaBgra(W, H, rgba));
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
