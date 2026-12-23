import { typeOf, looksLikeText, decodeText, rtfToText } from './types.js';

const TEXT = new Set(('txt log ini cfg conf json jsonld xml yaml yml toml js mjs cjs jsx ts tsx css scss less py rb php go rs java kt swift c h cpp hpp cc cs m mm ' +
  'sh zsh bat cmd ps1 psm1 sql lua r pl dart scala asm vb pas vue svelte srt ass ssa vtt sub m3u m3u8 pls reg inf plist env gitignore tex bib lock gradle').split(' '));
// Chromium'un hiç açamadığı kaplar: beklemeden dönüştürülür.
const CONVERT_MEDIA = new Set('avi wmv asf flv f4v mpg mpeg vob rm rmvb divx mxf dv nsv wma ac3 eac3 dts amr ape mka mpc wv tta au ra'.split(' '));
const MAX_PARSE = 80 * 1024 * 1024; // bundan büyük belgeler ayrıştırılmaz

function el(tag, attrs = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attrs);
  node.append(...children);
  return node;
}

/** Dosyayı `root` içine çizer; temizleme fonksiyonu döndürür. */
export function show(info, root, notice, meta) {
  const cleanups = [];
  let dead = false;
  const page = (className) => {
    const node = el('div', { className: `page ${className || ''}` });
    if (!dead) root.replaceChildren(node);
    return node;
  };
  const url = `ev://app/file/${info.id}/${encodeURIComponent(info.name)}`;
  const ctx = {
    info, url, page, notice,
    meta: (text) => !dead && meta(text),
    onCleanup: (fn) => (dead ? fn() : cleanups.push(fn)),
    read: (kind) => window.ev.read(kind, info.id),
    fit: (width, height) => !dead && window.ev.fit(info.id, { width, height }),
    bytes: async () => {
      if (info.size > MAX_PARSE) throw new Error('Dosya bu önizleme için çok büyük');
      return new Uint8Array(await (await fetch(url)).arrayBuffer());
    },
  };

  page('center').append(el('span', { className: 'muted', textContent: 'Yükleniyor…' }));
  render(ctx).catch((error) => {
    console.warn(error.stack || error);
    return fallback(ctx, error);
  }).catch((error) => notice(String(error.message || error)))
    // İki kare sonra içerik ekrana çizilmiştir (hız ölçümü için).
    .then(() => requestAnimationFrame(() => requestAnimationFrame(() => !dead && window.ev.drawn(info.id))));

  return () => {
    dead = true;
    cleanups.forEach((fn) => fn());
  };
}

async function render(ctx) {
  const { info } = ctx;
  if (info.web) {
    // Sayfanın kendisi ana süreçte bu alanın üstüne açılır.
    ctx.page('center').append(el('span', { className: 'muted', textContent: info.web }));
    return undefined;
  }
  if (info.isFolder) return list(ctx, await ctx.read('folder'));
  const viewer = viewers[typeOf(info.ext)];
  if (viewer) return viewer(ctx);
  // Kod ve düz metin: küçük resim aramadan doğrudan göster.
  if (TEXT.has(info.ext)) {
    const bytes = await ctx.read('head');
    if (looksLikeText(bytes)) return textViewer(ctx, bytes);
  }
  return fallback(ctx);
}

function list(ctx, names) {
  ctx.page().append(el('ul', { className: 'list' }, ...names.map((n) => el('li', { textContent: n }))));
}

/** Resim blob'unu gösterir ve pencereyi ona göre boyutlandırır. */
function picture(ctx, source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.page('center').append(img);
      ctx.fit(img.naturalWidth || 800, img.naturalHeight || 600);
      resolve();
    };
    img.onerror = () => reject(new Error('Resim açılamadı'));
    if (typeof source === 'string') img.src = source;
    else {
      img.src = URL.createObjectURL(new Blob([source]));
      ctx.onCleanup(() => URL.revokeObjectURL(img.src));
    }
  });
}

function canvasPicture(ctx, canvas) {
  ctx.page('center').append(canvas);
  ctx.fit(canvas.width, canvas.height);
}

