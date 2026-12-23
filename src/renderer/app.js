import { show, warmUp } from './viewers.js';
import { enableZoom } from './zoom.js';

warmUp();
enableZoom(document.getElementById('view'));

const $ = (id) => document.getElementById(id);
let dispose = null;

const formatSize = (n) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
};

function notice(message) {
  $('notice').textContent = message || '';
  $('notice').hidden = !message;
}

window.ev.onShow((info) => {
  dispose?.();
  dispose = null;
  notice();
  $('view').replaceChildren();
  if (!info) return;
  window.ev.log(`arayüz isteği aldı, görünürlük: ${document.visibilityState}`);
  requestAnimationFrame(() => window.ev.log('ilk kare çizildi'));
  $('name').textContent = info.name;
  $('meta').textContent = info.isFolder
    ? 'Klasör'
    : `${formatSize(info.size)} · ${new Date(info.modified).toLocaleString('tr-TR')}`;
  const base = $('meta').textContent;
  dispose = show(info, $('view'), notice, (text) => { $('meta').textContent = `${base} · ${text}`; });
});
window.ev.onConfirmRun(() => notice('Bu dosya açılırsa ÇALIŞTIRILIR. Devam etmek için O tuşuna bir kez daha basın.'));
window.ev.onError(notice);

window.ev.onPinned(() => {
  $('pin').setAttribute('aria-pressed', 'true');
  $('pin').title = 'Pini kaldır ve kapat';
  $('close').title = 'Kapat';
});
$('pin').onclick = () => window.ev.pin();
$('close').onclick = () => window.ev.close();
$('open').onclick = () => window.ev.open();
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) window.ev.drop(e.dataTransfer.files[0]);
});
