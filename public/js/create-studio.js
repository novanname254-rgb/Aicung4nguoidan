/**
 * Màn hình "Tạo lịch trình" (PlanMate)
 * - Khung chat lớn toàn màn hình, AI hỏi lần lượt vài câu cố định, có thanh tiến độ và câu trả lời gợi ý.
 * - Giờ ngủ, giờ học/làm... điền bằng phiếu ngay trong khung chat, lưu vào tài khoản (/api/user/intake)
 *   nên lần sau không phải hỏi lại.
 * - AI lập BẢN NHÁP (không lưu). Người dùng xem bên phải, nhắn để sửa, bấm "Áp dụng vào thời gian biểu" mới lưu.
 * - Sau khi áp dụng vẫn chat tiếp được: lúc đó AI sửa thẳng vào lịch đã lưu.
 */
const CreateStudio = (() => {
  const ROLE = {
    student: ['Học sinh', 'School student'],
    university: ['Sinh viên', 'University student'],
    worker: ['Người đi làm', 'Working'],
    other: ['Khác', 'Other']
  };
  const FOCUS = {
    morning: ['Buổi sáng', 'Morning'],
    afternoon: ['Buổi chiều', 'Afternoon'],
    evening: ['Buổi tối', 'Evening'],
    night: ['Đêm khuya', 'Late night']
  };
  // Giờ mặc định của phiếu theo vai trò (người dùng sửa lại được)
  const ROLE_DEFAULTS = {
    student: { wake: '06:00', sleep: '22:30', busy_start: '07:00', busy_end: '11:30', busy_days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
    university: { wake: '07:00', sleep: '23:30', busy_start: '08:00', busy_end: '11:30', busy_days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
    worker: { wake: '06:30', sleep: '23:00', busy_start: '08:00', busy_end: '17:00', busy_days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
    other: { wake: '06:30', sleep: '23:00', busy_start: '', busy_end: '', busy_days: [] }
  };
  const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const lbl = pair => L(pair[0], pair[1]);
  const esc = s => escapeHTML(s == null ? '' : String(s));
  const minutesText = m => (m >= 60 ? (m % 60 ? `${Math.floor(m / 60)} giờ ${m % 60} phút` : `${m / 60} giờ`) : `${m} phút`);

  // Các câu hỏi cố định, theo thứ tự hỏi. saved = giữ cho lần sau (lần mở sau bỏ qua câu này);
  // các câu khác lần nào tạo lịch cũng hỏi lại từ đầu.
  const STEPS = [
    { key: 'role', label: ['Bạn là', 'You are'], ask: ['Bạn đang là…', 'You are…'], saved: true },
    { key: 'routine', label: ['Giờ giấc hằng ngày', 'Daily hours'], ask: ['Điền giờ ngủ và giờ học/làm của bạn. Mình sẽ không xếp việc vào những giờ này.', 'Fill in your sleep and school/work hours. Nothing will be scheduled there.'], saved: true },
    { key: 'goal', label: ['Mục tiêu', 'Goal'], ask: ['Bạn muốn lên lịch cho mục tiêu gì?', 'What do you want to plan for?'] },
    { key: 'deadline', label: ['Thời hạn', 'Deadline'], ask: ['Khi nào bạn muốn đạt được mục tiêu này?', 'When do you want to reach it?'] },
    { key: 'focus', label: ['Giờ tập trung', 'Focus time'], ask: ['Bạn tập trung tốt nhất lúc nào, và mỗi lần được bao lâu?', 'When do you focus best, and for how long?'] },
    { key: 'daily', label: ['Thời gian mỗi ngày', 'Time per day'], ask: ['Mỗi ngày bạn dành được bao nhiêu thời gian cho mục tiêu này?', 'How much time a day can you give this goal?'] }
  ];
  // Phần phiếu được giữ giữa các lần mở: "Bạn là" + "Giờ giấc hằng ngày".
  const KEPT_INTAKE = ['role', 'wake', 'sleep', 'busy_start', 'busy_end', 'busy_days'];
  const ROUTINE_FIELDS = ['wake', 'sleep', 'busy_start', 'busy_end', 'busy_days'];
  const FOCUS_FIELDS = ['focus_time', 'focus_times', 'focus_windows', 'focus_minutes', 'daily_minutes'];
  /** "buổi chiều, buổi tối, 14:00–16:00" (lang 'vi' ép tiếng Việt cho câu gửi AI). */
  const focusWhen = (i, lang) => [
    ...((i.focus_times && i.focus_times.length ? i.focus_times : (i.focus_time ? [i.focus_time] : [])).filter(k => FOCUS[k]).map(k => (lang === 'vi' ? FOCUS[k][0] : lbl(FOCUS[k])))),
    ...(i.focus_windows || []).map(w => `${w.start}–${w.end}`)
  ].join(', ');
  // Có hạn thì lặp tuần mẫu đến ngày hạn; không có hạn thì lặp 6 tháng (26 tuần, bằng HORIZON_DAYS ở máy chủ).
  // Lịch quá dày thì máy chủ rút ngắn lại và báo trong kết quả.
  const NO_DEADLINE_WEEKS = 26;
  const repeatUntil = () => S.answers.deadline || addDaysStr(todayLocal(), NO_DEADLINE_WEEKS * 7 - 1);
  const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj && obj[k] !== undefined).map(k => [k, obj[k]]));

  const S = {
    open: false,
    stepIdx: 0,
    answers: {},     // goal, deadline, deadlineLabel
    intake: null,    // phiếu đã lưu (hoặc đang điền)
    draft: [],       // bản nháp AI đề xuất
    applied: false,  // đã áp dụng vào thời gian biểu
    busy: false,
    phase: 'ask',    // ask | review | chat
    session: 0,      // tăng mỗi lần mở màn hình
    historySince: null // mốc thời gian (của server) bắt đầu lần tạo lịch này
  };
  let root, msgs, input, form, side;

  // ------------------------------------------------------------ dựng khung
  function build() {
    root = document.createElement('div');
    root.className = 'studio';
    root.id = 'createStudio';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'studioTitle');
    root.innerHTML = `
      <header class="studio-top">
        <h2 id="studioTitle">${L('Tạo lịch trình', 'Create a schedule')}</h2>
        <button type="button" class="btn btn-secondary" data-studio="close">${L('Đóng', 'Close')}</button>
      </header>
      <div class="studio-body">
        <section class="studio-chat" aria-label="${L('Trò chuyện với AI', 'Chat with AI')}">
          <div class="studio-msgs" id="studioMsgs" aria-live="polite"></div>
          <form class="studio-input" id="studioForm">
            <input type="text" id="studioInput" class="form-control" autocomplete="off" placeholder="${L('Nhập câu trả lời, hoặc chọn gợi ý ở trên', 'Type an answer, or pick a suggestion above')}" />
            <button type="submit" class="btn btn-primary">${L('Gửi', 'Send')}</button>
          </form>
        </section>
        <aside class="studio-side" id="studioSide"></aside>
      </div>`;
    document.body.appendChild(root);
    msgs = root.querySelector('#studioMsgs');
    input = root.querySelector('#studioInput');
    form = root.querySelector('#studioForm');
    side = root.querySelector('#studioSide');
    root.querySelector('[data-studio="close"]').addEventListener('click', close);
    root.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      onText(text);
    });
  }

  /** opts.goal: mục tiêu đã có sẵn (VD từ hướng dẫn người mới), không hỏi lại câu mục tiêu. */
  async function open(opts = {}) {
    if (!root) build();
    S.open = true;
    S.stepIdx = 0;
    S.answers = {};
    const presetGoal = typeof opts.goal === 'string' ? opts.goal.trim().slice(0, 200) : '';
    if (presetGoal) S.answers.goal = presetGoal;
    S.draft = [];
    S.applied = false;
    S.appliedUntil = null;
    S.phase = 'ask';
    S.redoGoal = false;
    S.busy = false;
    S.session += 1;          // lượt trả lời của lần mở trước (nếu còn chạy) sẽ bị bỏ qua
    S.historySince = null;   // lần tạo lịch mới: AI không đọc lại cuộc trò chuyện của lần trước
    form.querySelector('button').disabled = false;
    input.value = '';
    msgs.innerHTML = '';
    root.classList.add('open');
    document.body.classList.add('studio-open');
    try {
      const r = await apiRequest('/api/user/intake');
      // Chỉ giữ "Bạn là" và giờ giấc; giờ tập trung, thời gian mỗi ngày hỏi lại mỗi lần.
      const kept = pick(r.intake, KEPT_INTAKE);
      S.intake = Object.keys(kept).length ? kept : null;
    } catch (e) {
      S.intake = null;
    }
    computeSteps();
    const name = (AppState.user && AppState.user.full_name || '').split(' ').slice(-1)[0];
    bot(L(
      `Chào ${name || 'bạn'}! Mình sẽ hỏi ${stepsToAsk().length} câu ngắn rồi lập lịch cho bạn. Bạn có thể chọn gợi ý thay vì gõ.`,
      `Hi ${name || 'there'}! I'll ask ${stepsToAsk().length} short questions, then build your schedule. Pick a suggestion instead of typing if you like.`
    ));
    if (S.intake && (intakeHas('role') || intakeHas('routine'))) savedIntakeNote();
    renderSide();
    askCurrent();
    setTimeout(() => input.focus(), 50);
  }

  function close() {
    if (!root) return;
    if (S.draft.length && !S.applied && !confirm(L('Bản nháp chưa được áp dụng sẽ mất. Đóng?', 'The draft has not been applied and will be lost. Close?'))) return;
    S.open = false;
    root.classList.remove('open');
    document.body.classList.remove('studio-open');
    document.getElementById('btnCreateSchedule')?.focus();
  }

  // Câu hỏi cần hỏi: bỏ các câu đã có trong phiếu đã lưu. Tính một lần khi mở (hoặc khi bấm "Sửa thông tin"),
  // không tính lại giữa chừng, nếu không trả lời xong một câu sẽ làm lệch thứ tự và bỏ sót câu sau.
  const computeSteps = () => {
    S.steps = STEPS.filter(s => {
      if (s.key === 'goal') return !S.answers.goal;
      if (s.key === 'deadline') return !S.answers.deadlineLabel;
      return !intakeHas(s.key);
    });
  };
  const stepsToAsk = () => S.steps || STEPS;
  function intakeHas(key) {
    const i = S.intake || {};
    if (key === 'role') return !!i.role;
    if (key === 'routine') return !!(i.wake && i.sleep);
    if (key === 'focus') return !!(focusWhen(i) && i.focus_minutes);
    if (key === 'daily') return !!i.daily_minutes;
    return false;
  }

  // ------------------------------------------------------------ tin nhắn
  function bubble(role, html) {
    const el = document.createElement('div');
    el.className = `studio-msg ${role}`;
    el.innerHTML = html;
    msgs.appendChild(el);
    msgs.scrollTop = msgs.scrollHeight;
    return el;
  }
  const bot = text => bubble('bot', esc(text).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>'));
  const me = text => bubble('me', esc(text));

  function chips(options, onPick) {
    const wrap = document.createElement('div');
    wrap.className = 'studio-chips';
    options.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'studio-chip';
      b.textContent = o.label;
      b.addEventListener('click', () => { wrap.remove(); onPick(o); });
      wrap.appendChild(b);
    });
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
    return wrap;
  }
  const clearChips = () => msgs.querySelectorAll('.studio-chips').forEach(c => c.remove());

  function savedIntakeNote() {
    const i = S.intake;
    const parts = [];
    if (i.role) parts.push(lbl(ROLE[i.role]));
    if (i.wake && i.sleep) parts.push(L(`dậy ${i.wake}, ngủ ${i.sleep}`, `up ${i.wake}, bed ${i.sleep}`));
    if (i.busy_start && i.busy_end) parts.push(L(`bận ${i.busy_start}–${i.busy_end} ${daysText(i.busy_days)}`, `busy ${i.busy_start}–${i.busy_end} ${daysText(i.busy_days)}`));
    const el = bubble('bot note', `${L('Mình dùng thông tin bạn đã lưu', 'Using your saved info')}: ${esc(parts.join('; '))}. <button type="button" class="link-btn" data-edit-intake>${L('Sửa thông tin', 'Edit info')}</button>`);
    el.querySelector('[data-edit-intake]').addEventListener('click', () => {
      // hỏi lại "Bạn là" và giờ giấc; các câu đã trả lời trong lần này (mục tiêu, thời hạn...) giữ nguyên
      const rest = { ...(S.intake || {}) };
      KEPT_INTAKE.forEach(k => delete rest[k]);
      S.intake = Object.keys(rest).length ? rest : null;
      computeSteps();
      clearChips();
      msgs.querySelectorAll('.studio-form').forEach(f => f.remove());
      if (S.draft.length) bot(L('Sửa xong, bấm "Tạo lịch trình" để lập lại bản nháp.', 'When done, press "Create schedule" to rebuild the draft.'));
      S.stepIdx = 0;
      if (S.phase !== 'ask') S.phase = 'ask';
      renderSide();
      askCurrent();
    });
  }
  function daysText(days) {
    if (!days || !days.length) return '';
    const k = days.join(',');
    if (k === 'mon,tue,wed,thu,fri') return L('T2–T6', 'Mon–Fri');
    if (k === 'mon,tue,wed,thu,fri,sat') return L('T2–T7', 'Mon–Sat');
    if (days.length === 7) return L('cả tuần', 'every day');
    return days.map(d => DAY_SHORT[d]).join(', ');
  }

  // ------------------------------------------------------------ hỏi từng câu
  function askCurrent() {
    const list = stepsToAsk();
    if (S.stepIdx >= list.length) return finishQuestions();
    const step = list[S.stepIdx];
    bot(lbl(step.ask));
    if (step.key === 'goal') {
      chips([
        L('Ôn thi cuối kỳ', 'Study for finals'), L('Luyện IELTS lên 6.5', 'IELTS to 6.5'), L('Tập thể dục đều đặn', 'Exercise regularly'),
        L('Đọc sách mỗi ngày', 'Read every day'), L('Học lập trình cơ bản', 'Learn basic coding')
      ].map(t => ({ label: t, value: t })), o => onText(o.value));
      input.placeholder = L('Ví dụ: ôn thi THPT môn Toán, đạt 8 điểm', 'E.g. pass the maths exam with 8/10');
    } else if (step.key === 'deadline') {
      chips([
        { label: L('1 tuần', '1 week'), days: 7 }, { label: L('2 tuần', '2 weeks'), days: 14 },
        { label: L('1 tháng', '1 month'), days: 30 }, { label: L('3 tháng', '3 months'), days: 90 },
        { label: L('Chưa có hạn', 'No deadline'), days: null }
      ], o => {
        me(o.label);
        S.answers.deadline = o.days ? addDaysStr(todayLocal(), o.days) : '';
        S.answers.deadlineLabel = o.label;
        checkThenNext();
      });
      input.placeholder = L('Hoặc gõ ngày, ví dụ 30/12', 'Or type a date, e.g. 12/30');
    } else if (step.key === 'role') {
      chips(Object.entries(ROLE).map(([k, v]) => ({ label: lbl(v), value: k })), o => {
        me(o.label);
        S.intake = { ...(S.intake || {}), role: o.value };
        next();
      });
      input.placeholder = L('Chọn gợi ý ở trên hoặc gõ, ví dụ: sinh viên', 'Pick above or type, e.g. university student');
    } else if (step.key === 'routine') {
      routineForm();
      input.placeholder = L('Điền phiếu, hoặc gõ: dậy 6h, ngủ 23h, học 7h-11h30 T2-T6', 'Use the form, or type: up 6, bed 23, class 7-11:30 Mon-Fri');
    } else if (step.key === 'focus') {
      focusForm();
      input.placeholder = L('Chọn ở phiếu, hoặc gõ: chiều và tối, mỗi lần 30 phút', 'Use the form, or type: afternoon and evening, 30 min sessions');
    } else if (step.key === 'daily') {
      chips([30, 60, 90, 120, 180].map(m => ({ label: minutesText(m), value: m })), o => {
        me(o.label);
        S.intake = { ...(S.intake || {}), daily_minutes: o.value };
        saveIntake();
        next();
      });
      input.placeholder = L('Hoặc gõ số phút, ví dụ 45', 'Or type minutes, e.g. 45');
    }
    renderSide();
  }

  function next() {
    S.stepIdx++;
    const upcoming = stepsToAsk()[S.stepIdx];
    if (upcoming && upcoming.key === 'daily' && intakeHas('daily')) S.stepIdx++;
    renderSide();
    askCurrent();
  }

  // ------------------------------------------------------------ kiểm tra mục tiêu có thực tế không
  async function goalProblem() {
    try {
      const r = await apiRequest('/api/goal/check', {
        method: 'POST',
        body: JSON.stringify({ goal: S.answers.goal, deadline: S.answers.deadline || '', language: AppState.language })
      });
      return r.check;
    } catch (e) {
      return null; // mất mạng: máy chủ kiểm tra lại khi lập bản nháp
    }
  }

  /** Mục tiêu vượt thang điểm thì hỏi lại ngay, kèm gợi ý vừa sức; không đi tiếp các câu sau. */
  async function acceptGoal(text) {
    S.answers.goal = text;
    S.busy = true;
    const check = await goalProblem();
    S.busy = false;
    if (check && check.level === 'impossible') {
      S.answers.goal = ''; // không ghi nhận mục tiêu ngoài thang điểm
      return suggestGoals(check, false);
    }
    if (S.redoGoal) return afterRedoGoal();
    next();
  }

  /** Sau khi có thời hạn: mục tiêu quá nhanh so với hạn thì gợi ý mức vừa sức, vẫn cho giữ nếu người dùng muốn. */
  async function checkThenNext() {
    S.busy = true;
    const check = await goalProblem();
    S.busy = false;
    if (check) return suggestGoals(check, check.level !== 'impossible');
    next();
  }

  function afterRedoGoal() {
    // đổi mục tiêu sau khi AI báo không thực tế: các câu khác giữ nguyên
    S.redoGoal = false;
    S.stepIdx = stepsToAsk().length;
    finishQuestions();
  }

  function suggestGoals(check, allowKeep) {
    bot(check.message);
    const goalIdx = Math.max(0, stepsToAsk().findIndex(s => s.key === 'goal'));
    const atGoalStep = stepsToAsk()[S.stepIdx] && stepsToAsk()[S.stepIdx].key === 'goal';
    const options = (check.suggestions || []).map(sg => ({ label: sg, value: sg }));
    if (allowKeep) options.push({ label: L('Vẫn giữ mục tiêu này', 'Keep my goal'), keep: true });
    chips(options, o => {
      if (o.keep) { me(o.label); S.answers.acceptUnrealistic = true; return S.redoGoal ? afterRedoGoal() : next(); }
      me(o.value);
      S.answers.goal = o.value;
      S.answers.acceptUnrealistic = false;
      if (!atGoalStep) { // đang ở câu thời hạn: đổi mục tiêu rồi đi tiếp
        if (S.redoGoal) return afterRedoGoal();
        return next();
      }
      if (S.redoGoal) return afterRedoGoal();
      next();
    });
    S.stepIdx = atGoalStep ? goalIdx : S.stepIdx;
    input.placeholder = L('Chọn một gợi ý, hoặc gõ mục tiêu khác', 'Pick a suggestion or type another goal');
    renderSide();
  }

  /** Gõ giờ giấc vào ô chat, VD "dậy 6h, ngủ 23h, học 7h-11h30 T2-T6": điền vào phiếu rồi lưu luôn. */
  function routineFromText(text) {
    const box = msgs.querySelector('.studio-form.cf-routine');
    if (!box) return askCurrent();
    const p = ChatForms.parseRoutineText(text);
    if (!Object.keys(p).length) {
      bot(L('Mình chưa đọc được giờ. Bạn gõ ví dụ "dậy 6h, ngủ 23h, học 7h-11h30 T2-T6", hoặc điền phiếu ở trên.',
        'I couldn’t read the hours. Try "up 6, bed 23, class 7-11:30 Mon-Fri", or use the form above.'));
      return;
    }
    ChatForms.fillRoutine(box, p);
    box._typed = true;
    box.requestSubmit();
    if (box.isConnected) { // phiếu báo lỗi: giữ phiếu để sửa
      box._typed = false;
      msgs.appendChild(box);
      msgs.scrollTop = msgs.scrollHeight;
    }
  }

  /**
   * Sau khi có bản nháp, người dùng nhắn đổi một thứ ("thời hạn 1 tháng", "mỗi lần 30 phút thôi"):
   * cập nhật luôn câu trả lời tương ứng (để lặp lịch đúng hạn, lưu thói quen), rồi để AI sửa bản nháp.
   * Không bắt điền lại phiếu hay làm lại từ đầu.
   */
  function absorbChange(text) {
    const t = text.toLowerCase();
    const notes = [];
    if (/hạn|deadline|trong vòng|kéo dài|rút ngắn/.test(t)) {
      const dur = t.match(/(\d+)\s*(ngày|tuần|tháng|days?|weeks?|months?)/);
      const date = t.match(/(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?/);
      let deadline = null;
      if (dur) {
        const n = Number(dur[1]);
        const days = /tuần|week/.test(dur[2]) ? n * 7 : /tháng|month/.test(dur[2]) ? n * 30 : n;
        if (days >= 1 && days <= 366) deadline = addDaysStr(todayLocal(), days);
      } else if (date) {
        const today = todayLocal();
        let y = date[3] ? Number(date[3].length === 2 ? '20' + date[3] : date[3]) : Number(today.slice(0, 4));
        const iso = () => `${y}-${String(date[2]).padStart(2, '0')}-${String(date[1]).padStart(2, '0')}`;
        if (!date[3] && iso() < today) y += 1;
        deadline = iso();
      } else if (/không (có )?hạn|bỏ hạn|no deadline/.test(t)) deadline = '';
      if (deadline !== null) {
        S.answers.deadline = deadline;
        S.answers.deadlineLabel = deadline ? fmtDMY(deadline) : L('Chưa có hạn', 'No deadline');
        notes.push(deadline ? `Thời hạn mới: ${deadline}` : 'Bỏ thời hạn');
      }
    }
    if (/mỗi (lần|buổi|phiên|ngày)|each|per (session|day)|a day/.test(t)) {
      const p = ChatForms.parseFocusText(text);
      const patch = {};
      if (p.focus_minutes) patch.focus_minutes = p.focus_minutes;
      if (p.daily_minutes) patch.daily_minutes = p.daily_minutes;
      if (Object.keys(patch).length) {
        S.intake = { ...(S.intake || {}), ...patch };
        saveIntake();
        if (patch.focus_minutes) notes.push(`Mỗi lần ngồi học tối đa ${patch.focus_minutes} phút`);
        if (patch.daily_minutes) notes.push(`Thời gian mỗi ngày: ${patch.daily_minutes} phút`);
      }
    }
    if (notes.length) renderSide();
    return notes;
  }

  // Câu trả lời gõ tay
  function onText(text) {
    if (S.busy) return;
    if (S.phase !== 'ask') return chat(text);
    const step = stepsToAsk()[S.stepIdx];
    if (!step) return chat(text);
    clearChips();
    if (step.key === 'goal') {
      me(text);
      return acceptGoal(text);
    }
    if (step.key === 'deadline') {
      me(text);
      const m = text.match(/(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?/);
      if (m) {
        const today = todayLocal();
        let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : Number(today.slice(0, 4));
        const iso = d => `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
        if (!m[3] && iso() < today) y += 1;
        S.answers.deadline = iso();
      } else {
        S.answers.deadline = '';
      }
      S.answers.deadlineLabel = text;
      return checkThenNext();
    }
    if (step.key === 'daily') {
      const n = Number((text.match(/\d+/) || [])[0]);
      const minutes = /giờ|h|tiếng|hour/i.test(text) ? n * 60 : n;
      if (!(minutes >= 10 && minutes <= 720)) {
        bot(L('Bạn nhập giúp mình số phút trong khoảng 10 đến 720 nhé.', 'Please enter 10 to 720 minutes.'));
        return askCurrent();
      }
      me(text);
      S.intake = { ...(S.intake || {}), daily_minutes: minutes };
      saveIntake();
      return next();
    }
    if (step.key === 'focus') {
      me(text);
      return focusFromText(text);
    }
    if (step.key === 'role') {
      me(text);
      const role = ChatForms.parseRole(text);
      if (!role) {
        bot(L('Mình chưa rõ. Bạn là học sinh, sinh viên, người đi làm hay khác?', 'Not sure. Are you a school student, university student, working, or other?'));
        return askCurrent(); // hiện lại các gợi ý
      }
      clearChips();
      S.intake = { ...(S.intake || {}), role };
      return next();
    }
    if (step.key === 'routine') {
      me(text);
      return routineFromText(text);
    }
    // Câu dùng phiếu / gợi ý: nhắc lại cách trả lời
    me(text);
    bot(L('Bạn chọn ở phiếu hoặc gợi ý ở trên giúp mình nhé.', 'Please use the form or suggestions above.'));
    askCurrent();
  }

  // ------------------------------------------------------------ phiếu điền ngay trong khung chat
  function mountForm(kind, onDone) {
    const box = ChatForms.build(kind, {
      values: S.intake || {},
      lead: false,
      onSubmit: (v, summary) => {
        S.intake = { ...(S.intake || {}), ...v };
        box.remove();
        if (box._typed) bot(L(`Mình hiểu là: ${summary}.`, `Got it: ${summary}.`));
        else me(summary);
        saveIntake();
        onDone();
      }
    });
    box.classList.add('studio-form');
    msgs.appendChild(box);
    msgs.scrollTop = msgs.scrollHeight;
    box.querySelector('input')?.focus({ preventScroll: true });
  }
  const routineForm = () => mountForm('routine', next);
  // Phiếu giờ tập trung hỏi luôn thời gian mỗi ngày, nên câu "Thời gian mỗi ngày" được bỏ qua
  const focusForm = () => mountForm('focus', next);

  /**
   * Gõ giờ tập trung vào ô chat thay vì bấm phiếu, VD "chiều và tối, mỗi lần 30 phút" hoặc "14h-16h".
   * Có buổi / khung giờ thì điền vào phiếu rồi gửi luôn; chỉ có số phút thì điền vào phiếu, chờ chọn buổi.
   */
  function focusFromText(text) {
    const box = msgs.querySelector('.studio-form.cf-focus');
    if (!box) return askCurrent();
    const p = ChatForms.parseFocusText(text);
    if (!Object.keys(p).length) {
      bot(L('Mình chưa hiểu khung giờ. Bạn gõ ví dụ "chiều và tối, mỗi lần 30 phút" hoặc "14h-16h, mỗi ngày 1 tiếng", hoặc chọn ở phiếu trên.',
        'I didn’t catch the time. Try "afternoon and evening, 30 min sessions" or "2pm-4pm, 1 hour a day", or use the form above.'));
      return;
    }
    ChatForms.fillFocus(box, p);
    if (p.focus_times || p.focus_windows) {
      box._typed = true;
      box.requestSubmit();
      if (box.isConnected) { // phiếu báo lỗi (VD khung giờ ngược): giữ phiếu để sửa
        box._typed = false;
        msgs.appendChild(box);
        msgs.scrollTop = msgs.scrollHeight;
      }
      return;
    }
    bot(L('Mình đã điền số phút vào phiếu. Chọn buổi tập trung rồi bấm "Lưu thói quen", hoặc gõ thêm, ví dụ "chiều và tối".',
      'I filled in the minutes. Pick when you focus best and press "Save habits", or type it, e.g. "afternoon and evening".'));
    msgs.appendChild(box); // đưa phiếu xuống dưới câu trả lời
    msgs.scrollTop = msgs.scrollHeight;
  }

  async function saveIntake() {
    try {
      const r = await apiRequest('/api/user/intake', { method: 'PUT', body: JSON.stringify({ intake: S.intake }) });
      if (r.user && AppState.user) AppState.user.psych_profile = r.user.psych_profile;
    } catch (e) {
      showToast(L('Chưa lưu được thông tin: ', 'Could not save your info: ') + e.message, 'error');
    }
  }

  // ------------------------------------------------------------ tạo bản nháp
  function finishQuestions() {
    S.phase = 'review';
    renderSide();
    const a = S.answers;
    bot(L(
      `Đủ thông tin rồi. Mình sẽ lập lịch cho **${a.goal}**${a.deadline ? `, hạn ${fmtDMY(a.deadline)}` : ''}, mỗi ngày khoảng ${minutesText(S.intake.daily_minutes || 60)}.`,
      `Got it. I'll plan **${a.goal}**${a.deadline ? `, due ${a.deadline}` : ''}, about ${S.intake.daily_minutes || 60} min a day.`
    ));
    const wrap = document.createElement('div');
    wrap.className = 'studio-chips';
    wrap.innerHTML = `<button type="button" class="btn btn-primary">${L('Tạo lịch trình', 'Create schedule')}</button>`;
    wrap.querySelector('button').addEventListener('click', () => { wrap.remove(); generate(); });
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
    input.placeholder = L('Hoặc dặn thêm, ví dụ: không học sau 22h', 'Or add a note, e.g. no study after 10pm');
  }

  async function generate(extraNote = '') {
    const a = S.answers;
    const i = S.intake || {};
    const msg = [
      `Mục tiêu: ${a.goal}`,
      `Thời hạn: ${a.deadline || 'chưa có'}${a.deadlineLabel ? ` (${a.deadlineLabel})` : ''}`,
      `Thời gian mỗi ngày cho mục tiêu: ${i.daily_minutes || 60} phút`,
      focusWhen(i, 'vi') ? `Giờ tập trung mong muốn: ${focusWhen(i, 'vi')}; mỗi lần ngồi học tối đa ${i.focus_minutes || 45} phút` : '',
      'Hãy lập bản nháp lịch 7 ngày tới. Đây là tuần mẫu: khi áp dụng, app lặp lại tuần này mỗi tuần đến hạn, nên xếp giờ đều đặn giữa các ngày và không xếp sau ngày hạn.',
      extraNote ? `Ghi chú thêm: ${extraNote}` : ''
    ].filter(Boolean).join('\n');
    await ask(msg, { silentUser: !extraNote });
  }

  /** Gửi một lượt cho AI. Trước khi áp dụng: chế độ bản nháp. Sau khi áp dụng: sửa thẳng lịch đã lưu. */
  async function ask(message, { silentUser = false } = {}) {
    if (S.busy) return;
    S.busy = true;
    form.querySelector('button').disabled = true;
    const wait = bubble('bot typing', `<span class="typing-dots"><i></i><i></i><i></i></span> ${L('Đang lập lịch…', 'Planning…')}`);
    const session = S.session;
    try {
      const draftMode = !S.applied;
      const res = await apiRequest('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message,
          mode: 'schedule',
          language: AppState.language,
          intent: draftMode ? 'create_schedule' : null,
          draft: draftMode ? S.draft : undefined,
          // 'now' = lượt đầu của lần tạo lịch này, không đưa cuộc trò chuyện cũ cho AI
          history_since: S.historySince || 'now',
          plan: { goal: S.answers.goal, deadline: S.answers.deadline, daily_minutes: (S.intake || {}).daily_minutes, period_days: 7, accept_unrealistic: !!S.answers.acceptUnrealistic }
        })
      });
      if (session !== S.session) return; // người dùng đã đóng và mở lại màn hình
      if (!S.historySince && res.historySince) S.historySince = res.historySince;
      wait.remove();
      bot(res.reply || '');
      if (draftMode && Array.isArray(res.draftTasks)) {
        S.draft = res.draftTasks.map(({ id, ...t }) => t);
        if (S.draft.length) S.phase = 'review';
      }
      // Chưa có bản nháp (VD mục tiêu không thực tế): cho đổi mục tiêu bằng một nút
      if (draftMode && !S.draft.length) {
        const wrap = document.createElement('div');
        wrap.className = 'studio-chips';
        wrap.innerHTML = `<button type="button" class="studio-chip">${L('Đổi mục tiêu', 'Change goal')}</button>`;
        wrap.querySelector('button').addEventListener('click', () => {
          // Đổi mục tiêu: hỏi lại 4 câu cuối (mục tiêu, thời hạn, giờ tập trung, thời gian mỗi ngày);
          // "Bạn là" và giờ giấc đã lưu thì giữ nguyên.
          wrap.remove();
          S.redoGoal = false;
          S.phase = 'ask';
          S.answers = {};
          S.draft = [];
          S.historySince = null; // AI không đọc lại mục tiêu cũ
          const rest = { ...(S.intake || {}) };
          FOCUS_FIELDS.forEach(k => delete rest[k]);
          S.intake = rest;
          clearChips();
          msgs.querySelectorAll('.studio-form').forEach(f => f.remove());
          computeSteps();
          S.stepIdx = 0;
          bot(L('Mình hỏi lại mục tiêu, thời hạn, giờ tập trung và thời gian mỗi ngày nhé.', 'Let’s redo the goal, deadline, focus time and time per day.'));
          renderSide();
          askCurrent();
        });
        msgs.appendChild(wrap);
        msgs.scrollTop = msgs.scrollHeight;
      }
      if (!draftMode) {
        const c = res.tasksChanged;
        if (c && Object.values(c).some(Boolean)) {
          refreshActiveView();
          if (typeof refreshReminderTasks === 'function') refreshReminderTasks();
          renderAppliedWeek();
        }
      }
      renderSide();
    } catch (e) {
      if (session !== S.session) return;
      wait.remove();
      bot(L('Không kết nối được: ', 'Connection error: ') + e.message);
    } finally {
      if (session !== S.session) return;
      S.busy = false;
      form.querySelector('button').disabled = false;
      input.focus();
    }
  }

  function chat(text) {
    me(text);
    if (!S.answers.goal) S.answers.goal = text;
    if (!S.draft.length && !S.applied) return generate(text);
    const notes = S.applied ? [] : absorbChange(text);
    // Ghi rõ cho AI các thay đổi đã ghi nhận, để AI chỉ sửa đúng chỗ đó trên bản nháp
    ask(notes.length ? `${text}\n(Đã ghi nhận: ${notes.join('; ')}. Chỉ sửa đúng phần này, giữ nguyên phần còn lại.)` : text);
  }

  async function apply() {
    if (!S.draft.length || S.busy) return;
    S.busy = true;
    const btn = side.querySelector('[data-apply]');
    if (btn) { btn.disabled = true; btn.textContent = L('Đang áp dụng…', 'Applying…'); }
    try {
      const r = await apiRequest('/api/plan/apply', { method: 'POST', body: JSON.stringify({ tasks: S.draft, repeat: true, repeat_until: S.answers.deadline || '' }) });
      S.applied = true;
      S.phase = 'chat';
      S.appliedUntil = r.repeatedUntil || null;
      const skipped = r.skipped || [];
      // nhiều tuần có thể bỏ qua nhiều buổi cùng tên: chỉ kể vài tên, kèm tổng số
      const names = [...new Set(skipped.map(s => s.title))];
      const namesText = names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '');
      const untilVi = r.repeatedUntil ? `, từ nay đến ${fmtDMY(r.repeatedUntil)}` : '';
      const untilEn = r.repeatedUntil ? `, through ${r.repeatedUntil}` : '';
      bot(L(
        `Đã áp dụng ${r.added} buổi vào thời gian biểu${untilVi}${r.blocksCreated ? ` và tạo ${r.blocksCreated} khung giờ cố định từ giờ giấc của bạn` : ''}.` +
          (r.shortened ? '\nLịch khá dày nên mình rút ngắn thời gian lặp để không quá nhiều dữ liệu.' : '') +
          (skipped.length ? `\n${skipped.length} buổi bị bỏ qua vì trùng giờ với lịch có sẵn: ${namesText}.` : '') +
          '\nBạn vẫn có thể nhắn tiếp để đổi giờ, thêm hay bớt việc. Mình sẽ sửa thẳng vào lịch.',
        `Applied ${r.added} sessions${untilEn}${r.blocksCreated ? ` and created ${r.blocksCreated} fixed blocks from your hours` : ''}.` +
          (r.shortened ? '\nThis is a dense plan, so it repeats for a shorter time to limit the amount of data.' : '') +
          (skipped.length ? `\n${skipped.length} skipped because they overlap existing plans: ${namesText}.` : '') +
          '\nKeep chatting to move, add or remove tasks. I will edit the schedule directly.'
      ));
      input.placeholder = L('Ví dụ: dời buổi thứ Ba sang 20:00', 'E.g. move Tuesday’s session to 20:00');
      showToast(L('Đã áp dụng vào thời gian biểu.', 'Applied to your timetable.'), 'success');
      refreshActiveView();
      if (typeof refreshReminderTasks === 'function') refreshReminderTasks();
      renderSide();
      renderAppliedWeek();
    } catch (e) {
      showToast(e.message, 'error');
      if (btn) { btn.disabled = false; btn.textContent = L('Áp dụng vào thời gian biểu', 'Apply to timetable'); }
    } finally {
      S.busy = false;
    }
  }

  // ------------------------------------------------------------ cột bên phải: tiến độ câu hỏi / bản nháp
  function renderSide() {
    if (!side) return;
    if (S.phase === 'ask') return renderProgress();
    if (S.applied) return; // renderAppliedWeek vẽ
    if (!S.draft.length) return renderProgress();
    renderDraft();
  }

  function stepValue(key) {
    const i = S.intake || {};
    const a = S.answers;
    if (key === 'goal') return a.goal;
    if (key === 'deadline') return a.deadlineLabel ? `${a.deadlineLabel}${a.deadline ? ` (${fmtDMY(a.deadline)})` : ''}` : '';
    if (key === 'role') return i.role ? lbl(ROLE[i.role]) : '';
    if (key === 'routine') return i.wake && i.sleep ? L(`Dậy ${i.wake}, ngủ ${i.sleep}`, `Up ${i.wake}, bed ${i.sleep}`) + (i.busy_start ? `; ${i.busy_start}–${i.busy_end} ${daysText(i.busy_days)}` : '') : '';
    if (key === 'focus') return focusWhen(i) && i.focus_minutes ? `${focusWhen(i)}; ${L('mỗi lần', 'sessions of')} ${i.focus_minutes} ${L('phút', 'min')}` : '';
    if (key === 'daily') return i.daily_minutes ? minutesText(i.daily_minutes) : '';
    return '';
  }

  function renderProgress() {
    const done = STEPS.filter(s => stepValue(s.key)).length;
    const total = STEPS.length;
    const current = stepsToAsk()[S.stepIdx];
    const r = 26, c = 2 * Math.PI * r;
    side.innerHTML = `
      <div class="sp-head">
        <svg class="sp-ring" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="${r}" class="sp-ring-bg"/>
          <circle cx="32" cy="32" r="${r}" class="sp-ring-fg" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - done / total)}"/>
          <text x="32" y="37" text-anchor="middle">${done}/${total}</text>
        </svg>
        <div>
          <h3>${done === total ? L('Đã đủ thông tin', 'All set') : L('Lịch của bạn đang thành hình', 'Your schedule is taking shape')}</h3>
          <p>${L(`Đã trả lời ${done} trên ${total} câu`, `${done} of ${total} answered`)}</p>
        </div>
      </div>
      <ol class="sp-steps">
        ${STEPS.map(s => {
          const v = stepValue(s.key);
          const isCur = current && current.key === s.key && S.phase === 'ask';
          return `<li class="${v ? 'done' : ''} ${isCur ? 'current' : ''}">
            <span class="sp-dot" aria-hidden="true">${v ? '✓' : ''}</span>
            <div><strong>${lbl(s.label)}</strong><span>${v ? esc(v) : isCur ? L('Đang hỏi', 'Asking now') : L('Sẽ hỏi', 'Coming up')}</span>${s.saved && v ? `<em>${L('Đã lưu cho lần sau', 'Saved for next time')}</em>` : ''}</div>
          </li>`;
        }).join('')}
      </ol>`;
  }

  function groupByDate(list) {
    const by = {};
    list.forEach(t => (by[t.date] = by[t.date] || []).push(t));
    Object.values(by).forEach(arr => arr.sort((a, b) => (a.start_time || '').localeCompare(b.start_time || '')));
    return Object.entries(by).sort(([a], [b]) => a.localeCompare(b));
  }

  function renderDraft() {
    const total = S.draft.reduce((m, t) => m + (t.duration_minutes || (t.start_time && t.end_time ? hmToMin(t.end_time) - hmToMin(t.start_time) : 0)), 0);
    side.innerHTML = `
      <div class="sd-head">
        <h3>${L('Bản nháp lịch trình', 'Draft schedule')}</h3>
        <p>${L(`Tuần mẫu: ${S.draft.length} buổi, tổng ${minutesText(total)}. Chưa lưu.`, `Template week: ${S.draft.length} sessions, ${total} min in total. Not saved yet.`)}</p>
        <p class="sd-repeat">${repeatNote()}</p>
      </div>
      <div class="sd-days">
        ${groupByDate(S.draft).map(([date, items]) => `
          <section class="sd-day">
            <h4>${DAY_LONG[dayKeyOf(date)]} <span>${fmtDM(date)}</span></h4>
            <ul>${items.map(t => `<li><time>${esc(t.start_time || '')}${t.end_time ? '–' + esc(t.end_time) : ''}</time><span>${esc(t.title)}</span></li>`).join('')}</ul>
          </section>`).join('')}
      </div>
      <div class="sd-apply">
        <p>${L('Xem lại các buổi trên. Muốn đổi gì thì nhắn bên trái, ví dụ "bỏ buổi Chủ nhật". Thấy ổn thì bấm:', 'Check the sessions. To change something, message on the left, e.g. "drop Sunday". When it looks right:')}</p>
        <button type="button" class="btn btn-primary btn-apply" data-apply>${L('Áp dụng vào thời gian biểu', 'Apply to timetable')}</button>
      </div>`;
    side.querySelector('[data-apply]').addEventListener('click', apply);
  }

  /** Câu báo tuần mẫu sẽ được lặp đến khi nào. */
  function repeatNote() {
    const until = repeatUntil();
    const lastDraft = S.draft.reduce((m, t) => (t.date > m ? t.date : m), '');
    if (lastDraft && until <= lastDraft) return L('Lịch này đã phủ đến hạn của bạn.', 'This already covers your deadline.');
    const weeks = Math.ceil((daysBetweenStr(todayLocal(), until) + 1) / 7);
    return S.answers.deadline
      ? L(`Khi áp dụng, tuần này được lặp lại mỗi tuần đến hạn ${fmtDMY(until)} (khoảng ${weeks} tuần).`, `When applied, this week repeats every week until ${until} (about ${weeks} weeks).`)
      : L(`Chưa có hạn: khi áp dụng, tuần này được lặp lại trong 6 tháng (đến ${fmtDMY(until)}). Lịch quá dày có thể được rút ngắn.`, `No deadline: when applied, this week repeats for 6 months (until ${until}). Very dense plans may be shortened.`);
  }
  const daysBetweenStr = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

  /** Sau khi áp dụng: hiện các việc tuần này (đã lưu) để người dùng thấy AI sửa thẳng vào lịch. */
  async function renderAppliedWeek() {
    if (!S.applied || !side) return;
    const start = todayLocal();
    const end = addDaysStr(start, 6);
    let tasks = [];
    try {
      const r = await apiRequest(`/api/schedule?start=${start}&end=${end}`);
      tasks = (r.days || []).flatMap(d => d.tasks.filter(t => t.start_time));
    } catch (e) {}
    side.innerHTML = `
      <div class="sd-head">
        <h3>${L('Đã áp dụng', 'Applied')}</h3>
        <p>${L('Lịch 7 ngày tới, cập nhật mỗi khi bạn nhắn AI sửa.', 'Next 7 days, updated as you ask the AI for changes.')}${S.appliedUntil ? L(` Đã lưu đến ${fmtDMY(S.appliedUntil)}, xem đủ trong Thời gian biểu.`, ` Saved through ${S.appliedUntil}; see it all in the timetable.`) : ''}</p>
      </div>
      <div class="sd-days">
        ${groupByDate(tasks).map(([date, items]) => `
          <section class="sd-day">
            <h4>${DAY_LONG[dayKeyOf(date)]} <span>${fmtDM(date)}</span></h4>
            <ul>${items.map(t => `<li class="${t.status === 'completed' ? 'done' : ''}"><time>${esc(t.start_time)}${t.end_time ? '–' + esc(t.end_time) : ''}</time><span>${esc(t.title)}</span></li>`).join('')}</ul>
          </section>`).join('') || `<p class="muted-text">${L('Chưa có việc nào.', 'No tasks yet.')}</p>`}
      </div>
      <div class="sd-apply">
        <button type="button" class="btn btn-secondary" data-goto-routine>${L('Mở thời gian biểu', 'Open timetable')}</button>
      </div>`;
    side.querySelector('[data-goto-routine]').addEventListener('click', () => {
      S.draft = [];
      close();
      navigateToView('routine');
    });
  }

  return { open, close, isOpen: () => S.open };
})();

