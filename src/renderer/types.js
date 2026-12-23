const set = (list) => new Set(list.split(' '));

export const TYPES = {
  image: set('jpg jpeg jpe jfif png apng gif webp avif bmp dib ico cur svg svgz'),
  tiff: set('tif tiff'),
  heic: set('heic heif'),
  psd: set('psd psb pdd'),
  convert: set('tga vda icb vst exr hdr dds jp2 j2k j2c jpf jpx pcx pbm pgm ppm pnm pam pfm dpx sgi rgb bw xbm xpm pxr'),
  raw: set('dng cr2 cr3 crw nef nrw arw srf sr2 raf orf rw2 pef srw 3fr fff iiq x3f mrw dcr kdc erf mef mos rwl'),
  video: set('mp4 m4v mov mkv webm avi wmv asf flv f4v mpg mpeg vob ts mts m2ts 3gp 3g2 ogv ogm mxf dv rm rmvb divx nsv nut'),
  audio: set('mp3 aac m4a m4b m4r flac wav aif aiff aifc ogg oga opus wma ac3 eac3 dts amr ape mka mpc wv tta au ra caf'),
  pdf: set('pdf ai ait'),
  docx: set('docx docm dotx dotm'),
  doc: set('doc dot'),
  sheet: set('xlsx xlsm xlsb xls xltx xltm xlt xlam xla ods csv tsv dif slk dbf prn'),
  slides: set('pptx pptm ppsx ppsm potx potm'),
  odf: set('odt odp odg'),
  rtf: set('rtf'),
  eml: set('eml'),
  msg: set('msg oft'),
  markdown: set('md markdown'),
  html: set('html htm xhtml'),
  font: set('ttf otf woff woff2'),
  model: set('obj fbx gltf glb stl ply dae 3ds 3mf wrl vrml usd usda usdc usdz amf kmz'),
  cad: set('stp step igs iges brep'),
  archive: set('zip zipx jar war rar 7z tar gz tgz bz2 tbz2 xz txz zst iso cab lzh lha cpio apk aab xapk ipa msix appx vsix nupkg whl crx xpi deb'),
  project: set('kra ora sketch procreate xmind fig pages numbers key xd afdesign afphoto afpub blend max indd cdr aep skp sldprt sldasm'),
};

export function typeOf(ext) {
  return Object.keys(TYPES).find((type) => TYPES[type].has(ext)) || null;
}

/** İkili dosyayı düz metinden ayırır. */
export function looksLikeText(bytes) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) return true;
  const sample = bytes.subarray(0, 8192);
  let control = 0;
  for (const b of sample) {
    if (b === 0) return false;
    if (b < 32 && b !== 9 && b !== 10 && b !== 12 && b !== 13 && b !== 27) control++;
  }
  return control <= sample.length * 0.02;
}

export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
  } catch {
    return new TextDecoder('windows-1254').decode(bytes); // eski Türkçe dosyalar
  }
}

export function rtfToText(rtf) {
  const cp = new TextDecoder('windows-1254');
  let out = '';
  let skip = 0; // yok sayılan grubun derinliği
  let depth = 0;
  const token = /\\'([0-9a-f]{2})|\\u(-?\d+) ?\??|\\([a-z]+)(-?\d+)? ?|\\(\*)|\\([\\{}])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (const [, hex, uni, word, , star, literal, brace, text] of rtf.matchAll(token)) {
    if (brace === '{') depth++;
    else if (brace === '}') { if (skip === depth) skip = 0; depth--; }
    else if (skip) continue;
    else if (star || /^(fonttbl|colortbl|stylesheet|info|pict|themedata|datastore)$/.test(word || '')) skip = depth;
    else if (word === 'par' || word === 'line') out += '\n';
    else if (word === 'tab') out += '\t';
    else if (hex) out += cp.decode(new Uint8Array([parseInt(hex, 16)]));
    else if (uni) out += String.fromCharCode((Number(uni) + 65536) % 65536);
    else if (literal) out += literal;
    else if (text) out += text;
  }
  return out;
}
