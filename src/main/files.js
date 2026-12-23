// Node tarafında okunması gereken biçimler.
'use strict';
const fs = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const JSZip = require('jszip');
const { largestJpeg } = require('./core');

const MAX_READ = 300 * 1024 * 1024;

function ffmpegPath() {
  try {
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  } catch {
    return 'ffmpeg';
  }
}

async function readLimited(file) {
  const { size } = await fs.stat(file);
  if (size > MAX_READ) throw new Error('Dosya bu önizleme için çok büyük');
  return fs.readFile(file);
}

async function head(file, bytes = 256 * 1024) {
  const handle = await fs.open(file);
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function folder(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.slice(0, 2000).map((e) => e.name + (e.isDirectory() ? path.sep : ''));
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true, ...options },
      (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

async function archive(file) {
  // Windows'un tar.exe'si (libarchive) zip, 7z, rar, iso, cab ve tar türlerini listeler.
  const tar = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  try {
    const out = await run(tar, ['-tf', file]);
    return out.split(/\r?\n/).filter(Boolean).slice(0, 2000);
  } catch {
    const zip = await JSZip.loadAsync(await readLimited(file));
    return Object.keys(zip.files).slice(0, 2000);
  }
}

// Zip tabanlı proje dosyalarının içine kaydedilen küçük resimler.
const EMBEDDED = [
  'mergedimage.png', 'previews/preview.png', 'QuickLook/Thumbnail.png', 'QuickLook/Preview.png',
  'preview.jpg', 'preview-web.jpg', 'Thumbnails/thumbnail.png', 'docProps/thumbnail.jpeg',
  'docProps/thumbnail.png', 'thumbnail.png', 'Metadata/thumbnail.png',
];

async function embeddedImage(file) {
  const buf = await readLimited(file);
  if (buf.subarray(0, 2).toString() === 'PK') {
    const zip = await JSZip.loadAsync(buf);
    for (const name of EMBEDDED) {
      if (zip.files[name]) return zip.files[name].async('nodebuffer');
    }
    return null;
  }
  return largestJpeg(buf);
}

/** TIFF dışı "tarayıcının açamadığı" resimleri PNG'ye çevirir. */
function convertImage(file) {
  return run(ffmpegPath(), ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', "scale='min(4096,iw)':-1", '-f', 'image2pipe', '-c:v', 'png', '-compression_level', '1', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 30000 });
}

/** Videonun codec bilgisi (ör. "hevc (Main), yuv420p"); görüntü akışı yoksa null. */
function videoCodec(file) {
  return new Promise((resolve) => {
    // Çıktı verilmediği için ffmpeg hata koduyla çıkar; bilgi stderr'dedir.
    execFile(ffmpegPath(), ['-hide_banner', '-i', file], { windowsHide: true, timeout: 10000 }, (_error, _out, stderr) => {
      const line = String(stderr).split('\n').find((l) => /Stream #.*Video: /.test(l) && !l.includes('attached pic'));
      const found = line && /Video: (\w+(?: \([^)/]*\))?)(?: \([^)]*\))*, (\w+)/.exec(line);
      resolve(line ? (found ? `${found[1]}, ${found[2]}` : 'bilinmiyor') : null);
    });
  });
}

/** Her yerde oynayan, tam ileri sarılabilen bir MP4 kopyası üretir. */
function convertMedia(file, target, signal) {
  return run(ffmpegPath(), ['-v', 'error', '-y', '-i', file, '-map', '0:v:0?', '-map', '0:a:0?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:a', 'aac', '-movflags', '+faststart', target], { signal });
}

async function legacyDoc(file) {
  const WordExtractor = require('word-extractor');
  const doc = await new WordExtractor().extract(file);
  return doc.getBody();
}

async function outlookMessage(file) {
  const mod = require('@kenjiuno/msgreader');
  const Reader = mod.default || mod;
  const data = new Reader(await readLimited(file)).getFileData();
  return {
    subject: data.subject,
    from: [data.senderName, data.senderEmail].filter(Boolean).join(' '),
    to: (data.recipients || []).map((r) => r.name || r.email).join(', '),
    text: data.body || '',
  };
}

module.exports = { head, folder, archive, embeddedImage, convertImage, legacyDoc, outlookMessage, videoCodec, convertMedia, ffmpegPath };