function bindCreateStudio() {
  document.querySelectorAll('[data-open-create]').forEach(b => b.addEventListener('click', () => CreateStudio.open()));
  // Không tự bật phiếu giờ giấc khi mở khung chat: người dùng cứ hỏi tự nhiên, AI chỉ hiện phiếu khi thật sự cần.
}
document.addEventListener('DOMContentLoaded', bindCreateStudio);

// ================================================================ GỢI Ý NÊN LÀM GÌ TRONG MỖI KHUNG GIỜ
// Bấm vào một công việc / khung giờ (ăn trưa, nghỉ, ngủ, tập...) để xem nên làm gì cho đúng và đủ.
const TASK_TIPS = [
  { test: /ăn sáng|breakfast/i, type: 'breakfast', title: ['Bữa sáng nên ăn gì', 'What to eat for breakfast'], vi: [
    'Uống 1 cốc nước ngay khi thức dậy.',
    'Có đạm và tinh bột chậm: bánh mì trứng, phở, xôi ít mỡ, yến mạch với sữa.',
    'Thêm một ít trái cây (chuối, cam) để có vitamin.',
    'Không bỏ bữa sáng, kể cả khi vội: một hộp sữa và bánh mì vẫn hơn là nhịn.'
  ], en: ['Drink a glass of water when you wake up.', 'Have protein and slow carbs: eggs on toast, pho, oats with milk.', 'Add some fruit.', "Don't skip it, even when in a hurry."] },
  { test: /ăn trưa|lunch/i, type: 'lunch', title: ['Bữa trưa nên ăn gì', 'What to eat for lunch'], vi: [
    'Chia đĩa: nửa đĩa rau, một phần tư đạm (cá, thịt nạc, trứng, đậu phụ), một phần tư cơm hoặc tinh bột.',
    'Uống 1 cốc nước, hạn chế nước ngọt và trà sữa.',
    'Ăn chậm trong 15–20 phút, không vừa ăn vừa xem điện thoại.',
    'Nghỉ 10–15 phút sau khi ăn, tránh vận động mạnh ngay.'
  ], en: ['Half the plate vegetables, a quarter protein, a quarter rice or carbs.', 'Drink water, skip sugary drinks.', 'Eat slowly, 15–20 minutes, away from your phone.', 'Rest 10–15 minutes afterwards.'] },
  { test: /ăn tối|dinner/i, type: 'dinner', title: ['Bữa tối nên ăn gì', 'What to eat for dinner'], vi: [
    'Ăn trước giờ ngủ ít nhất 2–3 tiếng.',
    'Nhiều rau, đạm vừa phải, ít dầu mỡ và đồ chiên.',
    'Tránh cà phê, trà đặc và đồ ngọt buổi tối để ngủ ngon hơn.'
  ], en: ['Eat at least 2–3 hours before bed.', 'Plenty of vegetables, moderate protein, little fried food.', 'Avoid coffee, strong tea and sweets in the evening.'] },
  { test: /ngủ|sleep/i, type: 'sleep', title: ['Để ngủ ngon', 'For better sleep'], vi: [
    'Tắt màn hình 30 phút trước khi ngủ, để điện thoại xa giường.',
    'Phòng tối, mát và yên tĩnh.',
    'Ngủ đủ 8–10 tiếng nếu là học sinh, 7–9 tiếng nếu là người lớn.',
    'Đi ngủ và thức dậy cùng giờ mỗi ngày, kể cả cuối tuần.'
  ], en: ['Screens off 30 minutes before bed.', 'Dark, cool, quiet room.', '8–10 hours for teens, 7–9 for adults.', 'Same bedtime and wake time every day.'] },
  { test: /nghỉ|giải lao|break|rest/i, type: 'rest', title: ['Nghỉ thế nào cho đúng', 'How to take a good break'], vi: [
    'Đứng dậy đi lại, vươn vai 2–3 phút.',
    'Nhìn ra xa khoảng 20 giây để mắt được nghỉ.',
    'Uống vài ngụm nước.',
    'Tránh lướt mạng xã hội, vì rất dễ kéo dài quá giờ.'
  ], en: ['Stand up, walk and stretch for 2–3 minutes.', 'Look far away for about 20 seconds.', 'Have some water.', 'Skip social media; it easily runs over.'] },
  { test: /giải trí|leisure|chơi/i, type: 'leisure', title: ['Giải trí thế nào cho hồi sức', 'Leisure that recharges you'], vi: [
    'Nếu đã nhìn màn hình nhiều, chọn việc không màn hình: đọc truyện, nghe nhạc, trò chuyện với gia đình.',
    'Đặt giờ kết thúc trước khi bắt đầu chơi game hay xem phim.',
    'Gần giờ ngủ thì chọn hoạt động nhẹ nhàng.'
  ], en: ['After lots of screen time, pick something screen-free.', 'Set an end time before gaming or watching.', 'Near bedtime, choose something calm.'] },
  { test: /tập|vận động|thể dục|chạy|gym|bơi|exercise|workout|run/i, type: 'exercise', title: ['Buổi tập nên làm gì', 'What to do in this workout'], vi: [
    'Khởi động 5 phút: xoay khớp, chạy nhẹ tại chỗ.',
    '20–30 phút chính: chạy bộ, nhảy dây, đạp xe hoặc bài tập cơ thể (hít đất, squat, plank).',
    'Giãn cơ 5 phút khi kết thúc.',
    'Uống nước trước và sau khi tập; không tập nặng ngay sau bữa ăn.'
  ], en: ['Warm up 5 minutes.', '20–30 minutes: jog, skip rope, cycle or bodyweight moves.', 'Stretch 5 minutes at the end.', 'Drink water before and after; not right after a meal.'] },
  { test: /học|ôn|bài|ielts|toeic|sat|thi|study|homework|revise/i, type: 'study', title: ['Học sao cho hiệu quả', 'How to make this study session count'], vi: [
    'Dọn bàn, để điện thoại ở phòng khác hoặc bật chế độ không làm phiền.',
    'Chia phiên theo sức tập trung của bạn, nghỉ 5 phút giữa các phiên.',
    'Làm phần khó nhất trước khi còn tỉnh táo.',
    'Cuối buổi, tự tóm tắt 3 ý chính hoặc làm vài câu kiểm tra nhanh.'
  ], en: ['Clear the desk, phone away or on Do Not Disturb.', 'Work in focus-sized sessions with 5-minute breaks.', 'Do the hardest part first.', 'End by summarising 3 key points or a quick self-test.'] },
  // Gợi ý theo loại khung giờ (không dò theo tên, xem TIP_BY_TYPE)
  { test: /(?!)/, type: 'work', title: ['Làm việc khoẻ và hiệu quả', 'Work well and stay healthy'], vi: [
    'Chọn 1–3 việc quan trọng nhất và làm việc khó trước khi còn tỉnh táo.',
    'Khi có thể, đổi tư thế hoặc đứng dậy vươn vai sau mỗi giờ.',
    'Uống nước đều và không bỏ bữa giữa ca.',
    'Cuối giờ, ghi lại việc còn dang dở để đầu óc được nghỉ.'
  ], en: ['Pick your 1–3 most important tasks and start with the hardest.', 'When you can, change position or stretch every hour.', 'Drink water regularly and don’t skip your meal.', 'At the end, note unfinished work so your mind can rest.'] },
  { test: /(?!)/, type: 'care', title: ['Lo việc nhà mà vẫn giữ sức', 'Care for your home and yourself'], vi: [
    'Chia việc thành từng phần nhỏ, không cần làm hết trong một lần.',
    'Nhờ người thân cùng chia sẻ việc nhà và việc chăm sóc.',
    'Để dành một khoảng nghỉ ngắn cho riêng mình.'
  ], en: ['Split chores into small parts; you don’t have to finish in one go.', 'Ask family members to share the work.', 'Keep a short break just for yourself.'] }
];
// Các loại này luôn dùng gợi ý theo loại, vì tên khung giờ dễ trùng từ (VD "Học cùng con" không phải buổi tự học)
const TIP_BY_TYPE = { work: 'work', housework: 'care', family: 'care', rest: 'rest', hobby: 'leisure', commute: null };
const TIP_BY_BLOCK = { sleep: 'sleep', leisure: 'leisure', exercise: 'exercise', study: 'study', extra_class: 'study', school: 'study' };
const TIP_BY_CATEGORY = { Study: 'study', Exercise: 'exercise', Rest: 'rest' };

