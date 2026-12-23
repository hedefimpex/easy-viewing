'use strict';
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, protocol, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const files = require('./files');
const { windowBounds, isRunnable, extensionOf } = require('./core');

// Windows'un pencere açılış canlandırması önizlemeyi geciktirir.
app.commandLine.appendSwitch('wm-window-animations-disabled');
// Windows'ta yeni gösterilen pencere bir süre "örtülü" sayılıp çizilmeyebiliyor.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Bazı ekran kartı sürücülerinde donanımla video çözme GPU sürecini çökertiyor.
app.commandLine.appendSwitch('disable-accelerated-video-decode');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');

protocol.registerSchemesAsPrivileged([
  { scheme: 'ev', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const MIME = {
  html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', apng: 'image/apng', mp4: 'video/mp4', m4v: 'video/mp4',
  webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg', mp3: 'audio/mpeg',
  m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', flac: 'audio/flac',
};

let win = null;
let tray = null;
let helper = null;
let current = null; // { id, path, converted?, abort }
const TEMP = path.join(os.tmpdir(), `easy-viewing-${process.pid}`);
let nextId = 1;
let confirmRun = false;
let userResizing = false;
const drawn = new Map(); // id -> hız ölçümü geri çağrısı

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function saveSettings(patch) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...loadSettings(), ...patch }));
}

/* ---------- tanılama günlüğü (yalnızca bu bilgisayarda kalır) ---------- */

const logFile = () => path.join(app.getPath('userData'), 'gunluk.txt');
let shownAt = 0;
function log(message) {
  const since = shownAt ? ` +${Date.now() - shownAt}ms` : '';
  fs.appendFile(logFile(), `${new Date().toISOString()}${since} ${message}\n`, () => {});
}
function startLog() {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  try { if (fs.statSync(logFile()).size > 512 * 1024) fs.rmSync(logFile()); } catch { /* henüz yok */ }
  log(`başladı: sürüm ${app.getVersion()}, Electron ${process.versions.electron}`);
}

/* ---------- ev:// protokolü ---------- */