function pixels(ctx, rgba, width, height) {
  const canvas = el('canvas', { width, height });
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, width * height * 4), width, height), 0, 0);
  canvasPicture(ctx, canvas);
}

function textPage(ctx, text, language) {
  const pre = el('pre', { className: 'text', textContent: text });
  ctx.page().append(pre);
  return pre;
}

async function textViewer(ctx, bytes) {
  const truncated = ctx.info.size > bytes.length;
  const text = decodeText(bytes) + (truncated ? '\n\n… (dosyanın devamı gösterilmiyor)' : '');
  const pre = textPage(ctx, text);
  if (text.length > 60000) return; // büyük dosyada renklendirme arayüzü bekletir
  setTimeout(async () => {
    const { default: hljs } = await import('highlight.js/lib/common');
    if (pre.isConnected && hljs.getLanguage(ctx.info.ext)) pre.innerHTML = hljs.highlight(text, { language: ctx.info.ext }).value;
  }, 30);
}

/** Özel görüntüleyicisi olmayan ya da açılamayan her dosya için. */
async function fallback(ctx, error) {
  if (error) ctx.notice(`Tam önizleme yapılamadı: ${error.message || error}`);
  const image = await ctx.read('thumbnail').catch(() => null)
    || (typeOf(ctx.info.ext) === 'project' ? await ctx.read('embedded').catch(() => null) : null);
  if (image) return picture(ctx, image);
  const bytes = await ctx.read('head');
  if (bytes.length && looksLikeText(bytes)) return textViewer(ctx, bytes);
  const hex = [];
  for (let i = 0; i < Math.min(bytes.length, 512); i += 16) {
    const row = [...bytes.subarray(i, i + 16)];
    hex.push(`${i.toString(16).padStart(6, '0')}  ${row.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((b) => (b > 31 && b < 127 ? String.fromCharCode(b) : '.')).join('')}`);
  }
  textPage(ctx, `.${ctx.info.ext || '?'} dosyasının içeriği önizlenemiyor. Varsayılan programda açmak için O tuşuna basın.\n\n${hex.join('\n')}`);
}

const MAX_CONVERT = 500 * 1024 * 1024; // daha büyük dosyalar yalnızca akış olarak dönüştürülür

function media(ctx, tag) {
  return new Promise((resolve) => {
    let converted = false;
    let alive = true;
    const player = el(tag, { controls: true, autoplay: true });

    // Hemen akış olarak oynatır; tam kopya hazır olunca ileri sarılabilsin diye ona geçer.
    const convert = async (reason) => {
      converted = true;
      player.src = `ev://app/transcode/${ctx.info.id}/${tag}`;
      const codec = await ctx.read('codec').catch(() => null);
      if (!alive) return;
      ctx.meta([codec, reason].filter(Boolean).join(', ') || 'dönüştürüldü');
      if (ctx.info.size > MAX_CONVERT) {
        ctx.notice('Büyük dosya dönüştürülerek oynatılıyor; ileri sarma sınırlı.');
        return;
      }
      await ctx.read('converted');
      if (!alive) return;
      const { currentTime, paused, ended, volume, muted } = player;
      player.src = `ev://app/converted/${ctx.info.id}`;
      player.addEventListener('loadedmetadata', () => {
        player.currentTime = ended ? 0 : currentTime;
        Object.assign(player, { volume, muted });
        if (paused && !ended) player.pause();
      }, { once: true });
    };
    const start = (reason) => convert(reason).catch((error) => alive && console.warn(error.message));

    player.onloadedmetadata = () => {
      if (player.videoWidth) ctx.fit(player.videoWidth, player.videoHeight);
      resolve();
      // Bazı codec'lerde hata gelmez, yalnızca ses oynar ve ekran siyah kalır.
      if (tag === 'video' && !converted && !player.videoWidth) {
        ctx.read('codec').then((codec) => { if (alive && codec && !converted) start('görüntü açılamadı'); }).catch(() => {});
      }
    };
    player.onerror = () => {
      if (!converted) {
        start(`hata ${player.error?.code ?? '?'}`);
        return;
      }
      alive = false;
      fallback(ctx, new Error('Bu ses/video çözülemedi')).then(resolve);
    };
    ctx.onCleanup(() => {
      alive = false;
      player.onerror = null;
      player.pause();
      player.removeAttribute('src');
      player.load();
    });
    ctx.page('center').append(player);
    if (CONVERT_MEDIA.has(ctx.info.ext)) start();
    else player.src = ctx.url;
  });
}