function findTip({ title = '', block_type = null, category = null }) {
  if (Object.hasOwn(TIP_BY_TYPE, block_type || '')) return TASK_TIPS.find(t => t.type === TIP_BY_TYPE[block_type]) || null;
  const byText = TASK_TIPS.find(t => t.test.test(title));
  if (byText) return byText;
  if (block_type === 'meal') return TASK_TIPS.find(t => t.type === 'lunch');
  // "Đi học / đi làm" của người không đi học (VD mẫu "Khác"): gợi ý cho việc làm, không phải cách học bài
  const working = block_type === 'school' && !['student', 'university'].includes(currentJob());
  const type = working ? 'work' : TIP_BY_BLOCK[block_type] || TIP_BY_CATEGORY[category];
  return type ? TASK_TIPS.find(t => t.type === type) : null;
}

function renderTipBox(formId, info, timeText) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.querySelector('.tip-box')?.remove();
  const tip = findTip(info);
  if (!tip) return;
  const box = document.createElement('div');
  box.className = 'tip-box';
  const items = AppState.language === 'en' ? tip.en : tip.vi;
  box.innerHTML = `
    <h4>💡 ${escapeHTML(L(tip.title[0], tip.title[1]))}</h4>
    <ul>${items.map(x => `<li>${escapeHTML(x)}</li>`).join('')}</ul>
    <button type="button" class="link-btn">${L('Hỏi AI gợi ý riêng cho mình', 'Ask the AI for personal tips')}</button>`;
  box.querySelector('button').addEventListener('click', () => {
    document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
    const name = info.title || L(tip.title[0], tip.title[1]);
    sendAiMessage(L(
      `Gợi ý cụ thể cho mình nên làm gì trong "${name}"${timeText ? ` (${timeText})` : ''}, dựa trên sức khoẻ và lịch hôm nay của mình. Trả lời ngắn gọn.`,
      `Give me specific tips for "${name}"${timeText ? ` (${timeText})` : ''} based on my health and today's schedule. Keep it short.`
    ));
  });
  form.prepend(box);
}

