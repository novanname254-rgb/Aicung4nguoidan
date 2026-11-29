/**
 * Bong bóng chat trợ lý AI (kiểu "chat head" trên điện thoại).
 * - Nút tròn nổi (logo trái tim LifeCare), kéo thả được, thả ra tự bám mép trái / phải; vị trí được nhớ trên máy.
 * - Bấm: khung chat bung ra từ chỗ bong bóng. Bấm ra ngoài, nút "—" hoặc Esc: thu nhỏ lại thành bong bóng.
 * - AI trả lời lúc khung chat đang thu nhỏ: bong bóng hiện chấm báo.
 * Mở / đóng khung chat vẫn là thêm / bỏ class "active" trên #aiChatDrawer (app.js), nên mọi tính năng cũ giữ nguyên.
 */
(() => {
  const SIZE = 56;
  const EDGE = 12;
  const KEY = 'lifecare_ai_bubble';
  const DRAG_PX = 6;

  let bubble, drawer, backdrop, badge;
  let pos = { side: 'right', y: null }; // y: khoảng cách từ đỉnh (px); null = mặc định gần đáy
  let drag = null;
  let suppressClick = false;
  let ready = false;

  const isMobile = () => window.matchMedia('(max-width: 768px)').matches;
  const bottomReserve = () => {
    const nav = document.getElementById('bottomNav');
    return nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().height : 0;
  };
  const topReserve = () => {
    const head = document.querySelector('.top-header');
    return head ? head.getBoundingClientRect().height : 0;
  };
  const clampY = y => {
    const min = topReserve() + EDGE;
    const max = window.innerHeight - bottomReserve() - SIZE - EDGE - 4;
    return Math.max(min, Math.min(max, y));
  };

  function load() {
    try { pos = { ...pos, ...(JSON.parse(localStorage.getItem(KEY) || '{}') || {}) }; } catch (e) { /* bỏ qua */ }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(pos)); } catch (e) { /* bỏ qua */ }
  }

  function place(animate = true) {
    const y = clampY(pos.y == null ? window.innerHeight - bottomReserve() - SIZE - (isMobile() ? 18 : 28) : pos.y);
    const x = pos.side === 'left' ? EDGE : window.innerWidth - SIZE - EDGE;
    bubble.classList.toggle('no-anim', !animate);
    bubble.style.left = `${x}px`;
    bubble.style.top = `${y}px`;
  }

  // ------------------------------------------------------------ kéo thả
  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const r = bubble.getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false };
    bubble.setPointerCapture?.(e.pointerId);
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < DRAG_PX) return;
    drag.moved = true;
    bubble.classList.add('dragging', 'no-anim');
    const x = Math.max(0, Math.min(window.innerWidth - SIZE, e.clientX - drag.ox));
    const y = Math.max(0, Math.min(window.innerHeight - SIZE, e.clientY - drag.oy));
    bubble.style.left = `${x}px`;
    bubble.style.top = `${y}px`;
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    bubble.classList.remove('dragging');
    if (!moved) return;
    suppressClick = true; // thả sau khi kéo: không tính là bấm mở
    setTimeout(() => { suppressClick = false; }, 0);
    const r = bubble.getBoundingClientRect();
    pos = { side: r.left + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right', y: clampY(r.top) };
    save();
    requestAnimationFrame(() => place(true)); // trượt về mép gần nhất
  }

  // ------------------------------------------------------------ mở / thu nhỏ
  const isOpen = () => drawer.classList.contains('active');
  const close = () => drawer.classList.remove('active');

  let lastOpen = null;
  function syncOpen() {
    const open = isOpen();
    if (open === lastOpen) return; // chỉ xử lý khi đổi trạng thái (bản thân hàm này cũng đổi class "pop-in")
    lastOpen = open;
    bubble.classList.toggle('is-hidden', open);
    bubble.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (open) {
      badge.hidden = true;
      // khung chat bung ra từ chỗ bong bóng
      const b = bubble.getBoundingClientRect();
      const d = drawer.getBoundingClientRect();
      drawer.style.setProperty('--origin-x', `${b.left + SIZE / 2 - d.left}px`);
      drawer.style.setProperty('--origin-y', `${b.top + SIZE / 2 - d.top}px`);
      drawer.classList.remove('pop-in');
      void drawer.offsetWidth; // chạy lại hiệu ứng
      drawer.classList.add('pop-in');
      if (!window.matchMedia('(hover: none)').matches) setTimeout(() => document.getElementById('aiChatInput')?.focus({ preventScroll: true }), 220);
    } else if (ready) {
      bubble.classList.remove('pop');
      void bubble.offsetWidth;
      bubble.classList.add('pop');
    }
  }

  function init() {
    bubble = document.getElementById('openAiDrawerBtn');
    drawer = document.getElementById('aiChatDrawer');
    backdrop = document.getElementById('aiBackdrop');
    badge = document.getElementById('aiBubbleBadge');
    if (!bubble || !drawer || !backdrop) return;
    load();
    place(false);

    bubble.addEventListener('pointerdown', onDown);
    bubble.addEventListener('pointermove', onMove);
    bubble.addEventListener('pointerup', onUp);
    bubble.addEventListener('pointercancel', onUp);
    // vừa kéo xong: chặn cú "click" trước khi tới nút (app.js mở khung chat khi click)
    document.addEventListener('click', e => {
      if (suppressClick && bubble.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
    }, true);

    backdrop.addEventListener('click', close);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isOpen() && !document.querySelector('.modal-overlay.active')) { close(); bubble.focus(); }
    });
    window.addEventListener('resize', () => place(false));

    new MutationObserver(syncOpen).observe(drawer, { attributes: true, attributeFilter: ['class'] });
    // AI trả lời khi khung chat đang thu nhỏ: chấm báo trên bong bóng
    const msgs = document.getElementById('aiChatMessages');
    if (msgs) new MutationObserver(list => {
      if (isOpen()) return;
      const fresh = list.some(m => [...m.addedNodes].some(n => n.classList && n.classList.contains('chat-msg') && n.classList.contains('assistant')));
      if (fresh) badge.hidden = false;
    }).observe(msgs, { childList: true });
    syncOpen();
    ready = true;
  }

  document.addEventListener('DOMContentLoaded', init);
})();
