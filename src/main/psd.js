// PSD/PSB'nin birleşik görüntüsünü dosyanın tamamını belleğe almadan okur.
// Katmanlar atlanır ve yalnızca küçültülmüş görüntü için gereken satırlar okunur.
'use strict';
const fs = require('fs/promises');

const GRAY = 1;
const RGB = 3;
const CMYK = 4;

async function readPsdPreview(file, maxSide = 3000) {
  const handle = await fs.open(file);
  try {
    let position = 0;
    const read = async (length, at = position) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, at);
      if (bytesRead !== length) throw new Error('PSD dosyası eksik');
      if (at === position) position += length;
      return buffer;
    };
    const u16 = async () => (await read(2)).readUInt16BE();
    const u32 = async () => (await read(4)).readUInt32BE();

    const header = await read(26);
    if (header.toString('latin1', 0, 4) !== '8BPS') throw new Error('PSD dosyası değil');
    const big = header.readUInt16BE(4) === 2; // PSB
    const channels = header.readUInt16BE(12);
    const height = header.readUInt32BE(14);
    const width = header.readUInt32BE(18);
    const depth = header.readUInt16BE(22);
    const mode = header.readUInt16BE(24);
    const length = async () => (big ? Number((await read(8)).readBigUInt64BE()) : u32());

    const colorTableLength = await u32();
    position += colorTableLength;

    // Görüntü kaynakları: küçük resim ve "birleşik görüntü var mı" bilgisi.
    const resourcesLength = await u32();
    const resourcesEnd = position + resourcesLength;
    let thumbnail = null;
    let merged = true;
    while (position + 12 <= resourcesEnd) {
      await read(4); // '8BIM'
      const id = await u16();
      const nameLength = (await read(1))[0];
      position += nameLength + ((nameLength + 1) % 2);
      const size = await u32();
      const next = position + size + (size % 2);
      if (id === 1057 && size >= 5) merged = (await read(5))[4] !== 0;
      if (id === 1036 && size > 28) thumbnail = (await read(size)).subarray(28);
      position = next;
    }
    position = resourcesEnd;

    if (!merged) {
      // "Uyumluluğu en üst düzeye çıkar" kapalı kaydedilmiş: birleşik görüntü boştur.
      if (thumbnail) return { jpeg: thumbnail };
      throw new Error('PSD birleşik görüntü içermiyor');
    }
    if (![GRAY, RGB, CMYK].includes(mode) || (depth !== 8 && depth !== 16)) {
      if (thumbnail) return { jpeg: thumbnail };
      throw new Error('Bu PSD renk türü önizlenemiyor');
    }

    // Katman bölümü: katman sayısı negatifse ilk ek kanal saydamlıktır.
    const layersLength = await length();
    const layersEnd = position + layersLength;
    let transparent = false;
    if (layersLength > (big ? 10 : 6) && (await length()) >= 2) transparent = (await read(2)).readInt16BE() < 0;
    position = layersEnd;

    const compression = await u16();
    if (compression > 1) {
      if (thumbnail) return { jpeg: thumbnail };
      throw new Error('PSD sıkıştırma türü desteklenmiyor');
    }
    const colors = mode === CMYK ? 4 : mode === RGB ? 3 : 1;
    const used = colors + (transparent && channels > colors ? 1 : 0);
    const sample = depth / 8;
    const rowBytes = width * sample;

    // Her satırın dosyadaki yeri.
    let rowAt;
    let rowLength;
    if (compression === 1) {
      const entry = big ? 4 : 2;
      const counts = await read(height * channels * entry);
      const offsets = new Array(height * channels);
      let at = position;
      for (let i = 0; i < offsets.length; i++) {
        offsets[i] = at;
        at += big ? counts.readUInt32BE(i * 4) : counts.readUInt16BE(i * 2);
      }
      rowAt = (channel, y) => offsets[channel * height + y];
      rowLength = (channel, y) => (big ? counts.readUInt32BE((channel * height + y) * 4) : counts.readUInt16BE((channel * height + y) * 2));
    } else {
      const start = position;
      rowAt = (channel, y) => start + (channel * height + y) * rowBytes;
      rowLength = () => rowBytes;
    }

    const step = Math.max(1, Math.ceil(Math.max(width, height) / maxSide));
    const outWidth = Math.ceil(width / step);
    const outHeight = Math.ceil(height / step);
    const planes = Array.from({ length: used }, () => Buffer.alloc(outWidth * outHeight));
    const unpacked = Buffer.alloc(rowBytes);

    for (let channel = 0; channel < used; channel++) {
      for (let oy = 0; oy < outHeight; oy++) {
        const y = Math.min(height - 1, oy * step + (step >> 1));
        let row = await read(rowLength(channel, y), rowAt(channel, y));
        if (compression === 1) row = unpackBits(row, unpacked);
        for (let ox = 0; ox < outWidth; ox++) {
          const from = ox * step;
          const to = Math.min(width, from + step);
          let sum = 0;
          for (let x = from; x < to; x++) sum += row[x * sample]; // 16 bitte yüksek bayt
          planes[channel][oy * outWidth + ox] = Math.round(sum / (to - from));
        }
      }
    }

    return { width: outWidth, height: outHeight, data: toRgba(planes, mode, used > colors) };
  } finally {
    await handle.close();
  }
}

function unpackBits(packed, out) {
  let i = 0;
  let o = 0;
  while (i < packed.length && o < out.length) {
    const n = packed.readInt8(i++);
    if (n >= 0) {
      o += packed.copy(out, o, i, i + n + 1);
      i += n + 1;
    } else if (n !== -128) {
      out.fill(packed[i++], o, Math.min(out.length, o + 1 - n));
      o += 1 - n;
    }
  }
  return out;
}

function toRgba(planes, mode, alpha) {
  const count = planes[0].length;
  const rgba = Buffer.alloc(count * 4, 255);
  for (let i = 0; i < count; i++) {
    if (mode === GRAY) {
      rgba.fill(planes[0][i], i * 4, i * 4 + 3);
    } else if (mode === RGB) {
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = planes[c][i];
    } else {
      // PSD'de CMYK ters saklanır: 255 = mürekkep yok.
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = (planes[c][i] * planes[3][i]) / 255;
    }
    if (alpha) rgba[i * 4 + 3] = planes[planes.length - 1][i];
  }
  return rgba;
}

module.exports = { readPsdPreview };
