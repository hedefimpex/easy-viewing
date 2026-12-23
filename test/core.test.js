const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { windowBounds, isRunnable, largestJpeg, urlFileAddress, webAddress, browserIdentity, appModeBrowser } = require('../src/main/core');
const files = require('../src/main/files');

const area = { x: 0, y: 0, width: 1920, height: 1040 };

test('varsayılan boyut monitöre göre ve ortalı', () => {
  const b = windowBounds(area);
  assert.deepStrictEqual(b, { x: 384, y: 130, width: 1152, height: 780 });
});

test('kayıtlı boyut kullanılır, küçük monitöre sığdırılır', () => {
  assert.strictEqual(windowBounds(area, { width: 900, height: 700 }).width, 900);
  const small = windowBounds({ x: 100, y: 0, width: 800, height: 600 }, { width: 3000, height: 2000 });
  assert.deepStrictEqual([small.width, small.height, small.x], [760, 570, 120]);
});

test('resim oranı korunur', () => {
  const b = windowBounds(area, null, { width: 4000, height: 2000 });
  assert.deepStrictEqual([b.width, b.height], [1344, 712]);
});

test('çalıştırılabilir türler', () => {
  assert.ok(isRunnable('C:/a/kur.EXE'));
  assert.ok(isRunnable('x.ps1'));
  assert.ok(!isRunnable('foto.jpg'));
});

test('RAW içindeki en büyük JPEG bulunur', () => {
  const jpeg = (w, h) => execFileSync(files.ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${w}x${h}`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1']);
  const small = jpeg(64, 48);
  const big = jpeg(320, 240);
  const raw = Buffer.concat([Buffer.from('II*\0'), small, Buffer.alloc(50), big, Buffer.alloc(50)]);
  assert.deepStrictEqual(largestJpeg(raw), big);
  assert.strictEqual(largestJpeg(Buffer.from('jpeg yok')), null);
});

test('dosya türü, metin algılama ve RTF', async () => {
  const { typeOf, looksLikeText, rtfToText } = await import('../src/renderer/types.js');
  assert.strictEqual(typeOf('cr3'), 'raw');
  assert.strictEqual(typeOf('bilinmeyen'), null);
  assert.ok(looksLikeText(Buffer.from('merhaba\nğüş')));
  assert.ok(!looksLikeText(Buffer.from([1, 0, 2])));
  assert.strictEqual(rtfToText("{\\rtf1{\\fonttbl{\\f0 A;}}Bir\\par iki \\'fd}"), 'Bir\niki ı');
});

test('web kısayolu adresi yalnızca http(s) olabilir', () => {
  assert.strictEqual(urlFileAddress('[InternetShortcut]\r\nURL=https://example.com/a?b=1\r\n'), 'https://example.com/a?b=1');
  assert.strictEqual(urlFileAddress('[InternetShortcut]\nURL=file:///C:/x.exe\nIconFile=http://example.com/i.ico'), null);
  assert.strictEqual(webAddress('C:\\chrome.exe --app=https://example.com/'), 'https://example.com/');
  assert.strictEqual(webAddress('C:\\Windows\\notepad.exe'), null);
});

test('web önizlemesi sıradan Chrome olarak tanıtılır', () => {
  const electron = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Easy Viewing/1.0.0 Chrome/146.0.7680.80 Electron/45.8.2 Safari/537.36';
  assert.strictEqual(browserIdentity(electron),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36');
});

test('uygulama penceresi açabilen tarayıcılar', () => {
  assert.ok(appModeBrowser('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(appModeBrowser('C:\\x\\msedge.exe'));
  assert.strictEqual(appModeBrowser('C:\\Program Files\\Mozilla Firefox\\firefox.exe'), null);
});