// Gắn vào form sửa công việc / khung giờ có sẵn (hàm gốc ở app.js và planning-ui.js)
(function wrapModalsWithTips() {
  if (typeof openTaskModal === 'function') {
    const orig = openTaskModal;
    openTaskModal = function (task = null, ...rest) {
      orig(task, ...rest);
      document.getElementById('taskForm')?.querySelector('.tip-box')?.remove();
      if (task) renderTipBox('taskForm', { title: task.title, category: task.category }, task.start_time ? `${task.start_time}${task.end_time ? '–' + task.end_time : ''}` : '');
    };
    window.openTaskModal = openTaskModal;
  }
  if (typeof openBlockModal === 'function') {
    const orig = openBlockModal;
    openBlockModal = function (block = null) {
      orig(block);
      document.getElementById('blockForm')?.querySelector('.tip-box')?.remove();
      if (block) renderTipBox('blockForm', { title: block.label || '', block_type: block.block_type }, `${block.start_time}–${block.end_time}`);
    };
    window.openBlockModal = openBlockModal;
  }
})();

// ================================================================ NHẮC UỐNG NƯỚC
// Bật/tắt ở Cài đặt ("Nhắc uống nước"). Trong giờ thức (theo giờ dậy/ngủ đã lưu, mặc định 7:00–22:00),
// nhắc một cốc 250 ml 90 phút một lần (xem PLAN trong server/reminders.js), mục tiêu 2.000 ml mỗi ngày. Bấm "Đã uống" để cộng vào
// lượng nước hôm nay ở mục Sức khoẻ thể chất. Không nhắc trong giờ yên tĩnh.
const Water = {
  GLASS_ML: 250,
  GOAL_ML: 2000,
  everyMin: () => (AppState.reminderPlan && AppState.reminderPlan.water_minutes) || 90,
  timer: null,
  state() {
    let st = null;
    try { st = JSON.parse(localStorage.getItem('lifecare_water') || 'null'); } catch (e) {}
    if (!st || st.date !== todayLocal()) st = { date: todayLocal(), ml: 0, last: 0, snoozeUntil: 0 };
    return st;
  },
  save(st) { try { localStorage.setItem('lifecare_water', JSON.stringify(st)); } catch (e) {} },
  wakeWindow() {
    let i = null;
    try { i = (JSON.parse((AppState.user && AppState.user.psych_profile) || '{}') || {}).intake; } catch (e) {}
    const wake = hmToMin((i && i.wake) || '07:00');
    const sleep = hmToMin((i && i.sleep) || '22:00');
    return { start: wake + 30, end: (sleep > wake ? sleep : 1440) - 60 }; // không nhắc ngay khi vừa dậy hay sắp ngủ
  },
  /** Lấy lượng nước đã ghi hôm nay (người dùng có thể đã nhập ở mục Sức khoẻ thể chất). */
  async syncFromServer(st) {
    try {
      const r = await apiRequest('/api/health?limit=3');
      const today = (r.records || []).find(h => h.checkin_date === todayLocal());
      if (today && Number(today.water_ml) > st.ml) st.ml = Number(today.water_ml);
    } catch (e) {}
    return st;
  },
  async check() {
    if (!AppState.token || quietNow() || AppState.settings.remind_water === 0) return;
    const st = Water.state();
    if (st.ml >= Water.GOAL_ML) return;
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const w = Water.wakeWindow();
    if (nowMin < w.start || nowMin > w.end) return;
    if (Date.now() < st.snoozeUntil) return;
    if (st.last && Date.now() - st.last < Water.everyMin() * 60000 - TIMER_SLACK_MS) return;
    // Đúng giờ: tới lúc này trong ngày lẽ ra đã uống bao nhiêu
    const expected = Math.min(Water.GOAL_ML, Math.round(((nowMin - w.start) / Math.max(60, w.end - w.start)) * Water.GOAL_ML));
    st.last = Date.now(); // đặt trước để lần kiểm tra sau (1 phút) không gọi máy chủ lặp lại
    Water.save(st);
    const pushed = () => Water.state().last > st.last; // máy chủ vừa nhắc (push) trong lúc chờ: không nhắc thêm, không ghi đè
    await Water.syncFromServer(st);
    if (pushed()) return;
    Water.save(st);
    if (st.ml >= Water.GOAL_ML || st.ml >= expected + Water.GLASS_ML) return; // đã uống đủ / đi trước tiến độ
    const fun = await reminderMessage('water');
    if (quietNow() || pushed()) return; // vừa vào giờ yên tĩnh / máy chủ vừa nhắc trong lúc chờ
    st.own = Date.now(); // app tự nhắc: push cùng lượt sẽ không kêu thêm (onPushShown)
    Water.save(st);
    Water.show(st, fun ? fun.body.replace(/\s*\([^)]*\)$/, '') : L(`Uống một cốc ${Water.GLASS_ML} ml nhé.`, `Have a ${Water.GLASS_ML} ml glass.`));
  },
  show(st, line) {
    const stack = document.getElementById('reminderStack');
    if (!stack) return;
    stack.querySelector('[data-reminder="water"]')?.remove();
    const card = document.createElement('div');
    card.className = 'reminder-card water';
    card.dataset.reminder = 'water';
    card.innerHTML = `
      <div class="reminder-title">💧 ${L('Đến giờ uống nước', 'Time for water')}</div>
      <div class="reminder-task">${escapeHTML(line)} <span class="muted-text">${st.ml}/${Water.GOAL_ML} ml</span></div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary small" data-w="drank">${L('Đã uống', 'Done')}</button>
        <button type="button" class="btn btn-secondary small" data-w="snooze">${L('Nhắc lại sau 20′', 'Remind in 20′')}</button>
        <button type="button" class="btn-icon small" data-w="close" title="${L('Đóng', 'Close')}">✕</button>
      </div>`;
    card.querySelector('[data-w="drank"]').addEventListener('click', () => { card.remove(); Water.drank(); });
    card.querySelector('[data-w="snooze"]').addEventListener('click', () => {
      const s2 = Water.state();
      s2.snoozeUntil = Date.now() + 20 * 60000;
      s2.last = 0;
      Water.save(s2);
      card.remove();
    });
    card.querySelector('[data-w="close"]').addEventListener('click', () => card.remove());
    stack.prepend(card);
    while (stack.children.length > 3) stack.lastChild.remove();
    if (typeof alertReminder === 'function') alertReminder(`💧 ${L('Đến giờ uống nước', 'Time for water')}`, `${line} (${st.ml}/${Water.GOAL_ML} ml)`, 'water');
  },
  async drank() {
    const st = Water.state();
    st.ml += Water.GLASS_ML;
    st.last = Date.now();
    Water.save(st);
    // Cộng vào lượng nước của check-in sức khoẻ hôm nay (giữ nguyên các mục khác)
    try {
      const r = await apiRequest('/api/health?limit=3');
      const today = (r.records || []).find(h => h.checkin_date === todayLocal());
      const saved = today && Number(today.water_ml) ? Number(today.water_ml) : 0;
      st.ml = Math.max(st.ml, saved + Water.GLASS_ML);
      Water.save(st);
      await apiRequest('/api/health', { method: 'POST', body: JSON.stringify({ ...(today || {}), checkin_date: todayLocal(), water_ml: st.ml }) });
      if (AppState.activeView === 'physical' && typeof loadPhysicalHealth === 'function') loadPhysicalHealth();
    } catch (e) {}
    showToast(st.ml >= Water.GOAL_ML
      ? L(`Tuyệt! Bạn đã uống đủ ${st.ml} ml hôm nay.`, `Great, ${st.ml} ml today. Goal reached.`)
      : L(`Đã ghi ${st.ml}/${Water.GOAL_ML} ml hôm nay.`, `Logged ${st.ml}/${Water.GOAL_ML} ml today.`), 'success');
  },
  start() {
    if (Water.timer) return;
    Water.timer = setInterval(Water.check, 60000);
    setTimeout(Water.check, 5000);
  }
};
document.addEventListener('DOMContentLoaded', () => Water.start());

