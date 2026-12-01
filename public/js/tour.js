/**
 * Tour hướng dẫn: tô sáng từng chỗ trên màn hình và giải thích nó dùng để làm gì
 * (nút Tạo lịch trình, bong bóng trợ lý AI, các mục điều hướng, chuông, menu tài khoản...).
 * - Tự chạy một lần cho mỗi tài khoản trên máy này (sau phần hướng dẫn người mới, khi không có màn hình nào che).
 * - Xem lại bất cứ lúc nào: menu tài khoản → "Hướng dẫn sử dụng" (hoặc mục "Hướng dẫn" ở thanh bên trên máy tính).
 */
const Tour = (() => {
  const isMobile = () => window.matchMedia('(max-width: 768px)').matches;
  const nav = key => (isMobile() ? `.bottom-nav [data-nav="${key}"]` : `.sidebar [data-nav="${key}"]`);

  // target: hàm trả về CSS selector (tuỳ điện thoại / máy tính); không có target = thẻ giữa màn hình
  const STEPS = [
    { title: ['Chào mừng đến LifeCare 👋', 'Welcome to LifeCare 👋'],
      text: ['Mình chỉ nhanh các chỗ quan trọng, chưa tới 1 phút. Bấm "Tiếp" để đi tiếp, hoặc "Bỏ qua tất cả" nếu đã quen.', 'A quick tour of the key places, under a minute. Press “Next”, or “Skip all” if you know your way around.'] },
    { target: () => '#btnCreateSchedule', view: 'dashboard', // trang Thời gian biểu có nút riêng nên ẩn nút này
      title: ['Tạo lịch trình', 'Create schedule'],
      text: ['Bấm đây khi có mục tiêu mới (VD: ôn thi, học tiếng Anh). AI hỏi vài câu rồi xếp lịch vào giờ trống của bạn. Bạn xem bản nháp trước khi lưu.', 'Use this for a new goal (e.g. exams, English). The AI asks a few questions, then fits a plan into your free time. You review the draft before saving.'] },
    { target: () => '#openAiDrawerBtn',
      title: ['Trợ lý AI', 'AI assistant'],
      text: ['Bong bóng trái tim này là trợ lý AI. Bấm để hỏi bất cứ điều gì hoặc nhờ thêm / dời / xoá việc. Kéo bong bóng sang chỗ khác nếu nó che màn hình; bấm ra ngoài để thu nhỏ.', 'This heart bubble is your AI assistant. Tap it to ask anything or to add, move or delete tasks. Drag it out of the way; tap outside to shrink it.'] },
    { target: () => nav('today'), view: 'dashboard',
      title: ['Hôm nay', 'Today'],
      text: ['Việc cần làm hôm nay, tiến độ, và tình trạng thân & tâm. Điểm danh 30 giây mỗi ngày để AI chỉnh lịch cho vừa sức.', 'Today’s tasks, progress and how you feel. A 30-second daily check-in lets the AI adjust your day.'] },
    { target: () => nav('calendar'),
      title: ['Lịch', 'Calendar'],
      text: ['Xem lịch theo tháng / tuần / ngày và thêm việc bằng tay. Tab "Thời gian biểu cố định" là giờ học, giờ ngủ… lặp lại mỗi tuần.', 'Month, week and day views, and manual tasks. The “Fixed timetable” tab holds weekly blocks like class and sleep.'] },
    { target: () => nav('goals'),
      title: ['Mục tiêu', 'Goals'],
      text: ['Các mục tiêu lớn, phần trăm đã làm và dự báo có kịp hạn không.', 'Your big goals, progress and whether you’re on track for the deadline.'] },
    { target: () => nav('health'),
      title: ['Sức khoẻ', 'Health'],
      text: ['Ghi giấc ngủ, vận động, nước uống (tab Thể chất) và cảm xúc, nhật ký (tab Tinh thần).', 'Log sleep, exercise and water (Body tab) and mood and journal (Mind tab).'] },
    { target: () => nav('review'),
      title: ['Báo cáo', 'Reports'],
      text: ['Tổng quan tuần và dòng thời gian từng ngày, để nhìn lại mình đã làm được gì.', 'A weekly overview and a day-by-day timeline to look back on.'] },
    { target: () => '#notifBellBtn',
      title: ['Nhắc việc', 'Reminders'],
      text: ['Chọn việc hôm nay cần nhắc. Vào Cài đặt để bật "Nhắc cả khi đã tắt app".', 'Pick which of today’s tasks to be reminded about. Turn on “Remind me when closed” in Settings.'] },
    { target: () => '#userMenuBtn',
      title: ['Tài khoản & tuỳ chọn', 'Account & options'],
      text: ['Đổi ngôn ngữ, giao diện sáng / tối, vào Cài đặt, đăng xuất. Muốn xem lại hướng dẫn này: bấm đây → "Hướng dẫn sử dụng".', 'Language, light/dark theme, Settings and sign out. To see this tour again: tap here → “How to use”.'] }
  ];

  let i = 0, root = null, spot = null, card = null, onEnd = null;
  const lbl = pair => (AppState.language === 'en' ? pair[1] : pair[0]);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const key = () => `lifecare_tour_done.${AppState.user && AppState.user.is_guest ? 'guest' : (AppState.user && AppState.user.id) || 'anon'}`;
  const seen = () => { try { return localStorage.getItem(key()) === '1'; } catch (e) { return true; } };
  const markSeen = () => { try { localStorage.setItem(key(), '1'); } catch (e) { /* bỏ qua */ } };

  const visible = el => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]');
  };
  const targetOf = step => {
    if (!step.target) return null;
    const el = document.querySelector(step.target());
    return visible(el) ? el : null;
  };

  function start({ auto = false, onClose = null } = {}) {
    if (root) return;
    onEnd = onClose;
    if (typeof closeUserMenu === 'function') closeUserMenu();
    document.getElementById('aiChatDrawer')?.classList.remove('active');
    i = 0;
    root = document.createElement('div');
    root.className = 'tour-root';
    root.innerHTML = `<div class="tour-block"></div><div class="tour-spot" aria-hidden="true"></div>
      <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText" tabindex="-1"></div>`;
    document.body.appendChild(root);
    spot = root.querySelector('.tour-spot');
    card = root.querySelector('.tour-card');
    root.querySelector('.tour-block').addEventListener('click', () => go(1));
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    if (auto) markSeen();
    show();
  }

  function go(d) {
    const n = i + d;
    if (n < 0) return;
    if (n >= STEPS.length) return end();
    i = n;
    show();
  }

  function show() {
    const step = STEPS[i];
    if (step.view && AppState.activeView !== step.view && typeof navigateToView === 'function') navigateToView(step.view);
    // Mục không thấy trên màn hình này (VD đã ẩn): bỏ qua
    if (step.target && !targetOf(step)) {
      const el = document.querySelector(step.target());
      if (!el) return go(1);
    }
    const last = i === STEPS.length - 1;
    card.innerHTML = `
      <p class="tour-count">${i + 1}/${STEPS.length}</p>
      <h3 class="tour-title" id="tourTitle">${esc(lbl(step.title))}</h3>
      <p class="tour-text" id="tourText">${esc(lbl(step.text))}</p>
      <div class="tour-actions">
        <button type="button" class="tour-skip" data-t="skip">${esc(last ? '' : L('Bỏ qua tất cả', 'Skip all'))}</button>
        <span>
          ${i ? `<button type="button" class="btn btn-ghost" data-t="prev">${esc(L('Trước', 'Back'))}</button>` : ''}
          <button type="button" class="btn btn-primary" data-t="next">${esc(last ? L('Xong', 'Done') : L('Tiếp', 'Next'))}</button>
        </span>
      </div>`;
    card.querySelector('[data-t="skip"]').hidden = last;
    card.querySelector('[data-t="skip"]').addEventListener('click', end);
    card.querySelector('[data-t="prev"]')?.addEventListener('click', () => go(-1));
    card.querySelector('[data-t="next"]').addEventListener('click', () => go(1));
    const el = targetOf(step);
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    place();
    card.querySelector('[data-t="next"]').focus({ preventScroll: true });
  }

  function place() {
    if (!root) return;
    const el = targetOf(STEPS[i]);
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!el) {
      spot.hidden = true;
      root.classList.add('centered');
      card.style.left = ''; card.style.top = '';
      return;
    }
    root.classList.remove('centered');
    spot.hidden = false;
    const r = el.getBoundingClientRect();
    const pad = 6;
    // Khung tô sáng không tràn khỏi màn hình (VD nút ở sát mép dưới / trái)
    const L0 = Math.max(4, r.left - pad), T0 = Math.max(4, r.top - pad);
    const R0 = Math.min(vw - 4, r.right + pad), B0 = Math.min(vh - 4, r.bottom + pad);
    Object.assign(spot.style, { left: `${L0}px`, top: `${T0}px`, width: `${R0 - L0}px`, height: `${B0 - T0}px` });
    spot.style.borderRadius = getComputedStyle(el).borderRadius === '50%' ? '50%' : '14px';
    // Thẻ giải thích: dưới chỗ được tô nếu đủ chỗ, không thì ở trên
    const cw = Math.min(340, vw - 24);
    card.style.width = `${cw}px`;
    const ch = card.offsetHeight;
    let top = r.bottom + 14;
    if (top + ch > vh - 12) top = r.top - ch - 14;
    top = Math.max(12, Math.min(vh - ch - 12, top));
    const left = Math.max(12, Math.min(vw - cw - 12, r.left + r.width / 2 - cw / 2));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  function end() {
    if (!root) return;
    markSeen();
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    root.remove();
    root = null;
    if (typeof onEnd === 'function') { const f = onEnd; onEnd = null; f(); }
  }

  /**
   * Tự chạy một lần: đợi khi không còn màn hình Tạo lịch trình / hộp thoại nào đang mở.
   * Trả về Promise: true khi tour đã chạy và đóng, false nếu không cần chạy.
   */
  function maybeAutoStart() {
    if (!AppState.user || seen() || root) return Promise.resolve(false);
    return new Promise(resolve => {
    const busy = () => document.querySelector('.onb-overlay, .modal-overlay.active') || document.body.classList.contains('studio-open') || document.getElementById('authModal')?.classList.contains('active');
    let tries = 0;
    const stop = () => { clearInterval(timer); resolve(false); };
    const timer = setInterval(() => {
      if (!AppState.user || seen() || root) return stop();
      if (busy()) { if (++tries > 1200) stop(); return; } // chờ tối đa ~10 phút
      clearInterval(timer);
      start({ auto: true, onClose: () => resolve(true) });
    }, 500);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-tour-start]').forEach(b => b.addEventListener('click', () => start()));
  });

  return { start, maybeAutoStart, markSeen };
})();
