/**
 * Hướng dẫn người mới (3 bước), hiện một lần sau khi đăng nhập nếu tài khoản chưa có giờ giấc:
 *   1. Giờ giấc: dậy, ngủ, giờ học / làm (phiếu "routine" dùng chung với khung chat)
 *   2. Mục tiêu đầu tiên: chọn nhanh hoặc tự gõ (có thể bỏ qua)
 *   3. Bấm "Tạo lịch trình": mở màn hình Tạo lịch trình, mục tiêu đã điền sẵn
 * "Để sau" chỉ bỏ qua bước giờ giấc; "Bỏ qua tất cả" đóng luôn cả phần này lẫn tour chỉ chỗ.
 * Đã xong hoặc đã bỏ qua thì không hiện lại trên máy này (mọi phiên khách dùng chung một dấu).
 * maybeStart() trả về Promise: "none" (không cần hiện) | "done" | "skip-all". Xem runIntro() trong app.js.
 */
const Onboarding = (() => {
  const GOALS = [
    ['Ôn thi cuối kỳ', 'Final exams'], ['Học tiếng Anh', 'Learn English'], ['Tập thể dục đều đặn', 'Exercise regularly'],
    ['Đọc sách mỗi ngày', 'Read every day'], ['Ngủ đủ giấc', 'Sleep better'], ['Học kỹ năng mới', 'Learn a new skill']
  ];
  let root = null;
  let goal = '';
  let resolveIntro = null;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lbl = pair => (AppState.language === 'en' ? pair[1] : pair[0]);
  const flagKey = () => `lifecare_onboarded.${AppState.user && AppState.user.is_guest ? 'guest' : (AppState.user && AppState.user.id) || 'anon'}`;
  const done = () => { try { return localStorage.getItem(flagKey()) === '1'; } catch (e) { return false; } };
  const markDone = () => { try { localStorage.setItem(flagKey(), '1'); } catch (e) { /* bỏ qua */ } };

  /** Gọi sau khi đăng nhập: chỉ hiện với tài khoản chưa có giờ giấc và chưa xem hướng dẫn trên máy này. */
  async function maybeStart() {
    if (!AppState.user || done() || root || typeof ChatForms === 'undefined') return 'none';
    const userId = AppState.user.id;
    const intake = await ChatForms.loadIntake();
    if (!AppState.user || AppState.user.id !== userId || root) return 'none'; // đã đăng xuất / đổi tài khoản trong lúc tải
    if (intake && intake.wake && intake.sleep) { markDone(); return 'none'; }
    return new Promise(resolve => {
      resolveIntro = resolve;
      start(intake || {});
    });
  }

  function start(intake) {
    goal = '';
    // Hộp check-in hằng ngày có thể đã tự bật: đóng lại, để lần mở app sau hỏi
    const rapid = document.getElementById('rapidCheckinModal');
    if (rapid && rapid.classList.contains('active')) {
      rapid.classList.remove('active');
      try { localStorage.removeItem('lifecare_checkin_prompted'); } catch (e) { /* bỏ qua */ }
    }
    root = document.createElement('div');
    root.className = 'onb-overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'onbTitle');
    root.innerHTML = `
      <div class="onb-card">
        <header class="onb-head">
          <div class="onb-steps" aria-hidden="true"><i class="on"></i><i></i><i></i></div>
          <button type="button" class="onb-skip">${esc(L('Bỏ qua tất cả', 'Skip all'))}</button>
        </header>
        <div class="onb-body"></div>
      </div>`;
    document.body.appendChild(root);
    root.querySelector('.onb-skip').addEventListener('click', () => finish('skip-all'));
    root.addEventListener('keydown', e => { if (e.key === 'Escape') finish('skip-all'); });
    stepRoutine(intake);
  }

  function setStep(n, title, sub) {
    root.querySelectorAll('.onb-steps i').forEach((d, i) => d.classList.toggle('on', i <= n));
    const body = root.querySelector('.onb-body');
    const name = (AppState.user && AppState.user.full_name || '').split(' ').slice(-1)[0];
    body.innerHTML = `
      ${n === 0 ? `<p class="onb-hello">${esc(L(`Chào ${name || 'bạn'} 👋`, `Hi ${name || 'there'} 👋`))}</p>` : ''}
      <h2 class="onb-title" id="onbTitle">${esc(title)}</h2>
      <p class="onb-sub">${esc(sub)}</p>`;
    root.querySelector('.onb-card').scrollTop = 0;
    return body;
  }

  // ---------------------------------------------------------- bước 1: giờ giấc
  function stepRoutine(intake) {
    const body = setStep(0,
      L('Bước 1/3: Giờ giấc của bạn', 'Step 1/3: Your daily hours'),
      L('Để LifeCare không xếp việc vào giờ ngủ hay giờ học / làm. Chỉ cần làm một lần.', 'So LifeCare never schedules over sleep or class/work time. You only do this once.'));
    const form = ChatForms.build('routine', {
      values: intake,
      lead: false,
      submitLabel: L('Tiếp tục', 'Continue'),
      onSubmit: async v => {
        await ChatForms.saveIntake(v);
        stepGoal();
      }
    });
    body.appendChild(form);
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'onb-skip onb-later';
    later.textContent = L('Để sau, sang bước tiếp theo', 'Later, go to the next step');
    later.addEventListener('click', stepGoal);
    body.appendChild(later);
    form.querySelector('input:not([type="hidden"]), select')?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------- bước 2: mục tiêu đầu tiên
  function stepGoal() {
    const body = setStep(1,
      L('Bước 2/3: Mục tiêu đầu tiên', 'Step 2/3: Your first goal'),
      L('Chọn nhanh một gợi ý hoặc tự gõ. Bạn có thể ghi rõ hơn, VD "IELTS 6.5".', 'Pick a suggestion or type your own, e.g. "IELTS 6.5".'));
    const wrap = document.createElement('form');
    wrap.className = 'onb-goal';
    wrap.innerHTML = `
      <div class="cf-suggest cf-goal-presets">${GOALS.map(g => `<button type="button" class="cf-chip" data-goal="${esc(lbl(g))}">${esc(lbl(g))}</button>`).join('')}</div>
      <label class="cf-field"><span>${esc(L('Mục tiêu', 'Goal'))}</span>
        <input type="text" name="goal" maxlength="200" autocomplete="off" class="form-control" placeholder="${esc(L('VD: Ôn thi Toán đạt 8 điểm', 'E.g. Get 8/10 in maths'))}" /></label>
      <p class="cf-error" role="alert" hidden></p>
      <div class="onb-actions">
        <button type="button" class="btn btn-ghost" data-later>${esc(L('Chưa có mục tiêu', 'No goal yet'))}</button>
        <button type="submit" class="btn btn-primary">${esc(L('Tiếp tục', 'Continue'))}</button>
      </div>`;
    body.appendChild(wrap);
    const input = wrap.querySelector('input');
    wrap.querySelectorAll('[data-goal]').forEach(b => b.addEventListener('click', () => {
      input.value = b.dataset.goal + ' ';
      input.focus();
    }));
    wrap.querySelector('[data-later]').addEventListener('click', () => stepReady(''));
    wrap.addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim();
      const err = wrap.querySelector('.cf-error');
      if (v.length < 3) { err.textContent = L('Viết mục tiêu của bạn, hoặc bấm "Chưa có mục tiêu".', 'Write your goal, or press “No goal yet”.'); err.hidden = false; return; }
      stepReady(v);
    });
    input.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------- bước 3: tạo lịch trình
  function stepReady(g) {
    goal = g;
    const body = setStep(2,
      L('Bước 3/3: Tạo lịch trình', 'Step 3/3: Build your schedule'),
      g ? L(`AI sẽ hỏi thêm thời hạn và thời gian mỗi ngày cho "${g}", rồi xếp vào giờ trống của bạn. Bạn xem bản nháp trước khi lưu.`,
        `The AI will ask for a deadline and daily time for "${g}", then place it in your free time. You review the draft before saving.`)
        : L('Khi có mục tiêu, bấm nút "Tạo lịch trình" ở trên cùng. Bạn cũng có thể hỏi trợ lý AI qua bong bóng chat trái tim ở góc màn hình.',
          'When you have a goal, press "Create schedule" at the top. You can also ask the AI through the heart chat bubble in the corner.'));
    const act = document.createElement('div');
    act.className = 'onb-actions';
    act.innerHTML = g
      ? `<button type="button" class="btn btn-ghost" data-later>${esc(L('Để sau', 'Later'))}</button>
         <button type="button" class="btn btn-create" data-go>${esc(L('＋ Tạo lịch trình', '＋ Create schedule'))}</button>`
      : `<button type="button" class="btn btn-primary" data-later>${esc(L('Bắt đầu dùng', 'Start using LifeCare'))}</button>`;
    body.appendChild(act);
    act.querySelector('[data-later]').addEventListener('click', () => finish());
    act.querySelector('[data-go]')?.addEventListener('click', () => {
      finish();
      if (typeof CreateStudio !== 'undefined') CreateStudio.open({ goal });
    });
    (act.querySelector('[data-go]') || act.querySelector('[data-later]')).focus({ preventScroll: true });
  }

  function finish(result = 'done') {
    markDone();
    if (root) root.remove();
    root = null;
    if (resolveIntro) { resolveIntro(result); resolveIntro = null; }
    if (typeof loadDashboard === 'function' && AppState.activeView === 'dashboard') loadDashboard();
  }

  return { maybeStart, start: () => ChatForms.loadIntake().then(i => { if (!root) start(i || {}); }) };
})();