/** Nội dung lời nhắc từ máy chủ (cùng kho câu với thông báo khi tắt app); null nếu không lấy được. */
async function reminderMessage(kind, slot = '') {
  try { return await apiRequest(`/api/reminders/message?kind=${kind}&slot=${encodeURIComponent(slot)}&language=${AppState.language}`); }
  catch (e) { return null; }
}

// ================================================================ LỜI CHÚC, CÂU ĐÙA, ĐỘNG LỰC TRONG NGÀY
// Giờ gửi: PLAN.cheer_times, nội dung ở server/reminders.js. Bật / tắt ở Cài đặt. Không gửi trong giờ yên tĩnh.
const Cheer = {
  WINDOW_MIN: 30,
  timer: null,
  busy: false,
  shown() {
    try {
      const st = JSON.parse(localStorage.getItem('lifecare_cheer') || 'null');
      if (st && st.date === todayLocal() && Array.isArray(st.slots)) return st.slots;
    } catch (e) {}
    return [];
  },
  markShown(slot) {
    try { localStorage.setItem('lifecare_cheer', JSON.stringify({ date: todayLocal(), slots: [...new Set([...Cheer.shown(), slot])] })); } catch (e) {}
  },
  async check() {
    const s = AppState.settings;
    const times = AppState.reminderPlan && AppState.reminderPlan.cheer_times;
    if (Cheer.busy || !AppState.token || !s || !times || s.remind_cheer === 0 || quietNow()) return;
    const nowMin = hmToMin(nowHM());
    const w = Water.wakeWindow();
    const slot = times.find(x => {
      const at = hmToMin(x);
      return at >= w.start && at <= w.end && nowMin >= at + pushGrace() / 60000 && nowMin < at + Cheer.WINDOW_MIN;
    });
    if (!slot || Cheer.shown().includes(slot)) return;
    Cheer.busy = true;
    try {
      const msg = await reminderMessage('cheer', slot);
      if (!msg || quietNow() || Cheer.shown().includes(slot)) return; // lỗi mạng: lần kiểm tra sau thử lại
      Cheer.markShown(slot);
      Cheer.show(msg);
    } finally { Cheer.busy = false; }
  },
  show({ title, body }) {
    const stack = document.getElementById('reminderStack');
    stack.querySelector('[data-reminder="cheer"]')?.remove();
    const card = document.createElement('div');
    card.className = 'reminder-card cheer';
    card.dataset.reminder = 'cheer';
    card.innerHTML = `
      <div class="cheer-head"><div class="reminder-title">${escapeHTML(title)}</div><button type="button" class="btn-icon small" aria-label="${L('Đóng', 'Close')}">✕</button></div>
      <div class="reminder-task">${escapeHTML(body)}</div>`;
    card.querySelector('button').addEventListener('click', () => card.remove());
    stack.prepend(card);
    while (stack.children.length > 3) stack.lastChild.remove();
    browserNotify(title, body, 'cheer'); // chỉ khi đang ở tab khác, không kêu
  },
  start() {
    if (Cheer.timer) return;
    Cheer.timer = setInterval(Cheer.check, 60000);
    setTimeout(Cheer.check, 8000);
  }
};
document.addEventListener('DOMContentLoaded', () => Cheer.start());

