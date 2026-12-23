// Electron'a bağlı olmayan, test edilebilir yardımcılar.
'use strict';
const path = require('path');

const MIN = { width: 360, height: 240 };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

/** Pencereyi monitörün çalışma alanına göre boyutlandırıp ortalar. */
function windowBounds(area, saved, natural) {
  const max = { width: Math.round(area.width * 0.95), height: Math.round(area.height * 0.95) };
  let width = area.width * 0.6;
  let height = area.height * 0.75;
  if (saved) {
    ({ width, height } = saved);
  } else if (natural && natural.width > 0 && natural.height > 0) {
    // Resim ve video: en-boy oranını koru, 1:1'den fazla büyütme.
    const scale = Math.min(1, (area.width * 0.7) / natural.width, (area.height * 0.8) / natural.height);
    width = natural.width * scale;
    height = natural.height * scale + 40; // başlık çubuğu
  }
  width = Math.round(clamp(width, Math.min(MIN.width, max.width), max.width));
  height = Math.round(clamp(height, Math.min(MIN.height, max.height), max.height));
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width,
    height,
  };
}

// "Varsayılan programda açmak" bu türlerde dosyayı çalıştırmak demektir.
const RUNNABLE = new Set(('exe com scr pif msi msp msix msixbundle appx appxbundle appinstaller application ' +
  'appref-ms bat cmd ps1 psm1 vbs vbe js jse wsf wsh hta reg lnk url scf jar msc cpl gadget inf ' +
  'py pyw rb pl sh settingcontent-ms library-ms search-ms diagcab chm').split(' '));

const extensionOf = (file) => path.extname(file).slice(1).toLowerCase();
const isRunnable = (file) => RUNNABLE.has(extensionOf(file));

/** Bir dosyanın içindeki en büyük gömülü JPEG'i bulur (kamera RAW önizlemeleri). */
function largestJpeg(buf) {
  let best = null;
  let bestArea = 0;
  for (let at = buf.indexOf('\xff\xd8\xff', 0, 'latin1'); at !== -1; at = buf.indexOf('\xff\xd8\xff', at + 2, 'latin1')) {
    const found = parseJpeg(buf, at);
    if (found && found.area > bestArea) {
      bestArea = found.area;
      best = buf.subarray(at, found.end);
    }
  }
  return best;
}

function parseJpeg(buf, start) {
  let i = start + 2;
  let area = 0;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i++; continue; }
    const length = buf.readUInt16BE(i + 2);
    // Yalnızca tarayıcının çözebildiği türler; kayıpsız (C3) RAW verisi atlanır.
    if (marker >= 0xc0 && marker <= 0xc2 && i + 9 <= buf.length) {
      area = buf.readUInt16BE(i + 5) * buf.readUInt16BE(i + 7);
    } else if (marker === 0xc3) {
      return null;
    }
    i += 2 + length;
    if (marker === 0xda) {
      const end = buf.indexOf('\xff\xd9', i, 'latin1');
      return end === -1 || !area ? null : { area, end: end + 2 };
    }
  }
  return null;
}

/** İnternet kısayolunun (.url) ya da .lnk hedefinin web adresi; yalnızca http(s). */
function webAddress(text) {
  const found = /https?:\/\/[^\s"'<>\0]+/i.exec(text || '');
  if (!found) return null;
  try {
    return new URL(found[0]).href;
  } catch {
    return null;
  }
}

function urlFileAddress(content) {
  const line = /^\s*URL\s*=\s*(.+?)\s*$/im.exec(content);
  return line && /^https?:\/\//i.test(line[1]) ? webAddress(line[1]) : null;
}

/** Uygulama ve Electron adları çıkarılmış, sıradan Chrome kimliği. */
function browserIdentity(userAgent) {
  const known = /^(Mozilla|AppleWebKit|Chrome|Safari)\//;
  return userAgent
    .replace(/\(KHTML, like Gecko\)(.*?)(?=Chrome\/)/, '(KHTML, like Gecko) ')
    .split(' ').filter((part) => !part.includes('/') || known.test(part)).join(' ')
    .replace(/Chrome\/(\d+)[\d.]*/, 'Chrome/$1.0.0.0');
}

/** Adres çubuksuz "uygulama penceresi" açabilen (Chromium tabanlı) tarayıcıysa yolu, değilse null. */
function appModeBrowser(exe) {
  const name = String(exe || '').split(/[\\/]/).pop().toLowerCase();
  return /^(chrome|msedge|brave|vivaldi|opera|launcher|browser)\.exe$/.test(name) ? exe : null;
}

module.exports = { appModeBrowser, browserIdentity, webAddress, urlFileAddress, windowBounds, isRunnable, extensionOf, largestJpeg };
