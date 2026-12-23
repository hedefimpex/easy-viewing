// Fare tekeriyle, imlecin altındaki noktayı yerinde tutarak yakınlaştırma.
const MIN_SCALE = 1; // resim/video: pencereye sığan boyut
const MAX_SCALE = 40;
const STEP = 1.2;

const factor = (event) => STEP ** (-event.deltaY / 100);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

export function enableZoom(view) {
  const states = new WeakMap(); // sayfa -> { scale, x, y }
  const stateOf = (page) => {
    if (!states.has(page)) states.set(page, { scale: 1, x: 0, y: 0 });
    return states.get(page);
  };
  // Resim, tuval ve video dönüştürülür; diğerleri belge sayılır.
  const mediaOf = (page) => (page?.classList.contains('center') ? page.querySelector(':scope > img, :scope > canvas, :scope > video') : null);

  const apply = (media, { scale, x, y }) => {
    media.style.transformOrigin = '0 0';
    media.style.transform = scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
    media.style.cursor = scale === 1 ? '' : 'grab';
  };

  function zoomMedia(page, media, event) {
    const state = stateOf(page);
    const scale = clamp(state.scale * factor(event), MIN_SCALE, MAX_SCALE);
    const box = page.getBoundingClientRect();
    // İmlecin, öğenin dönüştürülmemiş sol üst köşesine göre yeri.
    const px = event.clientX - box.left - media.offsetLeft;
    const py = event.clientY - box.top - media.offsetTop;
    const ratio = scale / state.scale;
    state.x = scale === 1 ? 0 : px - (px - state.x) * ratio;
    state.y = scale === 1 ? 0 : py - (py - state.y) * ratio;
    state.scale = scale;
    apply(media, state);
  }

  function zoomDocument(page, event) {
    const state = stateOf(page);
    const scale = clamp(state.scale * factor(event), 0.4, 8);
    // İmlecin altındaki öğe, yakınlaştırmadan sonra da aynı noktada kalacak şekilde kaydırılır.
    let anchor = document.elementFromPoint(event.clientX, event.clientY);
    if (!anchor || !page.contains(anchor) || anchor === page) anchor = page.firstElementChild;
    if (!anchor) return;
    const before = anchor.getBoundingClientRect();
    const fx = (event.clientX - before.left) / (before.width || 1);
    const fy = (event.clientY - before.top) / (before.height || 1);
    for (const child of page.children) child.style.zoom = scale;
    const after = anchor.getBoundingClientRect();
    page.scrollLeft += after.left + fx * after.width - event.clientX;
    page.scrollTop += after.top + fy * after.height - event.clientY;
    state.scale = scale;
    page.dispatchEvent(new CustomEvent('zoomed', { detail: scale }));
  }

  view.addEventListener('wheel', (event) => {
    const page = view.firstElementChild;
    if (!page || page.dataset.zoom === 'own') return; // 3B görüntüleyici kendisi yapar
    const media = mediaOf(page);
    if (!media && !event.ctrlKey) return; // belgelerde teker kaydırır
    event.preventDefault();
    if (media) zoomMedia(page, media, event);
    else zoomDocument(page, event);
  }, { passive: false });

  // Yakınlaştırılmış resmi sürükleyerek gezdirme.
  view.addEventListener('pointerdown', (event) => {
    const page = view.firstElementChild;
    const media = mediaOf(page);
    if (!media || event.button !== 0 || event.target !== media || stateOf(page).scale === 1) return;
    // Videonun alt kısmındaki oynatma çubuğu sürüklemeye karışmasın.
    if (media.tagName === 'VIDEO' && event.offsetY > media.clientHeight - 60) return;
    event.preventDefault();
    const state = stateOf(page);
    let { clientX, clientY } = event;
    media.setPointerCapture(event.pointerId);
    const move = (e) => {
      state.x += e.clientX - clientX;
      state.y += e.clientY - clientY;
      ({ clientX, clientY } = e);
      apply(media, state);
    };
    const end = () => {
      media.removeEventListener('pointermove', move);
      media.removeEventListener('lostpointercapture', end);
    };
    media.addEventListener('pointermove', move);
    media.addEventListener('lostpointercapture', end);
  });

  const reset = () => {
    const page = view.firstElementChild;
    const media = mediaOf(page);
    if (!media) return;
    states.delete(page);
    apply(media, stateOf(page));
  };
  view.addEventListener('dblclick', reset);
  new ResizeObserver(reset).observe(view);
}