async function sendFile(file, request) {
  const stat = await fs.promises.stat(file);
  const headers = {
    'content-type': MIME[extensionOf(file)] || 'application/octet-stream',
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
  };
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (range && stat.size) {
    if (range[1]) start = Number(range[1]);
    if (range[2]) end = range[1] ? Math.min(Number(range[2]), end) : end;
    if (!range[1] && range[2]) start = Math.max(0, stat.size - Number(range[2]));
    if (start > end) return new Response(null, { status: 416 });
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['content-length'] = String(stat.size ? end - start + 1 : 0);
  const stream = stat.size ? fs.createReadStream(file, { start, end }) : null;
  if (stream && shownAt) {
    stream.on('end', () => log('dosya okundu'));
    stream.on('error', (error) => log(`okuma hatası: ${error.code || error.message}`));
  }
  const body = stream ? Readable.toWeb(stream) : null;
  return new Response(body, { status, headers });
}

// Tarayıcının çözemediği video ve sesleri anında dönüştürür.
function transcode(file, audioOnly, request) {
  const args = ['-v', 'error', '-i', file];
  if (audioOnly) args.push('-vn', '-c:a', 'libopus', '-f', 'webm');
  else {
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-vf', "scale='min(1280,iw)':-2",
      '-c:a', 'aac', '-g', '15', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '100000', '-f', 'mp4');
  }
  args.push('pipe:1');
  const child = spawn(files.ffmpegPath(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  child.on('error', () => child.stdout.destroy());
  request.signal.addEventListener('abort', () => child.kill());
  return new Response(Readable.toWeb(child.stdout), { headers: { 'content-type': audioOnly ? 'audio/webm' : 'video/mp4' } });
}

/** Yalnızca uygulamanın kendi dosyaları ve gösterilen dosyanın klasörü sunulur. */
function inside(base, relative) {
  const full = path.resolve(base, relative);
  const rel = path.relative(base, full);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? full : null;
}

async function handle(request) {
  const url = new URL(request.url);
  const parts = url.pathname.split('/').slice(1).map(decodeURIComponent);
  try {
    if (url.host === 'app') {
      if (['file', 'transcode', 'converted'].includes(parts[0])) {
        log(`istek: ${parts[0]} ${request.headers.get('range') || ''}`);
      }
      if (parts[0] === 'file' || parts[0] === 'transcode') {
        if (!current || Number(parts[1]) !== current.id) return new Response(null, { status: 404 });
        if (parts[0] === 'transcode') return transcode(current.path, parts[2] === 'audio', request);
        // file/<id>/<ad>: ad, glTF/OBJ'nin yanındaki dokuları da çözebilsin diye klasöre görelidir.
        const relative = parts.slice(2).join('/');
        const target = relative === path.basename(current.path) ? current.path : inside(path.dirname(current.path), relative);
        return target ? sendFile(target, request) : new Response(null, { status: 403 });
      }
      if (parts[0] === 'converted') {
        return current?.converted && Number(parts[1]) === current.id
          ? sendFile(current.converted, request) : new Response(null, { status: 404 });
      }
      const asset = inside(DIST, parts.join('/'));
      if (asset) return sendFile(asset, request);
    }
    return new Response(null, { status: 404 });
  } catch (error) {
    log(`istek hatası: ${error.code || error.message}`);
    return new Response(null, { status: 404 });
  }
}

/* ---------- pencere ---------- */

function createWindow() {
  win = new BrowserWindow({
    show: false, frame: false, resizable: true, fullscreenable: true, skipTaskbar: false,
    minWidth: 360, minHeight: 240, backgroundColor: '#1e1f22', icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false },
  });
  win.loadURL('ev://app/index.html');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  // Tuşlar burada yakalanır; odak bir iframe'de ya da videoda olsa da çalışır.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.control || input.alt || input.meta) return;
    if (input.code === 'Space' || input.key === 'Escape') {
      event.preventDefault();
      if (!input.isAutoRepeat) hide(true);
    } else if (input.code === 'KeyO') {
      event.preventDefault();
      if (!input.isAutoRepeat) openInDefault();
    }
  });

  // Başka yere tıklandıysa odak orada kalır.
  win.on('focus', () => log('pencere odaklandı'));
  // Windows açılış sırasında odağı bir an alıp geri verebiliyor; yalnızca kalıcı kayıp kapatır.
  win.on('blur', () => {
    log('pencere odağı kaybetti');
    const id = current?.id;
    setTimeout(() => {
      if (!process.env.EV_KEEP_OPEN && current?.id === id && !win.isFocused()) hide();
    }, 200);
  });
  win.webContents.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') log(`arayüz ${event.level}: ${event.message.slice(0, 300)}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => log(`arayüz süreci kapandı: ${details.reason}`));
  win.on('will-resize', () => { userResizing = true; });
  win.on('resized', () => {
    if (userResizing && !win.isMaximized() && !win.isFullScreen()) {
      const { width, height } = win.getBounds();
      saveSettings({ size: { width, height } });
    }
    userResizing = false;
  });
  win.on('close', (event) => {
    if (!app.isQuitting) { event.preventDefault(); hide(); }
  });
}

const currentArea = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;

function preview(file, fromExplorer = false) {
  if (!win) return;
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  release();
  current = { id: nextId++, path: file, fromExplorer, abort: new AbortController() };
  confirmRun = false;
  if (win.isFullScreen()) win.setFullScreen(false);
  if (win.isMaximized()) win.unmaximize();
  win.setBounds(windowBounds(currentArea(), loadSettings().size));
  shownAt = Date.now();
  log(`önizleme: ${extensionOf(file) || 'klasör'} ${stat.size} bayt`);
  win.webContents.send('show', {
    id: current.id, name: path.basename(file), ext: extensionOf(file), isFolder: stat.isDirectory(),
    size: stat.size, modified: stat.mtimeMs,
  });
  win.show();
  win.focus();
  log('pencere gösterildi');
  if (helper) {
    const handleBuffer = win.getNativeWindowHandle();
    const hwnd = handleBuffer.length === 8 ? handleBuffer.readBigUInt64LE() : BigInt(handleBuffer.readUInt32LE());
    helper.stdin.write(`OPEN ${hwnd}\n`);
  }
}

