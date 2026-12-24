/*
 * Self-contained QR Code generator (Byte mode, ECC Level L, Versions 1-10).
 * Zero external dependencies or network requests — keeps Wi-Fi auth tokens strictly local.
 */
(function (root) {
  "use strict";

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecLen) {
    let poly = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const buf = new Array(data.length + ecLen).fill(0);
    for (let i = 0; i < data.length; i++) buf[i] = data[i];
    for (let i = 0; i < data.length; i++) {
      const coef = buf[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return buf.slice(data.length);
  }

  // ECC Level L parameters: [totalDataCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignCoords]
  const VERSIONS = [
    null,
    [19, 7, 1, 19, 0, 0, []],
    [34, 10, 1, 34, 0, 0, [6, 18]],
    [55, 15, 1, 55, 0, 0, [6, 22]],
    [80, 20, 1, 80, 0, 0, [6, 26]],
    [108, 26, 1, 108, 0, 0, [6, 30]],
    [136, 18, 2, 68, 0, 0, [6, 34]],
    [156, 20, 2, 78, 0, 0, [6, 22, 38]],
    [194, 24, 2, 97, 0, 0, [6, 24, 42]],
    [232, 30, 2, 116, 0, 0, [6, 26, 46]],
    [274, 18, 2, 68, 2, 69, [6, 28, 50]],
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v < VERSIONS.length; v++) {
      const cap = VERSIONS[v][0];
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + byteLen * 8;
      if (neededBits <= cap * 8) return v;
    }
    throw new Error("Testo troppo lungo per QR v1-v10");
  }

  function encodeData(bytes, version) {
    const [totalData, ecLen, b1, d1, b2, d2] = VERSIONS[version];
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      codewords.push(v);
    }
    let pad = 0xec;
    while (codewords.length < totalData) {
      codewords.push(pad);
      pad = pad === 0xec ? 0x11 : 0xec;
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < b1; i++) {
      const blk = codewords.slice(offset, offset + d1);
      offset += d1;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecLen));
    }
    for (let i = 0; i < b2; i++) {
      const blk = codewords.slice(offset, offset + d2);
      offset += d2;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecLen));
    }

    const finalBytes = [];
    const maxDataLen = Math.max(d1, d2);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of ecBlocks) finalBytes.push(blk[i]);
    }
    return finalBytes;
  }

  function bchFormatInfo(mask) {
    // ECC L = 01
    const data = (0b01 << 3) | mask;
    let d = data << 10;
    const g = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((d >> i) & 1) d ^= g << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersionInfo(version) {
    let d = version << 12;
    const g = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((d >> i) & 1) d ^= g << (i - 12);
    }
    return (version << 12) | d;
  }

  function createQRMatrix(text) {
    const bytes = toUtf8Bytes(String(text));
    const version = pickVersion(bytes.length);
    const size = version * 4 + 17;
    const codewords = encodeData(bytes, version);
    const alignCoords = VERSIONS[version][6];

    const grid = Array.from({ length: size }, () => new Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    function setMod(r, c, val, isRes) {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      grid[r][c] = !!val;
      if (isRes) reserved[r][c] = true;
    }

    function placeFinder(r, c) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setMod(rr, cc, inOuter && (onBorder || inCenter), true);
        }
      }
    }

    function placeAlignment(r, c) {
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setMod(r + dr, c + dc, dark, true);
        }
      }
    }

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }

    for (const r of alignCoords) {
      for (const c of alignCoords) {
        if (reserved[r][c]) continue;
        placeAlignment(r, c);
      }
    }

    // Reserve format info & dark module
    for (let i = 0; i < 9; i++) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = true;
      reserved[size - 1 - i][8] = true;
    }
    setMod(size - 8, 8, true, true);

    if (version >= 7) {
      const vi = bchVersionInfo(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vi >> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, bit, true);
        setMod(c, r, bit, true);
      }
    }

    // Place data bits in zig-zag
    const dataBits = [];
    for (const b of codewords) {
      for (let i = 7; i >= 0; i--) dataBits.push((b >> i) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!reserved[r][c]) {
            const bit = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
            // Apply Mask 0: (r + c) % 2 === 0
            grid[r][c] = (bit ^ ((r + c) % 2 === 0 ? 1 : 0)) === 1;
          }
        }
      }
      upward = !upward;
    }

    // Write format info for ECC L + Mask 0
    const fi = bchFormatInfo(0);
    for (let i = 0; i <= 5; i++) setMod(8, i, ((fi >> i) & 1) === 1, true);
    setMod(8, 7, ((fi >> 6) & 1) === 1, true);
    setMod(8, 8, ((fi >> 7) & 1) === 1, true);
    setMod(7, 8, ((fi >> 8) & 1) === 1, true);
    for (let i = 9; i < 15; i++) setMod(14 - i, 8, ((fi >> i) & 1) === 1, true);
    for (let i = 0; i < 8; i++) setMod(size - 1 - i, 8, ((fi >> i) & 1) === 1, true);
    for (let i = 8; i < 15; i++) setMod(8, size - 15 + i, ((fi >> i) & 1) === 1, true);

    return grid;
  }

  function renderQRCode(canvas, text, options) {
    const opts = options || {};
    const matrix = createQRMatrix(text);
    const n = matrix.length;
    const quiet = opts.quiet != null ? opts.quiet : 4;
    const targetPx = opts.size || 240;
    const scale = Math.max(2, Math.floor(targetPx / (n + quiet * 2)));
    const totalPx = (n + quiet * 2) * scale;
    canvas.width = totalPx;
    canvas.height = totalPx;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = opts.bg || "#ffffff";
    ctx.fillRect(0, 0, totalPx, totalPx);
    ctx.fillStyle = opts.fg || "#060913";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return matrix;
  }

  root.createQRMatrix = createQRMatrix;
  root.renderQRCode = renderQRCode;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createQRMatrix, renderQRCode };
  }
})(typeof window !== "undefined" ? window : globalThis);