async function pdf(ctx) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = 'ev://app/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({
    url: ctx.url, cMapUrl: 'ev://app/cmaps/', cMapPacked: true,
    standardFontDataUrl: 'ev://app/standard_fonts/', wasmUrl: 'ev://app/wasm/',
  });
  ctx.onCleanup(() => task.destroy());
  const doc = await task.promise;
  const holder = ctx.page('pdf');
  const ratio = Math.min(devicePixelRatio, 2);
  const width = Math.max(holder.clientWidth, 600) - 24;
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  let quality = 1;
  const draw = async (canvas) => {
    const sharpness = quality;
    const page = await doc.getPage(Number(canvas.dataset.page));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, width / base.width) * ratio * sharpness });
    // Ayrı tuvale çizilir: eski görüntü yenisi hazır olana kadar kalır.
    const buffer = el('canvas', { width: viewport.width, height: viewport.height });
    await page.render({ canvas: buffer, viewport }).promise;
    if (sharpness !== quality) return;
    canvas.width = buffer.width;
    canvas.height = buffer.height;
    canvas.style.width = `${buffer.width / ratio / sharpness}px`;
    canvas.style.height = 'auto';
    canvas.getContext('2d').drawImage(buffer, 0, 0);
  };
  // Sayfalar kaydırdıkça çizilir; açılış süresi sayfa sayısından bağımsız kalır.
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      draw(target).catch((error) => console.warn(error.message));
    }
  }, { root: holder, rootMargin: '600px' });
  ctx.onCleanup(() => observer.disconnect());
  const canvases = [];
  for (let n = 1; n <= Math.min(doc.numPages, 500); n++) {
    const canvas = el('canvas');
    canvas.dataset.page = n;
    canvas.style.width = `${Math.min(width, first.width * 2)}px`;
    canvas.style.height = `${Math.min(width, first.width * 2) * (first.height / first.width)}px`;
    canvases.push(canvas);
    holder.append(canvas);
  }
  await draw(canvases[0]);
  canvases.slice(1).forEach((canvas) => observer.observe(canvas));
  let pending;
  holder.addEventListener('zoomed', (event) => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      const next = Math.max(1, Math.min(3, event.detail));
      if (next === quality) return;
      quality = next;
      canvases.forEach((canvas) => { observer.unobserve(canvas); observer.observe(canvas); });
    }, 200);
  });
  ctx.onCleanup(() => clearTimeout(pending));
  if (doc.numPages > canvases.length) ctx.notice(`İlk ${canvases.length} sayfa gösteriliyor (toplam ${doc.numPages}).`);
}

async function sheet(ctx) {
  const XLSX = await import('xlsx');
  const data = await ctx.bytes();
  const text = ['csv', 'tsv', 'prn'].includes(ctx.info.ext);
  const book = XLSX.read(text ? decodeText(data) : data, { type: text ? 'string' : 'array', sheetRows: 1000 });
  const holder = ctx.page('paper');
  const tabs = el('div', { className: 'tabs' });
  const body = el('div');
  const open = (name, button) => {
    const rows = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false, defval: '' });
    // innerHTML kullanılmaz: hücre içeriği güvenilmez.
    body.replaceChildren(el('table', {}, ...rows.map((row) => el('tr', {}, ...row.slice(0, 100).map((v) => el('td', { textContent: v }))))));
    for (const b of tabs.children) b.classList.toggle('on', b === button);
  };
  for (const name of book.SheetNames) {
    const button = el('button', { textContent: name });
    button.onclick = () => open(name, button);
    tabs.append(button);
  }
  holder.append(tabs, body);
  open(book.SheetNames[0], tabs.firstChild);
}