/** Süren dönüştürmeyi durdurur ve geçici kopyayı siler. */
function release() {
  current?.abort.abort();
  if (current?.converted) fs.rm(current.converted, { force: true }, () => {});
}

/** `restoreFocus`: kullanıcı kapattıysa odağı Gezgin'deki dosya listesine geri ver. */
function hide(restoreFocus = false) {
  if (!win || !win.isVisible()) return;
  log(restoreFocus ? 'kullanıcı kapattı' : 'kapatıldı (odak kaybı ya da başka programda açma)');
  shownAt = 0;
  helper?.stdin.write('CLOSED\n');
  if (restoreFocus && current?.fromExplorer) helper?.stdin.write('RESTORE\n');
  release();
  current = null;
  win.webContents.send('show', null); // video ve sesi durdurur
  win.hide();
}

async function openInDefault() {
  if (!current) return;
  if (isRunnable(current.path) && !confirmRun) {
    confirmRun = true;
    win.webContents.send('confirm-run');
    return;
  }
  const file = current.path;
  const error = await shell.openPath(file);
  if (error) win.webContents.send('error', `Açılamadı: ${error}`);
  else hide();
}

/* ---------- renderer istekleri ---------- */

const readers = {
  head: (file) => files.head(file),
  folder: files.folder,
  archive: files.archive,
  embedded: files.embeddedImage,
  convert: files.convertImage,
  doc: files.legacyDoc,
  msg: files.outlookMessage,
  codec: files.videoCodec,
  converted: async (file) => {
    const item = current;
    const target = path.join(TEMP, `${item.id}.mp4`);
    fs.mkdirSync(TEMP, { recursive: true });
    await files.convertMedia(file, target, item.abort.signal);
    item.converted = target;
    return true;
  },
  // Windows'ta Gezgin'in kullandığı küçük resim işleyicisi (yüklü programların eklentileri dahil).
  thumbnail: async (file) => {
    if (process.platform !== 'linux') {
      try {
        const image = await nativeImage.createThumbnailFromPath(file, { width: 1024, height: 1024 });
        if (!image.isEmpty()) return image.toPNG();
      } catch { /* işleyici yok */ }
    }
    return null;
  },
};

ipcMain.handle('read', (_event, kind, id) => {
  if (!current || current.id !== id || !Object.hasOwn(readers, kind)) throw new Error('Geçersiz istek');
  return readers[kind](current.path);
});
ipcMain.on('fit', (_event, id, size) => {
  if (!current || current.id !== id || loadSettings().size || win.isMaximized()) return;
  win.setBounds(windowBounds(currentArea(), null, size));
});
ipcMain.on('close', () => hide(true));
ipcMain.on('drawn', (_event, id) => {
  log('içerik çizildi');
  drawn.get(id)?.();
});
ipcMain.on('log', (_event, message) => log(String(message).slice(0, 200)));