// ================================================================ NGHỈ MẮT, ĐIỂM DANH, CẢM XÚC, HẠN CHÓT, MỤC TIÊU
// Máy chủ quyết định mục nào tới lượt (extraReminders trong server/reminders.js), dùng chung với thông báo khi tắt app.
// Trên máy chỉ nhớ hôm nay đã nhắc mục nào, lúc mấy giờ, để không nhắc lại quá sớm.
const ExtraReminders = {
  EVERY_MS: 5 * 60000,
  timer: null,
  busy: false,
  action: id => ({
    break: L('Đã nghỉ', 'Done'),
    health: L('Điểm danh ngay', 'Check in now'),
    mood: L('Ghi cảm xúc', 'Log my mood'),
    goal: L('Xem mục tiêu', 'View goals')
  }[id] || L('Xem công việc', 'View tasks')),
  state() {
    const user = AppState.user ? AppState.user.id : '';
    try {
      const st = JSON.parse(localStorage.getItem('lifecare_extra') || 'null');
      if (st && st.date === todayLocal() && st.user === user && st.items) return st;
    } catch (e) {}
    return { date: todayLocal(), user, items: {} };
  },
  mark(id, { every, max } = {}) {
    const st = ExtraReminders.state();
    const old = st.items[id] || {};
    const plan = AppState.reminderPlan || {};
    st.items[id] = {
      last: Date.now(), times: (old.times || 0) + 1,
      every: every ?? old.every ?? (id === 'break' ? plan.break_minutes || 120 : 0),
      max: max ?? old.max ?? (id === 'break' ? 16 : 1)
    };
    try { localStorage.setItem('lifecare_extra', JSON.stringify(st)); } catch (e) {}
  },
  /** Những mục vừa nhắc, chưa tới lượt lại. */
  notYet() {
    return Object.entries(ExtraReminders.state().items)
      .filter(([, x]) => x.times >= x.max || Date.now() - x.last < x.every * 60000 + pushGrace() - TIMER_SLACK_MS)
      .map(([id]) => id);
  },
  async check() {
    if (ExtraReminders.busy || !AppState.token || quietNow()) return;
    ExtraReminders.busy = true;
    const user = AppState.user && AppState.user.id;
    try {
      const res = await apiRequest(`/api/reminders/due?skip=${ExtraReminders.notYet().join(',')}&push=${pushGrace() ? 1 : 0}&language=${AppState.language}`);
      if (quietNow() || !AppState.user || AppState.user.id !== user) return; // vừa vào giờ yên tĩnh hoặc đổi tài khoản
      res.checked.forEach(id => ExtraReminders.mark(id, { every: 0, max: 1 }));
      const skip = ExtraReminders.notYet(); // máy chủ có thể vừa gửi push trong lúc chờ
      // Mỗi lượt chỉ hiện một lời nhắc, để mở app ra không bị nhiều thẻ cùng lúc; phần còn lại ở các lượt sau
      const next = res.due.find(x => !skip.includes(x.id));
      if (!next) return;
      ExtraReminders.mark(next.id, next);
      ExtraReminders.show(next);
    } catch (e) { /* lỗi mạng: lượt sau thử lại */ } finally { ExtraReminders.busy = false; }
  },
  /** Loại lời nhắc hiện thành thẻ cảnh báo trong luồng trang (#inlineAlerts) thay vì thẻ nổi che nội dung. */
  INLINE: ['goal'],
  showInline({ id, view, title, body }) {
    const box = document.getElementById('inlineAlerts');
    if (!box) return false;
    const key = `extra-${id}`;
    box.querySelector(`[data-reminder="${key}"]`)?.remove();
    // Đang ở trang Hôm nay và thẻ Trợ lý AI đã xử lý đúng mục tiêu này: không lặp thêm một cảnh báo
    const g = AppState.insightGoal;
    if (id === 'goal' && g && AppState.activeView === 'dashboard' && body.includes(g.title)) return true;
    const card = document.createElement('div');
    card.className = `inline-alert inline-alert-${id}`;
    card.dataset.reminder = key;
    card.setAttribute('role', 'status');
    card.innerHTML = `
      <div class="inline-alert-body">
        <strong>${escapeHTML(title)}</strong>
        <p>${escapeHTML(body)}</p>
      </div>
      <div class="inline-alert-actions">
        <button type="button" class="btn btn-secondary small" data-x="go">${ExtraReminders.action(id)}</button>
        <button type="button" class="btn-icon small" data-x="close" aria-label="${L('Ẩn cảnh báo', 'Dismiss')}">✕</button>
      </div>`;
    card.querySelector('[data-x="go"]').addEventListener('click', () => { card.remove(); navigateToView(view); });
    card.querySelector('[data-x="close"]').addEventListener('click', () => card.remove());
    box.prepend(card);
    while (box.children.length > 2) box.lastChild.remove();
    browserNotify(title, body, key); // chỉ khi đang ở tab khác, không kêu
    return true;
  },
  show({ id, view, title, body }) {
    if (ExtraReminders.INLINE.includes(id) && ExtraReminders.showInline({ id, view, title, body })) return;
    const stack = document.getElementById('reminderStack');
    const key = `extra-${id}`;
    stack.querySelector(`[data-reminder="${key}"]`)?.remove();
    const card = document.createElement('div');
    card.className = 'reminder-card extra';
    card.dataset.reminder = key;
    card.innerHTML = `
      <div class="reminder-title">${escapeHTML(title)}</div>
      <div class="reminder-task">${escapeHTML(body)}</div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary small" data-x="go">${ExtraReminders.action(id)}</button>
        <button type="button" class="btn-icon small" data-x="close" aria-label="${L('Đóng', 'Close')}">✕</button>
      </div>`;
    card.querySelector('[data-x="go"]').addEventListener('click', () => {
      card.remove();
      if (id !== 'break') navigateToView(view);
    });
    card.querySelector('[data-x="close"]').addEventListener('click', () => card.remove());
    stack.prepend(card);
    while (stack.children.length > 3) stack.lastChild.remove();
    browserNotify(title, body, key); // chỉ khi đang ở tab khác, không kêu
  },
  start() {
    if (ExtraReminders.timer) return;
    ExtraReminders.timer = setInterval(ExtraReminders.check, ExtraReminders.EVERY_MS);
    setTimeout(ExtraReminders.check, 20000);
  }
};
document.addEventListener('DOMContentLoaded', () => ExtraReminders.start());
