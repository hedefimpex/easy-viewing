const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readPsdPreview } = require('../src/main/psd');

/** Düz renkli kanallardan küçük bir PSD/PSB üretir. */
function psd({ width, height, values, mode = 3, depth = 8, big = false, rle = false }) {
  const number = (bytes, value) => {
    const b = Buffer.alloc(bytes);
    if (bytes === 8) b.writeBigUInt64BE(BigInt(value));
    else b.writeUIntBE(value, 0, bytes);
    return b;
  };
  const header = Buffer.concat([Buffer.from('8BPS'), number(2, big ? 2 : 1), Buffer.alloc(6), number(2, values.length),
    number(4, height), number(4, width), number(2, depth), number(2, mode)]);
  const row = (value) => Buffer.alloc(width * (depth / 8), value);
  // PackBits: tek "tekrar" paketi (en çok 128 bayt).
  const packed = (value) => Buffer.from([257 - width * (depth / 8), value]);
  const rows = values.flatMap((v) => Array(height).fill(rle ? packed(v) : row(v)));
  const counts = rle ? rows.map((r) => number(big ? 4 : 2, r.length)) : [];
  return Buffer.concat([header, number(4, 0), number(4, 0), number(big ? 8 : 4, 0), number(2, rle ? 1 : 0), ...counts, ...rows]);
}

async function preview(options, maxSide) {
  const file = path.join(os.tmpdir(), `ev-test-${process.pid}-${Math.random()}.psd`);
  fs.writeFileSync(file, psd(options));
  try {
    return await readPsdPreview(file, maxSide);
  } finally {
    fs.rmSync(file);
  }
}

test('RGB, ham ve RLE, PSD ve PSB aynı sonucu verir', async () => {
  for (const big of [false, true]) {
    for (const rle of [false, true]) {
      const out = await preview({ width: 64, height: 40, values: [200, 100, 50], big, rle });
      assert.deepStrictEqual([out.width, out.height, ...out.data.subarray(0, 4)], [64, 40, 200, 100, 50, 255]);
    }
  }
});

test('büyük görüntü küçültülür', async () => {
  const out = await preview({ width: 100, height: 60, values: [9, 8, 7], rle: true }, 30);
  assert.deepStrictEqual([out.width, out.height, out.data.length], [25, 15, 25 * 15 * 4]);
});

test('CMYK, gri ve 16 bit', async () => {
  const cmyk = await preview({ width: 8, height: 8, values: [255, 0, 255, 255], mode: 4 });
  assert.deepStrictEqual([...cmyk.data.subarray(0, 3)], [255, 0, 255]);
  const gray = await preview({ width: 8, height: 8, values: [77], mode: 1, depth: 16 });
  assert.deepStrictEqual([...gray.data.subarray(0, 4)], [77, 77, 77, 255]);
});

test('PSD olmayan dosya reddedilir', async () => {
  await assert.rejects(readPsdPreview(__filename), /PSD/);
});