/** `EV_BENCH=<klasör>`: her dosyanın çizilme süresini yazar ve çıkar. */
async function benchmark(dir) {
  await new Promise((resolve) => setTimeout(resolve, 3000)); // oturum açıldıktan sonraki boşta hali
  for (const round of ['ilk', 'tekrar']) {
    for (const name of fs.readdirSync(dir).sort()) {
      const started = process.hrtime.bigint();
      const done = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 20000);
        drawn.set(nextId, () => { clearTimeout(timer); resolve(true); });
      });
      preview(path.join(dir, name));
      const ok = await done;
      const took = ok ? Math.round(Number(process.hrtime.bigint() - started) / 1e6) : 'zaman-asimi';
      // Sinyal yetmez: içeriğin gerçekten yüklendiği de denetlenir.
      const state = await win.webContents.executeJavaScript(`(() => {
        const q = (s) => document.querySelector('#view ' + s);
        const notice = document.getElementById('notice');
        const content = q('img') ? 'resim ' + q('img').naturalWidth
          : q('video') ? 'video ' + q('video').videoWidth + ' hazir=' + q('video').readyState
          : q('canvas') ? 'tuval ' + q('canvas').width
          : 'metin ' + document.getElementById('view').innerText.trim().slice(0, 40).replace(/\\s+/g, ' ');
        return content + (notice.hidden ? '' : ' UYARI: ' + notice.textContent);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
      const line = `BENCH ${round} ${name} ${took} acik=${win.isVisible()} | ${state}`;
      console.log(line);
      if (process.env.EV_BENCH_OUT) fs.appendFileSync(process.env.EV_BENCH_OUT, `${line}\n`);
      hide();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  app.quit();
}
ipcMain.on('open', openInDefault);
ipcMain.on('drop', (_event, file) => preview(file));

/* ---------- Windows yardımcısı ve tepsi ---------- */

function startHelper() {
  if (process.platform !== 'win32') return;
  const dir = app.isPackaged ? path.join(process.resourcesPath, 'helper') : path.join(__dirname, 'helper');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  helper = spawn(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'helper.ps1')],
    { windowsHide: true });
  readline.createInterface({ input: helper.stdout }).on('line', (line) => {
    if (line.startsWith('PREVIEW ')) {
      const file = Buffer.from(line.slice(8), 'base64').toString('utf8');
      // Açık olan dosya için ikinci Boşluk her durumda kapatır.
      if (win.isVisible() && current?.path === file) hide(true);
      else preview(file, true);
    } else if (line.startsWith('KEY ')) {
      log(`tuş (yardımcı): ${line.slice(4)}`);
      if (line === 'KEY close') hide(true);
      else if (line === 'KEY open') openInDefault();
    }
  });
  let errors = '';
  helper.stderr.on('data', (data) => { errors = (errors + data).slice(-2000); });
  helper.on('exit', (code) => {
    helper = null;
    if (!app.isQuitting) dialog.showErrorBox('Easy Viewing', `Boşluk tuşu yardımcısı durdu (kod ${code}).\n${errors}`);
  });
}

function createTray() {
  tray = new Tray(path.join(ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'tray.png'));
  tray.setToolTip('Easy Viewing: Gezgin\'de dosya seçip Boşluk tuşuna basın');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Dosya önizle…',
      click: async () => {
        const result = await dialog.showOpenDialog({ properties: ['openFile'] });
        if (!result.canceled) preview(result.filePaths[0]);
      },
    },
    {
      label: 'Windows ile başlat', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
    },
    { label: 'Tanılama günlüğünü göster', click: () => shell.showItemInFolder(logFile()) },
    { label: 'Önizleme boyutunu sıfırla', click: () => saveSettings({ size: null }) },
    { type: 'separator' },
    { label: 'Çıkış', click: () => app.quit() },
  ]));
}

// Geliştirmede ilk bayraksız argüman uygulama klasörüdür.
const fileArgument = (argv, cwd) => argv.slice(1).filter((a) => !a.startsWith('-')).slice(app.isPackaged ? 0 : 1)
  .map((a) => path.resolve(cwd, a)).find((a) => fs.existsSync(a));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, cwd) => {
    const file = fileArgument(argv, cwd);
    if (file) preview(file);
  });
  app.on('before-quit', () => { app.isQuitting = true; helper?.stdin.end(); release(); });
  app.on('quit', () => fs.rmSync(TEMP, { recursive: true, force: true }));
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => {
    startLog();
    app.on('child-process-gone', (_e, details) => log(`${details.type} süreci kapandı: ${details.reason}`));
    protocol.handle('ev', handle);
    // Önizlenen dosyalar ağa erişemez.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] },
      (_details, callback) => callback({ cancel: true }));
    createWindow();
    createTray();
    startHelper();
    const file = fileArgument(process.argv, process.cwd());
    if (file) win.webContents.once('did-finish-load', () => preview(file));
    if (process.env.EV_BENCH) win.webContents.once('did-finish-load', () => benchmark(process.env.EV_BENCH));
  });
}