const xmlDoc = (text) => new DOMParser().parseFromString(text, 'application/xml');

async function slides(ctx) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await ctx.bytes());
  const number = (name) => Number(/slide(\d+)\.xml$/.exec(name)[1]);
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => number(a) - number(b));
  if (!names.length) throw new Error('Slayt bulunamadı');
  const holder = ctx.page('paper');
  for (const name of names) {
    const card = el('section', { className: 'slide' }, el('small', { textContent: `Slayt ${number(name)}` }));
    const xml = xmlDoc(await zip.file(name).async('string'));
    for (const paragraph of xml.getElementsByTagName('a:p')) {
      const line = [...paragraph.getElementsByTagName('a:t')].map((t) => t.textContent).join('');
      if (line) card.append(el('p', { textContent: line }));
    }
    const rels = zip.file(name.replace('slides/', 'slides/_rels/') + '.rels');
    if (rels) {
      for (const rel of xmlDoc(await rels.async('string')).getElementsByTagName('Relationship')) {
        const target = rel.getAttribute('Target');
        const image = /\.(png|jpe?g|gif|bmp)$/i.test(target) && zip.file(target.replace('..', 'ppt'));
        if (!image) continue;
        const src = URL.createObjectURL(await image.async('blob'));
        ctx.onCleanup(() => URL.revokeObjectURL(src));
        card.append(el('img', { src }));
      }
    }
    holder.append(card);
  }
}

async function sanitized(ctx, html) {
  const { default: DOMPurify } = await import('dompurify');
  const holder = ctx.page('paper prose');
  holder.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form'] });
  holder.onclick = (e) => e.preventDefault();
}

function mail(ctx, m) {
  textPage(ctx, `Konu: ${m.subject || ''}\nKimden: ${m.from || ''}\nKime: ${m.to || ''}\n\n${m.text || ''}`);
}

const viewers = {
  image: async (ctx) => {
    if (ctx.info.ext !== 'svgz') return picture(ctx, ctx.url);
    const stream = new Blob([await ctx.bytes()]).stream().pipeThrough(new DecompressionStream('gzip'));
    return picture(ctx, new Blob([await new Response(stream).arrayBuffer()], { type: 'image/svg+xml' }));
  },
  tiff: async (ctx) => {
    if (ctx.info.size > MAX_PARSE) return picture(ctx, await ctx.read('convert'));
    const { default: UTIF } = await import('utif');
    const data = await ctx.bytes();
    const [first] = UTIF.decode(data);
    UTIF.decodeImage(data, first);
    pixels(ctx, UTIF.toRGBA8(first), first.width, first.height);
  },
  heic: async (ctx) => {
    const { default: libheif } = await import('libheif-js/wasm-bundle');
    const [image] = new libheif.HeifDecoder().decode(await ctx.bytes());
    if (!image) throw new Error('HEIC çözülemedi');
    const width = image.get_width();
    const height = image.get_height();
    const rgba = await new Promise((resolve, reject) => image.display(
      { data: new Uint8ClampedArray(width * height * 4), width, height },
      (result) => (result ? resolve(result.data) : reject(new Error('HEIC çözülemedi')))));
    pixels(ctx, rgba, width, height);
  },
  psd: async (ctx) => {
    // Büyük dosyalar belleğe alınmadan ana süreçte okunur.
    try {
      const result = await ctx.read('psd');
      return result.jpeg ? await picture(ctx, result.jpeg) : pixels(ctx, result.data, result.width, result.height);
    } catch (error) {
      if (ctx.info.size > MAX_PARSE) throw error;
      console.warn(error.message);
    }
    const agPsd = await import('ag-psd');
    const readPsd = agPsd.readPsd || agPsd.default.readPsd;
    const psd = readPsd(await ctx.bytes(), { skipLayerImageData: true, skipThumbnail: true });
    if (!psd.canvas) throw new Error('Birleşik görüntü yok');
    canvasPicture(ctx, psd.canvas);
  },
  convert: async (ctx) => picture(ctx, await ctx.read('convert')),
  raw: async (ctx) => {
    const image = await ctx.read('embedded').catch(() => null);
    return image ? picture(ctx, image) : fallback(ctx);
  },
  video: (ctx) => media(ctx, 'video'),
  audio: (ctx) => media(ctx, 'audio'),
  pdf,
  docx: async (ctx) => {
    const { renderAsync } = await import('docx-preview');
    const data = await ctx.bytes();
    const holder = ctx.page();
    await renderAsync(data, holder, undefined, { renderAltChunks: false });
    holder.onclick = (e) => e.preventDefault();
  },
  doc: async (ctx) => textPage(ctx, await ctx.read('doc')),
  sheet,
  slides,
  odf: async (ctx) => {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await ctx.bytes());
    const xml = xmlDoc(await zip.file('content.xml').async('string'));
    const lines = [...xml.querySelectorAll('*')].filter((n) => n.localName === 'p' || n.localName === 'h').map((n) => n.textContent);
    if (!lines.join('').trim()) return fallback(ctx);
    textPage(ctx, lines.join('\n'));
  },
  rtf: async (ctx) => textPage(ctx, rtfToText(new TextDecoder('latin1').decode(await ctx.bytes()))),
  eml: async (ctx) => {
    const { default: PostalMime } = await import('postal-mime');
    const m = await PostalMime.parse(await ctx.bytes());
    const address = (a) => (a ? [a.name, a.address].filter(Boolean).join(' ') : '');
    const text = m.text || new DOMParser().parseFromString(m.html || '', 'text/html').body.textContent;
    mail(ctx, { subject: m.subject, from: address(m.from), to: (m.to || []).map(address).join(', '), text });
  },
  msg: async (ctx) => mail(ctx, await ctx.read('msg')),
  markdown: async (ctx) => {
    const { marked } = await import('marked');
    await sanitized(ctx, marked.parse(decodeText(await ctx.bytes())));
  },
  html: async (ctx) => {
    // Boş sandbox: betik yok, uygulamaya erişim yok.
    const frame = el('iframe', { srcdoc: decodeText(await ctx.bytes()) });
    frame.setAttribute('sandbox', '');
    ctx.page().append(frame);
  },
  font: async (ctx) => {
    const family = `preview-${ctx.info.id}`;
    const face = new FontFace(family, await ctx.bytes());
    await face.load();
    document.fonts.add(face);
    ctx.onCleanup(() => document.fonts.delete(face));
    const holder = ctx.page('paper specimen');
    holder.style.fontFamily = family;
    for (const size of [48, 32, 20, 14]) {
      const p = el('p', { textContent: 'Pijamalı hasta yağız şoföre çabucak güvendi. ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ 0123456789' });
      p.style.fontSize = `${size}px`;
      holder.append(p);
    }
  },
  model: async (ctx) => (await import('./model.js')).showModel(ctx),
  cad: async (ctx) => (await import('./model.js')).showModel(ctx),
  archive: async (ctx) => list(ctx, await ctx.read('archive')),
  project: (ctx) => fallback(ctx),
};

/** İlk önizleme beklemesin diye sık kullanılan kütüphaneler boştayken yüklenir. */
export function warmUp() {
  // Video çözücü ilk kullanımda pencereyi karartıyor; açılışta gizli pencerede bir kez çalıştırılır.
  const video = el('video', { muted: true, src: 'ev://app/warmup.mp4' });
  video.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none';
  const done = () => { video.removeAttribute('src'); video.load(); video.remove(); };
  video.onended = done;
  video.onerror = done;
  document.body.append(video);
  video.play().catch((error) => console.warn(error.message));

  for (const load of [() => import('pdfjs-dist'), () => import('xlsx'), () => import('docx-preview'),
    () => import('highlight.js/lib/common'), () => import('jszip'), () => import('./model.js')]) {
    requestIdleCallback(() => load().catch((error) => console.warn(error.message)));
  }
}
