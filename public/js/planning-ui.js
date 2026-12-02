/**
 * LifeCare – giao diện lập lịch theo khung giờ:
 * - Kế hoạch tháng / tuần / ngày có điều hướng, mật độ hiển thị tự co giãn theo số việc và kích thước màn hình.
 * - Thời gian biểu cố định (time block) thiết lập một lần, tự lặp mỗi tuần.
 * - Mục tiêu lớn: % hoàn thành, cột mốc, ghi tiến độ thêm, dự báo xong sớm/trễ, cảnh báo khả thi.
 * - Khai báo gián đoạn để AI xếp lại lịch.
 * - Nhắc việc khi đến giờ mà chưa xác nhận hoàn thành, nhắc lại sau khoảng thời gian tuỳ chỉnh.
 * Dùng chung các hàm của app.js: apiRequest, showToast, escapeHTML, openTaskModal, toggleTaskStatus,
 * sendAiMessage, navigateToView, todayLocal, localDateStr, L.
 */

const DAY_KEYS_UI = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
// Nhãn hai ngôn ngữ: { key: [tiếng Việt, English] } -> đọc ra theo ngôn ngữ đang chọn.
const bilingual = table => new Proxy(table, {
  get: (obj, key) => (Array.isArray(obj[key]) ? L(obj[key][0], obj[key][1]) : obj[key])
});
const DAY_SHORT = bilingual({ mon: ['T2', 'Mon'], tue: ['T3', 'Tue'], wed: ['T4', 'Wed'], thu: ['T5', 'Thu'], fri: ['T6', 'Fri'], sat: ['T7', 'Sat'], sun: ['CN', 'Sun'] });
const DAY_LONG = bilingual({ mon: ['Thứ Hai', 'Monday'], tue: ['Thứ Ba', 'Tuesday'], wed: ['Thứ Tư', 'Wednesday'], thu: ['Thứ Năm', 'Thursday'], fri: ['Thứ Sáu', 'Friday'], sat: ['Thứ Bảy', 'Saturday'], sun: ['Chủ Nhật', 'Sunday'] });
const metaEntry = (icon, vi, en) => ({ icon, get label() { return L(vi, en); } });
const BLOCK_META = {
  sleep: metaEntry('😴', 'Ngủ nghỉ', 'Sleep'),
  meal: metaEntry('🍽️', 'Ăn uống', 'Meals'),
  school: metaEntry('🏫', 'Đi học / đi làm', 'School / work'),
  extra_class: metaEntry('📘', 'Học thêm', 'Extra class'),
  leisure: metaEntry('🎮', 'Giải trí', 'Leisure'),
  exercise: metaEntry('🏃', 'Tập luyện', 'Exercise'),
  study: metaEntry('📚', 'Tự học', 'Self-study'),
  work: metaEntry('💼', 'Làm việc', 'Work'),
  commute: metaEntry('🚌', 'Di chuyển', 'Commute'),
  housework: metaEntry('🧹', 'Việc nhà', 'Housework'),
  family: metaEntry('👨‍👩‍👧', 'Chăm sóc gia đình', 'Family care'),
  rest: metaEntry('☕', 'Nghỉ ngơi', 'Rest'),
  hobby: metaEntry('🎨', 'Sở thích', 'Hobbies')
};

// Nhãn khung giờ hiện theo nghề đang chọn ở "Thiết lập nhanh". "Khác" giữ bộ nhãn gốc.
const BASE_TYPES = ['sleep', 'meal', 'school', 'extra_class', 'leisure', 'exercise', 'study'];
const JOB_TYPES = {
  student: BASE_TYPES,
  university: [...BASE_TYPES, 'work'],
  worker: ['sleep', 'meal', 'work', 'commute', 'housework', 'family', 'study', 'exercise', 'leisure'],
  freelancer: ['sleep', 'meal', 'work', 'rest', 'study', 'exercise', 'hobby', 'leisure'],
  shift: ['sleep', 'meal', 'work', 'commute', 'rest', 'housework', 'family', 'exercise', 'leisure'],
  homemaker: ['sleep', 'meal', 'housework', 'family', 'rest', 'exercise', 'hobby', 'leisure'],
  retired: ['sleep', 'meal', 'rest', 'hobby', 'housework', 'family', 'exercise', 'leisure'],
  other: BASE_TYPES
};
const JOB_NEW_BLOCK = { worker: 'work', freelancer: 'work', shift: 'work', homemaker: 'housework', retired: 'hobby' };
const jobKey = () => `lifecare_job.${AppState.user ? AppState.user.id : ''}`;

/** Nghề đang chọn: lần chọn trước trên máy này, không có thì theo "Bạn là" trong phiếu giờ giấc. */
function currentJob() {
  let job = null;
  try { job = localStorage.getItem(jobKey()); } catch (e) { /* bỏ qua */ }
  if (!Object.hasOwn(JOB_TYPES, job || '')) {
    try { job = JSON.parse((AppState.user && AppState.user.psych_profile) || '{}').intake?.role; } catch (e) { job = null; }
  }
  return Object.hasOwn(JOB_TYPES, job || '') ? job : 'student';
}
const DISRUPTION_META = {
  incident: metaEntry('🚑', 'Sự cố', 'Incident'),
  class_off: metaEntry('🏖️', 'Nghỉ học', 'Class cancelled'),
  new_work: metaEntry('📥', 'Việc phát sinh', 'New work'),
  unavailable: metaEntry('⛔', 'Không thể thực hiện', 'Unavailable')
};
const CATEGORY_VI = bilingual({ Study: ['Học tập', 'Study'], Work: ['Công việc', 'Work'], Exercise: ['Thể thao', 'Exercise'], Personal: ['Cá nhân', 'Personal'], Rest: ['Nghỉ ngơi', 'Rest'], Other: ['Khác', 'Other'] });
const PRIORITY_VI = bilingual({ high: ['Cao', 'High'], medium: ['Vừa', 'Medium'], low: ['Thấp', 'Low'] });

// ---------------------------------------------------------------- tiện ích ngày giờ
function addDaysStr(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return localDateStr(new Date(y, m - 1, d + n));
}
function dayKeyOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(y, m - 1, d).getDay()];
}
function mondayOf(dateStr) {
  return addDaysStr(dateStr, -DAY_KEYS_UI.indexOf(dayKeyOf(dateStr)));
}
const fmtDM = s => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
const fmtDMY = s => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
const hmToMin = hm => (hm ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) : null);
const minToHM = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const nowHM = () => minToHM(new Date().getHours() * 60 + new Date().getMinutes());
const hoursText = min => {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h} ${L('giờ', 'h')}`;
};
function daysUntil(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - t) / 86400000);
}

function openModal(id) { document.getElementById(id).classList.add('active'); }
function closeModal(id) { document.getElementById(id).classList.remove('active'); }

// ---------------------------------------------------------------- hỏi chọn một trong vài cách làm
/** options: [{ value, label, hint }]. Trả về value đã chọn, hoặc null nếu đóng. */
function askChoice({ title, text = '', options }) {
  return new Promise(resolve => {
    const back = document.activeElement;
    const box = document.createElement('div');
    box.className = 'modal-overlay active choice-overlay';
    box.innerHTML = `
      <div class="modal-content choice-box" role="dialog" aria-modal="true" aria-labelledby="choiceTitle">
        <div class="modal-header"><h3 id="choiceTitle">${escapeHTML(title)}</h3></div>
        ${text ? `<p class="muted-text">${escapeHTML(text)}</p>` : ''}
        <div class="choice-list">
          ${options.map((o, i) => `<button type="button" class="choice-option" data-choice="${i}"><strong>${escapeHTML(o.label)}</strong>${o.hint ? `<small>${escapeHTML(o.hint)}</small>` : ''}</button>`).join('')}
        </div>
        <button type="button" class="btn btn-secondary" data-choice-cancel>${L('Hủy', 'Cancel')}</button>
      </div>`;
    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      box.remove();
      if (back && back.isConnected) back.focus({ preventScroll: true });
      resolve(value);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return done(null); }
      if (e.key !== 'Tab') return;
      const items = [...box.querySelectorAll('button')];
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || !box.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    box.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => done(options[Number(b.dataset.choice)].value)));
    box.querySelector('[data-choice-cancel]').addEventListener('click', () => done(null));
    box.addEventListener('click', e => { if (e.target === box) done(null); });
    document.body.appendChild(box);
    box.querySelector('[data-choice]').focus();
  });
}

// ---------------------------------------------------------------- hoàn tác
// Hiện 5 giây sau mỗi thao tác (rê chuột / focus vào thì tạm dừng đếm). Ctrl+Z / ⌘Z cũng được.
const UNDO_MS = 5000;
let undoAction = null;
let undoTimer = null;

function showUndo(message, action) {
  const bar = document.getElementById('undoBar');
  undoAction = action;
  document.getElementById('undoText').textContent = message;
  bar.hidden = false;
  startUndoTimer();
}
function startUndoTimer() {
  const bar = document.getElementById('undoBar');
  clearTimeout(undoTimer);
  bar.classList.remove('counting');
  void bar.offsetWidth; // chạy lại hiệu ứng đếm ngược từ đầu
  bar.classList.add('counting');
  undoTimer = setTimeout(hideUndo, UNDO_MS);
}
function hideUndo() {
  clearTimeout(undoTimer);
  undoAction = null;
  document.getElementById('undoBar').hidden = true;
}
async function runUndo() {
  const action = undoAction;
  if (!action) return;
  hideUndo();
  try {
    await action();
    showToast(L('Đã hoàn tác.', 'Undone.'), 'success');
  } catch (err) { showToast(err.message, 'error'); }
  refreshActiveView();
  if (typeof refreshReminderTasks === 'function') refreshReminderTasks();
}
function bindUndo() {
  const bar = document.getElementById('undoBar');
  document.getElementById('btnUndo').addEventListener('click', runUndo);
  const pause = () => { clearTimeout(undoTimer); bar.classList.remove('counting'); };
  const resume = () => { if (undoAction) startUndoTimer(); };
  bar.addEventListener('mouseenter', pause);
  bar.addEventListener('mouseleave', resume);
  bar.addEventListener('focusin', pause);
  bar.addEventListener('focusout', resume);
  document.addEventListener('keydown', e => {
    if (!undoAction || e.shiftKey || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return; // đang gõ chữ
    if (document.querySelector('.choice-overlay')) return;
    e.preventDefault();
    runUndo();
  });
}
const undoRoutine = undo => () => apiRequest('/api/routine/undo', { method: 'POST', body: JSON.stringify(undo) });
const undoTasks = undo => () => apiRequest('/api/tasks/restore', { method: 'POST', body: JSON.stringify(undo) });

// ---------------------------------------------------------------- chọn ngày trong tuần
function renderDayPicker(container, selected = DAY_KEYS_UI) {
  container.innerHTML = `
    <div class="day-toggle-row">
      ${DAY_KEYS_UI.map(d => `<button type="button" class="day-toggle ${selected.includes(d) ? 'active' : ''}" data-day="${d}">${DAY_SHORT[d]}</button>`).join('')}
    </div>
    <div class="day-quick">
      <button type="button" data-quick="all">${L('Cả tuần', 'All week')}</button>
      <button type="button" data-quick="weekdays">${L('T2–T6', 'Mon–Fri')}</button>
      <button type="button" data-quick="weekend">${L('T7–CN', 'Sat–Sun')}</button>
    </div>`;
  container.querySelectorAll('.day-toggle').forEach(b => b.addEventListener('click', () => b.classList.toggle('active')));
  container.querySelectorAll('[data-quick]').forEach(b => b.addEventListener('click', () => {
    const set = { all: DAY_KEYS_UI, weekdays: DAY_KEYS_UI.slice(0, 5), weekend: ['sat', 'sun'] }[b.dataset.quick];
    container.querySelectorAll('.day-toggle').forEach(t => t.classList.toggle('active', set.includes(t.dataset.day)));
  }));
}
const pickedDays = container => [...container.querySelectorAll('.day-toggle.active')].map(b => b.dataset.day);

// ================================================================ KẾ HOẠCH: THÁNG / TUẦN / NGÀY
let calendarRenderToken = 0;

function shiftCalendar(dir) {
  const a = AppState.calendarAnchor || todayLocal();
  if (AppState.calendarView === 'month') {
    const [y, m] = a.split('-').map(Number);
    AppState.calendarAnchor = localDateStr(new Date(y, m - 1 + dir, 1));
  } else {
    AppState.calendarAnchor = addDaysStr(a, AppState.calendarView === 'week' ? 7 * dir : dir);
  }
  renderCalendar();
}

function setCalendarView(view, date) {
  AppState.calendarView = view;
  if (date) AppState.calendarAnchor = date;
  document.querySelectorAll('.calendar-view-tabs .view-tab-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-cal-view') === view));
  renderCalendar();
}

async function renderCalendar() {
  const area = document.getElementById('calendarDisplayArea');
  if (!area) return;
  const token = ++calendarRenderToken;
  const view = AppState.calendarView;
  const anchor = AppState.calendarAnchor || (AppState.calendarAnchor = todayLocal());
  area.dataset.view = view;
  const label = document.getElementById('calPeriodLabel');
  renderCalendarLegend(view);

  if (view === 'month') {
    const [y, m] = anchor.split('-').map(Number);
    label.textContent = L(`Tháng ${m}/${y}`, `${m}/${y}`);
    renderMonth(area, y, m - 1);
    return;
  }

  const start = view === 'week' ? mondayOf(anchor) : anchor;
  const end = view === 'week' ? addDaysStr(start, 6) : anchor;
  label.textContent = view === 'week'
    ? `${fmtDM(start)} – ${fmtDMY(end)}`
    : `${DAY_LONG[dayKeyOf(anchor)]}, ${fmtDMY(anchor)}${anchor === todayLocal() ? L(' · hôm nay', ' · today') : ''}`;
  area.innerHTML = `<div class="cal-loading">⌛ ${L('Đang tải lịch...', 'Loading...')}</div>`;
  try {
    const res = await apiRequest(`/api/schedule?start=${start}&end=${end}`);
    if (token !== calendarRenderToken) return; // người dùng đã chuyển sang khoảng khác
    if (view === 'week') renderWeek(area, res.days);
    else renderDay(area, res.days[0]);
  } catch (err) {
    area.innerHTML = `<div class="cal-error">⚠️ ${escapeHTML(err.message)}</div>`;
  }
}

function renderCalendarLegend(view) {
  const el = document.getElementById('calLegend');
  if (!el) return;
  if (view === 'month') { el.innerHTML = ''; return; }
  const show = localStorage.getItem('lifecare_show_blocks') !== '0';
  el.innerHTML = `<label class="inline-check"><input type="checkbox" id="toggleBlocks" ${show ? 'checked' : ''}/> ${L('Hiện khung giờ cố định', 'Show time blocks')}</label>`;
  document.getElementById('toggleBlocks').addEventListener('change', e => {
    localStorage.setItem('lifecare_show_blocks', e.target.checked ? '1' : '0');
    renderCalendar();
  });
}

// Mật độ hiển thị theo số việc nhiều nhất trong một ngày.
function densityFor(maxTasks) {
  if (maxTasks > 8) return 'dense';
  if (maxTasks > 4) return 'compact';
  return 'comfy';
}

function renderMonth(area, year, monthIdx) {
  const first = new Date(year, monthIdx, 1);
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // tuần bắt đầu từ thứ Hai
  const today = todayLocal();
  const byDate = {};
  AppState.tasks.forEach(t => (byDate[t.date] = byDate[t.date] || []).push(t));
  // Số dòng việc hiện trong ô tuỳ theo độ rộng màn hình
  const cellWidth = (area.clientWidth || 700) / 7;
  const maxPills = cellWidth >= 150 ? 3 : cellWidth >= 100 ? 2 : 0;

  let html = `<div class="month-grid">${DAY_KEYS_UI.map(d => `<div class="month-day-header">${DAY_SHORT[d]}</div>`).join('')}`;
  for (let i = 0; i < lead; i++) html += `<div class="month-day-cell empty"></div>`;
  for (let day = 1; day <= daysInMonth; day++) {
    const ds = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const list = (byDate[ds] || []).sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));
    const done = list.filter(t => t.status === 'completed').length;
    html += `
      <button type="button" class="month-day-cell ${ds === today ? 'today' : ''}" data-goto-day="${ds}" title="${L('Xem ngày', 'Open day')} ${fmtDM(ds)}">
        <div class="day-num">${day}${list.length ? `<span class="day-count">${done}/${list.length}</span>` : ''}</div>
        ${maxPills ? list.slice(0, maxPills).map(t => `<div class="day-tasks-pill ${t.status === 'completed' ? 'done' : ''} cat-${t.category.toLowerCase()}">${t.start_time ? t.start_time + ' ' : ''}${escapeHTML(t.title)}</div>`).join('')
          : `<div class="day-dots">${list.slice(0, 6).map(t => `<i class="cat-dot cat-${t.category.toLowerCase()} ${t.status === 'completed' ? 'done' : ''}"></i>`).join('')}</div>`}
        ${maxPills && list.length > maxPills ? `<div class="day-more">+${list.length - maxPills}</div>` : ''}
      </button>`;
  }
  area.innerHTML = monthHintHTML(year, monthIdx, byDate) + html + `</div>`;
  area.querySelector('[data-month-create]')?.addEventListener('click', () => CreateStudio.open());
  area.querySelector('[data-month-add]')?.addEventListener('click', e => openTaskModal(null, e.currentTarget.dataset.monthAdd));
  area.querySelectorAll('[data-goto-day]').forEach(c => c.addEventListener('click', () => setCalendarView('day', c.dataset.gotoDay)));
}

/** Gợi ý phía trên lịch tháng khi tháng này / tháng tới còn trống hoặc mới có vài ngày có việc. */
function monthHintHTML(year, monthIdx, byDate) {
  const month = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const today = todayLocal();
  if (month < today.slice(0, 7)) return ''; // tháng đã qua: không cần mời lên lịch
  const busyDays = Object.keys(byDate).filter(d => d.startsWith(month)).length;
  if (busyDays >= 5) return '';
  const addDate = month === today.slice(0, 7) ? today : `${month}-01`;
  const title = busyDays ? L(`Tháng này mới có ${busyDays} ngày có việc`, `Only ${busyDays} day${busyDays > 1 ? 's' : ''} planned this month`)
    : L('Tháng này chưa có việc nào', 'Nothing planned this month');
  return `
    <div class="month-hint">
      <span class="empty-icon" aria-hidden="true">🗓️</span>
      <div class="month-hint-text"><strong>${title}</strong>
        <p>${L('Cho AI biết mục tiêu để xếp việc vào giờ trống, hoặc tự thêm từng việc.', 'Tell the AI your goal to fill your free time, or add tasks yourself.')}</p></div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary small" data-month-create>${L('Tạo lịch với AI', 'Plan with AI')}</button>
        <button type="button" class="btn btn-secondary small" data-month-add="${addDate}">${L('Thêm việc', 'Add task')}</button>
      </div>
    </div>`;
}

function taskBadges(t, compact) {
  const today = todayLocal();
  const overdue = t.status !== 'completed' && (t.date < today || (t.date === today && t.end_time && t.end_time < nowHM()));
  const goal = t.goal_id && AppState.goals.find(g => g.id === t.goal_id);
  return [
    overdue ? `<span class="badge badge-overdue">${L('Trễ', 'Late')}</span>` : '',
    compact ? '' : `<span class="badge badge-${t.category.toLowerCase()}">${CATEGORY_VI[t.category] || t.category}</span>`,
    !compact && t.priority === 'high' ? `<span class="priority-high">${L('Ưu tiên cao', 'High')}</span>` : '',
    !compact && goal ? `<span class="badge badge-goal">🎯 ${escapeHTML(goal.title)}</span>` : '',
    !compact && t.duration_minutes ? `<span class="muted-text">⏱ ${t.duration_minutes}′</span>` : '',
    !compact && t.deadline ? `<span class="muted-text">⏳ ${L('hạn', 'due')} ${fmtDM(t.deadline)}</span>` : ''
  ].join('');
}

function taskRowHTML(t, compact) {
  return `
    <div class="sched-item task ${t.status === 'completed' ? 'done' : ''} cat-border-${t.category.toLowerCase()}" data-task-id="${t.id}">
      <input type="checkbox" class="task-checkbox" ${t.status === 'completed' ? 'checked' : ''} data-toggle-task="${t.id}" aria-label="${L('Hoàn thành', 'Done')}" />
      <button type="button" class="sched-body" data-edit-task="${t.id}">
        <span class="sched-time">${t.start_time ? `${t.start_time}${t.end_time ? '–' + t.end_time : ''}` : L('Cả ngày', 'All day')}</span>
        <span class="sched-title">${escapeHTML(t.title)}</span>
        <span class="sched-badges">${taskBadges(t, compact)}</span>
      </button>
    </div>`;
}

function bindScheduleItemEvents(root, tasks) {
  root.querySelectorAll('[data-toggle-task]').forEach(cb => cb.addEventListener('change', () => toggleTaskStatus(cb.dataset.toggleTask, cb.checked)));
  root.querySelectorAll('[data-edit-task]').forEach(b => b.addEventListener('click', () => {
    const t = tasks.find(x => x.id === b.dataset.editTask);
    if (t) openTaskModal(t);
  }));
  root.querySelectorAll('[data-add-slot]').forEach(b => b.addEventListener('click', () => {
    const [date, start, end] = b.dataset.addSlot.split('|');
    const endMin = Math.min(hmToMin(start) + 60, end === '24:00' ? 1439 : hmToMin(end));
    openTaskModal(null, date, start, minToHM(endMin));
  }));
  root.querySelectorAll('[data-del-disruption]').forEach(b => b.addEventListener('click', () => deleteDisruption(b.dataset.delDisruption)));
}

function renderWeek(area, days) {
  const today = todayLocal();
  const showBlocks = localStorage.getItem('lifecare_show_blocks') !== '0';
  const maxTasks = Math.max(0, ...days.map(d => d.tasks.length));
  const density = densityFor(maxTasks);
  const compact = density !== 'comfy';
  const allTasks = days.flatMap(d => d.tasks);

  area.innerHTML = `
    <div class="week-grid density-${density}">
      ${days.map(d => {
        const items = [
          // Chế độ tuần: khung giờ cố định gọn một dòng, bỏ "ngủ" cho đỡ rối (chế độ ngày vẫn hiện đủ)
          ...(showBlocks && density !== 'dense' ? d.blocks.filter(b => b.block_type !== 'sleep').map(b => ({ start: b.start, html: `<div class="sched-item block blk-${b.block_type}" title="${escapeHTML(b.label || '')} ${b.start}–${b.end}"><span class="sched-time">${b.start}</span><span class="sched-title">${BLOCK_META[b.block_type]?.icon || ''} ${escapeHTML(b.label || BLOCK_META[b.block_type]?.label || '')}</span></div>` })) : []),
          ...d.disruptions.map(x => ({ start: x.start_time || '00:00', html: `<div class="sched-item disruption"><span class="sched-time">${x.start_time ? `${x.start_time}–${x.end_time}` : L('Cả ngày', 'All day')}</span><span class="sched-title">${DISRUPTION_META[x.kind]?.icon} ${DISRUPTION_META[x.kind]?.label}${x.note && !compact ? ': ' + escapeHTML(x.note) : ''}</span></div>` })),
          ...d.tasks.map(t => ({ start: t.start_time || '00:00', html: taskRowHTML(t, compact) }))
        ].sort((a, b) => a.start.localeCompare(b.start));
        const done = d.tasks.filter(t => t.status === 'completed').length;
        const freeMin = d.free_slots.reduce((s, f) => s + f.minutes, 0);
        return `
          <div class="week-col ${d.date === today ? 'today' : ''} ${d.date < today ? 'past' : ''}">
            <button type="button" class="week-col-head" data-goto-day="${d.date}">
              <strong>${DAY_SHORT[d.weekday]} ${fmtDM(d.date)}</strong>
              <span>${d.tasks.length ? `${done}/${d.tasks.length}` : ''}</span>
            </button>
            <div class="week-col-body">
              ${items.length ? items.map(i => i.html).join('') : `<div class="sched-empty">${L('Trống', 'Free')}</div>`}
            </div>
            ${d.date >= today && freeMin ? `<div class="week-col-free" title="${L('Thời gian trống ngoài khung giờ cố định', 'Free time outside blocks')}">🟢 ${L('Trống', 'Free')} ${hoursText(freeMin)}</div>` : ''}
          </div>`;
      }).join('')}
    </div>`;
  area.querySelectorAll('[data-goto-day]').forEach(b => b.addEventListener('click', () => setCalendarView('day', b.dataset.gotoDay)));
  bindScheduleItemEvents(area, allTasks);
}

function renderDay(area, d) {
  const showBlocks = localStorage.getItem('lifecare_show_blocks') !== '0';
  const density = densityFor(d.tasks.length);
  const items = [
    ...(showBlocks ? d.blocks.map(b => ({ start: b.start, kind: 'block', html: `<div class="sched-item block blk-${b.block_type}"><span class="sched-time">${b.start}–${b.end}</span><span class="sched-title">${BLOCK_META[b.block_type]?.icon || ''} ${escapeHTML(b.label || BLOCK_META[b.block_type]?.label || '')}</span></div>` })) : []),
    ...d.disruptions.map(x => ({ start: x.start_time || '00:00', html: `<div class="sched-item disruption"><span class="sched-time">${x.start_time ? `${x.start_time}–${x.end_time}` : L('Cả ngày', 'All day')}</span><span class="sched-title">${DISRUPTION_META[x.kind]?.icon} ${DISRUPTION_META[x.kind]?.label}${x.note ? ': ' + escapeHTML(x.note) : ''}</span><button type="button" class="btn-icon small" data-del-disruption="${x.id}" title="${L('Xoá gián đoạn', 'Remove')}">✕</button></div>` })),
    ...d.free_slots.map(f => ({ start: f.start, html: `<div class="sched-item free"><span class="sched-time">${f.start}–${f.end}</span><span class="sched-title">${f.kind === 'study_block' ? '📚 ' + L('Còn trống trong giờ tự học', 'Open study time') : '🟢 ' + L('Thời gian trống', 'Free time')} · ${f.minutes}′</span><button type="button" class="btn btn-secondary small" data-add-slot="${d.date}|${f.start}|${f.end}">+ ${L('Thêm việc', 'Add task')}</button></div>` })),
    ...d.tasks.map(t => ({ start: t.start_time || '00:00', html: taskRowHTML(t, density === 'dense') }))
  ].sort((a, b) => a.start.localeCompare(b.start) || (a.kind === 'block' ? -1 : 1));
  const done = d.tasks.filter(t => t.status === 'completed').length;
  area.innerHTML = `
    <div class="day-agenda density-${density}">
      <div class="day-agenda-head">
        <span>${d.tasks.length ? L(`${done}/${d.tasks.length} việc đã xong`, `${done}/${d.tasks.length} done`) : L('Chưa có việc nào', 'No tasks yet')}</span>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary small" id="dayAddTask">+ ${L('Thêm việc', 'Add task')}</button>
          <button type="button" class="btn btn-secondary small" id="dayReportDisruption">⚠️ ${L('Báo gián đoạn ngày này', 'Report disruption')}</button>
        </div>
      </div>
      ${items.length ? items.map(i => i.html).join('') : `<div class="sched-empty">${L('Ngày trống. Thêm việc hoặc nhờ AI phân bổ.', 'Empty day.')}</div>`}
    </div>`;
  document.getElementById('dayAddTask').addEventListener('click', () => openTaskModal(null, d.date));
  document.getElementById('dayReportDisruption').addEventListener('click', () => openDisruptionModal(d.date));
  bindScheduleItemEvents(area, d.tasks);
}

// ================================================================ THỜI GIAN BIỂU (TIME BLOCKS)
let routineBlocks = [];
let routineHorizon = null; // ngày cuối của 6 tháng tới
const isWeekOnlyBlock = b => !!(b && b.start_date && b.end_date);
const viewedWeek = () => AppState.routineAnchor || mondayOf(todayLocal());
const weekRangeText = start => `${fmtDM(start)} – ${fmtDMY(addDaysStr(start, 6))}`;

/** Hỏi áp dụng cho tuần nào. Trả về 'week' | 'all' | null (huỷ). */
function askBlockScope(title, hints = {}) {
  return askChoice({
    title,
    options: [
      { value: 'week', label: L('Chỉ áp dụng tuần này', 'This week only'), hint: hints.week || L(`Tuần ${weekRangeText(viewedWeek())}. Các tuần khác giữ nguyên.`, `${weekRangeText(viewedWeek())}. Other weeks stay the same.`) },
      { value: 'all', label: L('Áp dụng cho mọi tuần', 'Every week'), hint: hints.all || L('Đổi mẫu lặp lại hằng tuần. Tuần nào đã sửa riêng thì giữ nguyên.', 'Changes the weekly pattern. Weeks you edited separately stay as they are.') }
    ]
  });
}
const PX_PER_MIN = 0.5; // chiều cao lưới tuần: 24h = 720px

/**
 * silent = true: tải lại sau khi kéo thả / sửa nhỏ. Giữ nguyên lưới đang hiện (không xoá rồi hiện "Đang tải"),
 * giữ vị trí cuộn, chỉ thay nội dung khi có dữ liệu mới nên không bị giật.
 */
let routineLoadToken = 0;
async function loadRoutine({ silent = false } = {}) {
  AppState.routineAnchor = AppState.routineAnchor || mondayOf(todayLocal());
  const start = AppState.routineAnchor;
  const end = addDaysStr(start, 6);
  document.getElementById('routineWeekLabel').textContent = `${fmtDM(start)} – ${fmtDMY(end)}`;
  document.getElementById('routineTzLabel').textContent = L(`Múi giờ: ${USER_TZ}.`, `Timezone: ${USER_TZ}.`);
  const grid = document.getElementById('routineWeekGrid');
  const hasGrid = !!grid.querySelector('.rw-scroll');
  if (silent && hasGrid) {
    const sc = grid.querySelector('.rw-scroll');
    if (routineKeepScroll == null && sc) routineKeepScroll = sc.scrollTop;
  } else {
    grid.innerHTML = `<div class="cal-loading">⌛ ${L('Đang tải...', 'Loading...')}</div>`;
  }
  const token = ++routineLoadToken;
  try {
    const [r, sch] = await Promise.all([apiRequest('/api/routine'), apiRequest(`/api/schedule?start=${start}&end=${end}`)]);
    if (token !== routineLoadToken) return; // đã có lần tải mới hơn
    if (routineDrag && routineDrag.active) return; // đang kéo dở: không vẽ đè
    routineBlocks = r.blocks || [];
    routineHorizon = r.horizon || null;
    document.getElementById('routineNextWeek').disabled = !!routineHorizon && addDaysStr(start, 7) > routineHorizon;
    renderRoutineScope(start);
    syncQuickSetup();
    syncTemplates();
    renderBlockLegend();
    renderBalance(sch.days);
    renderRoutineGrid(grid, sch.days);
    renderBlockList();
  } catch (err) {
    if (silent && hasGrid) showToast(err.message, 'error');
    else grid.innerHTML = `<div class="cal-error">⚠️ ${escapeHTML(err.message)}</div>`;
  }
}

/** Nói rõ đâu là mẫu lặp hằng tuần, đâu là phần chỉ của tuần đang xem. */
function renderRoutineScope(start) {
  document.getElementById('routineScope').innerHTML =
    `<span><i class="scope-key weekly"></i>${L('Khung giờ lặp lại mọi tuần', 'Repeats every week')}${routineHorizon ? L(` (có sẵn đến ${fmtDMY(routineHorizon)})`, ` (ready until ${fmtDMY(routineHorizon)})`) : ''}</span>` +
    `<span><i class="scope-key week-only"></i>${L(`Viền nét đứt: chỉ tuần ${weekRangeText(start)}`, `Dashed: only ${weekRangeText(start)}`)}</span>` +
    `<span>${L('Khi sửa khung giờ, bạn chọn áp dụng cho tuần này hay mọi tuần.', 'When you edit a block, you choose this week or every week.')}</span>`;
}

/** Khối "Thiết lập nhanh": mở sẵn khi chưa có khung giờ, có rồi thì thu gọn (trừ khi người dùng tự mở). */
function syncQuickSetup() {
  let pref = null;
  try { pref = localStorage.getItem('lifecare_quick_setup'); } catch (e) { /* bỏ qua */ }
  document.getElementById('quickSetup').open = !routineBlocks.length || pref === 'open';
}
function saveQuickSetup(open) {
  try { localStorage.setItem('lifecare_quick_setup', open ? 'open' : 'closed'); } catch (e) { /* bỏ qua */ }
}

// ---------------------------------------------------------------- cân bằng trong tuần
// Việc nhà và chăm sóc gia đình cũng là công việc, nên tính vào thời gian làm
const BALANCE_OF_BLOCK = {
  sleep: 'sleep', school: 'work', extra_class: 'work', study: 'work', work: 'work', housework: 'work', family: 'work',
  leisure: 'rest', rest: 'rest', hobby: 'rest', exercise: 'move'
};
const BALANCE_OF_TASK = { Study: 'work', Work: 'work', Exercise: 'move', Rest: 'rest' };
const shortDuration = min => {
  const m = Math.round(min / 5) * 5;
  if (m < 60) return L(`${m}p`, `${m}m`);
  return `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
};

/**
 * Số phút mỗi nhóm trong từng ngày. Mỗi phút chỉ tính một lần: công việc nằm trong khung "Tự học"
 * không bị cộng đôi.
 */
function weekBalance(days) {
  const perDay = days.map(d => {
    const minutes = new Array(1440).fill(null);
    const fill = (start, end, kind) => minutes.fill(kind, hmToMin(start), end === '24:00' ? 1440 : hmToMin(end));
    d.blocks.forEach(b => fill(b.start, b.end, BALANCE_OF_BLOCK[b.block_type] || null));
    d.tasks.filter(t => t.start_time && t.end_time && t.end_time > t.start_time).forEach(t => fill(t.start_time, t.end_time, BALANCE_OF_TASK[t.category] || null));
    const sum = { date: d.date, sleep: 0, work: 0, rest: 0, move: 0 };
    minutes.forEach(k => { if (k) sum[k]++; });
    return sum;
  });
  const avg = key => perDay.reduce((s, d) => s + d[key], 0) / perDay.length;
  return { perDay, sleep: avg('sleep'), work: avg('work'), rest: avg('rest'), move: avg('move') };
}

function renderBalance(days) {
  const box = document.getElementById('balanceBar');
  const b = weekBalance(days);
  box.hidden = !(b.sleep || b.work || b.rest || b.move);
  if (box.hidden) return;
  const heavy = b.perDay.filter(d => d.work > 600).map(d => DAY_SHORT[dayKeyOf(d.date)]);
  const notes = [];
  if (!b.sleep) notes.push(L('chưa có giờ ngủ', 'no sleep time set'));
  else if (b.sleep < 420) notes.push(L('ngủ dưới 7 giờ', 'under 7 hours of sleep'));
  if (heavy.length) notes.push(L(`học/làm trên 10 giờ: ${heavy.join(', ')}`, `over 10 hours of study/work: ${heavy.join(', ')}`));
  if (b.rest + b.move < 30) notes.push(L('ít thời gian giải trí và vận động', 'little time for leisure and exercise'));
  const overloaded = heavy.length > 0 || (b.sleep > 0 && b.sleep < 420);
  const status = !notes.length ? L('Cân bằng tốt', 'Well balanced')
    : `${overloaded ? L('Có dấu hiệu quá tải', 'Looks overloaded') : L('Cần chú ý', 'Needs attention')}: ${notes.join('; ')}`;
  const item = (cls, label, value) => `<span class="bal-item"><i class="bal-dot ${cls}"></i>${label} <b>${value ? shortDuration(value) : L('chưa có', 'none')}</b></span>`;
  box.className = `balance-bar ${notes.length ? (overloaded ? 'bad' : 'warn') : 'ok'}`;
  box.innerHTML = `
    <div class="bal-items"><span class="bal-title">${L('Trung bình mỗi ngày', 'Daily average')}</span>
      ${item('sleep', L('Ngủ', 'Sleep'), b.sleep)}${item('work', L('Học/Làm', 'Study/Work'), b.work)}${item('rest', L('Giải trí', 'Leisure'), b.rest)}${item('move', L('Vận động', 'Exercise'), b.move)}
    </div>
    <div class="bal-status">${notes.length ? '⚠️' : '✅'} ${escapeHTML(status)}</div>`;
}

let showAllTypes = false; // người dùng bấm "Loại khác" để xem mọi nhãn
function renderBlockLegend() {
  const used = new Set(routineBlocks.map(b => b.block_type));
  const jobTypes = JOB_TYPES[currentJob()];
  const shown = [...jobTypes, ...Object.keys(BLOCK_META).filter(k => !jobTypes.includes(k) && (showAllTypes || used.has(k)))];
  const hasMore = shown.length < Object.keys(BLOCK_META).length;
  const tip = L('Kéo xuống lưới để thêm', 'Drag onto the grid to add');
  const box = document.getElementById('blockLegend');
  box.innerHTML = shown.map(k => [k, BLOCK_META[k]])
    .map(([k, v]) => `<span class="legend-chip blk-${k} chip-drag" data-new-type="${k}" title="${tip}">${v.icon} ${v.label}</span>`).join('') +
    (hasMore || showAllTypes ? `<button type="button" class="legend-more" aria-expanded="${showAllTypes}">${showAllTypes ? L('Thu gọn', 'Show fewer') : L('+ Loại khác', '+ More types')}</button>` : '') +
    `<span class="legend-chip free-chip">🟢 ${L('Trống (AI phân bổ)', 'Free (AI fills)')}</span><span class="legend-chip task-chip chip-drag" data-new-type="task" title="${tip}">✓ ${L('Công việc', 'Task')}</span>`;
  box.querySelectorAll('[data-new-type]').forEach(c => c.addEventListener('pointerdown', e => startChipDrag(e, c)));
  box.querySelector('.legend-more')?.addEventListener('click', () => {
    showAllTypes = !showAllTypes;
    renderBlockLegend();
    document.querySelector('#blockLegend .legend-more')?.focus();
  });
}

// ---------------------------------------------------------------- chọn mẫu theo nghề + xem trước
let jobTemplates = null; // { nghề: [{ key, name, blocks }] } từ server/templates.js
let templateUser = null;

/** Các ngày của một khung giờ: "Cả tuần", "T2–T6" hoặc liệt kê. */
function daysLabel(days) {
  const key = DAY_KEYS_UI.filter(d => days.includes(d)).join(',');
  if (key === DAY_KEYS_UI.join(',')) return L('Cả tuần', 'All week');
  if (key === DAY_KEYS_UI.slice(0, 5).join(',')) return L('T2–T6', 'Mon–Fri');
  if (key === DAY_KEYS_UI.slice(0, 6).join(',')) return L('T2–T7', 'Mon–Sat');
  return key.split(',').map(d => DAY_SHORT[d]).join(', ');
}

/** Nạp danh sách mẫu (một lần) và chọn sẵn nghề của người dùng. */
async function syncTemplates() {
  const userId = AppState.user ? AppState.user.id : null;
  const select = document.getElementById('routineTemplateSelect');
  if (templateUser !== userId) {
    templateUser = userId;
    select.value = currentJob();
  }
  if (!jobTemplates) {
    try { jobTemplates = (await apiRequest('/api/routine/templates')).jobs; } catch (e) { /* vẫn dùng được mẫu mặc định của nghề */ }
  }
  renderVariants();
}

/** Danh sách mẫu của nghề đang chọn. "Khác" không có mẫu, chỉ có các ô tự điền. */
function renderVariants() {
  const job = document.getElementById('routineTemplateSelect').value;
  const select = document.getElementById('routineVariantSelect');
  const list = (job !== 'other' && jobTemplates && jobTemplates[job]) || [];
  const keep = select.value;
  select.hidden = !list.length;
  select.innerHTML = list.map(x => `<option value="${escapeHTML(x.key)}">${escapeHTML(L(x.name[0], x.name[1]))}</option>`).join('');
  if (list.some(x => x.key === keep)) select.value = keep;
  document.getElementById('customSetup').hidden = job !== 'other';
  renderTemplatePreview();
}

function renderTemplatePreview() {
  const box = document.getElementById('templatePreview');
  const job = document.getElementById('routineTemplateSelect').value;
  const variant = ((job !== 'other' && jobTemplates && jobTemplates[job]) || []).find(x => x.key === document.getElementById('routineVariantSelect').value);
  box.hidden = !variant;
  if (!variant) { box.innerHTML = ''; return; }
  const picked = pickedDays(document.getElementById('templateDayPicker'));
  const rows = variant.blocks.map(b => ({ ...b, days: b.days.filter(d => picked.includes(d)) })).filter(b => b.days.length)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  box.innerHTML = rows.length
    ? `<strong>${L('Xem trước mẫu', 'Preview')}</strong><ul>${rows.map(b => `<li class="blk-${b.block_type}"><time>${b.start_time}–${b.end_time}</time><span class="tp-icon" aria-hidden="true">${BLOCK_META[b.block_type].icon}</span><span class="tp-label">${escapeHTML(tr(b.label))}</span><small>${daysLabel(b.days)}</small></li>`).join('')}</ul>`
    : `<p class="muted-text">${L('Mẫu này không có khung giờ nào trong các ngày đã chọn.', 'This template has no blocks on the selected days.')}</p>`;
}

function renderRoutineGrid(grid, days) {
  const today = todayLocal();
  const H = 24 * 60 * PX_PER_MIN;
  const pos = (s, e) => `top:${hmToMin(s) * PX_PER_MIN}px;height:${Math.max(10, ((e === '24:00' ? 1440 : hmToMin(e)) - hmToMin(s)) * PX_PER_MIN)}px`;
  const hours = Array.from({ length: 13 }, (_, i) => i * 2);
  const nowTop = (new Date().getHours() * 60 + new Date().getMinutes()) * PX_PER_MIN;

  grid.innerHTML = `
    <div class="rw-scroll">
      <div class="rw-grid" style="--rw-h:${H}px">
        <div class="rw-axis">${hours.map(h => `<span style="top:${h * 60 * PX_PER_MIN}px">${String(h).padStart(2, '0')}:00</span>`).join('')}</div>
        ${days.map(d => `
          <div class="rw-col ${d.date === today ? 'today' : ''}">
            <div class="rw-head">${DAY_SHORT[d.weekday]}<small>${fmtDM(d.date)}</small></div>
            <div class="rw-body" data-date="${d.date}">
              ${d.blocks.map(b => `<div class="rw-block blk-${b.block_type} ${isMovableBlock(b) ? 'movable' : ''} ${b.week_only ? 'week-only' : ''}" style="${pos(b.start, b.end)}" data-block-id="${escapeHTML(b.id || '')}" data-start="${b.start}" data-end="${b.end}" title="${escapeHTML(b.label || '')} ${b.start}–${b.end}${b.week_only ? ' · ' + L('chỉ tuần này', 'this week only') : ''}${isMovableBlock(b) ? ' · ' + L('Kéo để đổi giờ, kéo mép trên/dưới để đổi giờ bắt đầu/kết thúc, bấm để sửa', 'Drag to move, drag the top/bottom edge to change the start/end time, click to edit') : ''}"><span>${BLOCK_META[b.block_type]?.icon || ''} ${escapeHTML(b.label || '')}</span>${isMovableBlock(b) && spanMin(b.start, b.end) >= 30 ? RESIZE_HANDLES : ''}</div>`).join('')}
              ${d.disruptions.map(x => `<div class="rw-disruption" style="${x.start_time ? pos(x.start_time, x.end_time) : `top:0;height:${H}px`}" title="${DISRUPTION_META[x.kind]?.label}"></div>`).join('')}
              ${d.tasks.filter(t => t.start_time && t.end_time).map(t => `<button type="button" class="rw-task ${t.status === 'completed' ? 'done' : ''}" style="${pos(t.start_time, t.end_time)}" data-edit-task="${t.id}" title="${escapeHTML(t.title)} ${t.start_time}–${t.end_time} · ${L('Kéo để đổi ngày/giờ, kéo mép trên/dưới để đổi giờ bắt đầu/kết thúc', 'Drag to move, drag the top/bottom edge to change the start/end time')}"><span>${escapeHTML(t.title)}</span>${taskSpanMin(t) >= 30 ? RESIZE_HANDLES : ''}</button>`).join('')}
              ${d.date === today ? `<div class="rw-now" style="top:${nowTop}px"></div>` : ''}
            </div>
          </div>`).join('')}
      </div>
    </div>`;
  const allTasks = days.flatMap(d => d.tasks);
  grid.querySelectorAll('[data-edit-task]').forEach(b => {
    b.addEventListener('click', () => {
      if (Date.now() < routineDragClickGuard) return; // vừa kéo xong, không mở form sửa
      const t = allTasks.find(x => x.id === b.dataset.editTask);
      if (t) openTaskModal(t);
    });
    b.addEventListener('pointerdown', e => startRoutineDrag(e, b, grid, allTasks));
  });
  grid.querySelectorAll('.rw-block.movable').forEach(b => {
    b.addEventListener('click', () => {
      if (Date.now() < routineDragClickGuard) return;
      const blk = routineBlocks.find(x => x.id === b.dataset.blockId);
      if (blk) openBlockModal(blk);
    });
    b.addEventListener('pointerdown', e => startBlockDrag(e, b, grid));
  });
  // Giữ nguyên vị trí cuộn sau khi kéo thả; lần đầu cuộn tới khoảng 6h sáng
  const sc = grid.querySelector('.rw-scroll');
  if (sc) sc.scrollTop = routineKeepScroll != null ? routineKeepScroll : 6 * 60 * PX_PER_MIN - 10;
  routineKeepScroll = null;
}

// ---------------------------------------------------------------- kéo thả kế hoạch trong lưới tuần
// Kéo một công việc sang cột ngày khác và/hoặc lên xuống để đổi giờ (bước 15 phút, giữ nguyên thời lượng).
// Kéo mép trên / mép dưới (.rw-resize-top / .rw-resize-bottom) để đổi giờ bắt đầu / kết thúc, giữ nguyên ngày.
// Áp dụng cho cả công việc lẫn khung giờ cố định (trừ giấc ngủ qua đêm).
// Dùng pointer events nên chạy được cả chuột lẫn màn hình cảm ứng.
const DRAG_SNAP_MIN = 15;
// Mục ngắn hơn 30 phút quá thấp để vừa kéo vừa có hai mép kéo, nên chỉ cho di chuyển.
const spanMin = (s, e) => (e === '24:00' ? 1440 : hmToMin(e)) - hmToMin(s);
const taskSpanMin = t => spanMin(t.start_time, t.end_time);
const RESIZE_HANDLES = '<i class="rw-resize rw-resize-top" aria-hidden="true"></i><i class="rw-resize rw-resize-bottom" aria-hidden="true"></i>';
const resizeModeOf = e => (e.target.closest('.rw-resize-top') ? 'resize-start' : e.target.closest('.rw-resize-bottom') ? 'resize-end' : 'move');
let routineDrag = null;
let routineDragClickGuard = 0;
let routineKeepScroll = null;

function startRoutineDrag(e, el, grid, allTasks) {
  if (e.button !== 0 || routineDrag) return;
  const task = allTasks.find(t => t.id === el.dataset.editTask);
  if (!task) return;
  const s = hmToMin(task.start_time);
  let dur = (task.end_time === '24:00' ? 1440 : hmToMin(task.end_time)) - s;
  if (!(dur > 0)) dur = 60;
  const rect = el.getBoundingClientRect();
  routineDrag = {
    kind: 'task', el, task, grid, dur, active: false,
    mode: resizeModeOf(e), start: s,
    fromDate: task.date || el.closest('.rw-body')?.dataset.date,
    x0: e.clientX, y0: e.clientY,
    offX: e.clientX - rect.left, offY: e.clientY - rect.top,
    w: rect.width, h: rect.height,
    ghost: null, preview: null, target: null
  };
  listenRoutineDrag();
}

function listenRoutineDrag() {
  window.addEventListener('pointermove', onRoutineDragMove);
  window.addEventListener('pointerup', onRoutineDragEnd);
  window.addEventListener('pointercancel', cancelRoutineDrag);
  window.addEventListener('keydown', onRoutineDragKey);
}

// Khung giờ cố định kéo được nếu không qua đêm (giấc ngủ 22:30→06:00 bị cắt làm hai đoạn nên giữ nguyên).
function isMovableBlock(b) {
  const src = routineBlocks.find(x => x.id === b.id);
  return !!src && src.end_time > src.start_time;
}

/** Kéo một khung giờ cố định: chỉ đổi thứ này, các thứ khác giữ nguyên. Thả ra thì hỏi: tuần này hay mọi tuần. */
function startBlockDrag(e, el, grid) {
  if (e.button !== 0 || routineDrag) return;
  const block = routineBlocks.find(b => b.id === el.dataset.blockId);
  if (!block) return;
  const s = hmToMin(el.dataset.start);
  const rect = el.getBoundingClientRect();
  routineDrag = {
    kind: 'block', block, el, grid, mode: resizeModeOf(e), active: false,
    dur: spanMin(el.dataset.start, el.dataset.end), start: s,
    fromDate: el.closest('.rw-body')?.dataset.date,
    x0: e.clientX, y0: e.clientY,
    offX: e.clientX - rect.left, offY: e.clientY - rect.top,
    w: rect.width, h: rect.height,
    ghost: null, preview: null, target: null
  };
  listenRoutineDrag();
}

/** Kéo một nhãn ở hàng chú thích xuống lưới để thêm khung giờ (hoặc công việc) mới, mặc định 1 tiếng. */
function startChipDrag(e, chip) {
  if (e.button !== 0 || routineDrag) return;
  const grid = document.getElementById('routineWeekGrid');
  if (!grid.querySelector('.rw-body')) return;
  const rect = chip.getBoundingClientRect();
  routineDrag = {
    kind: 'new', type: chip.dataset.newType, el: chip, grid, mode: 'move', active: false,
    dur: 60, fromDate: null,
    x0: e.clientX, y0: e.clientY,
    offX: e.clientX - rect.left, offY: 0,
    w: rect.width, h: rect.height,
    ghost: null, preview: null, target: null
  };
  listenRoutineDrag();
}

function activateRoutineDrag() {
  const d = routineDrag;
  d.active = true;
  if (d.mode !== 'move') {
    d.preview = document.createElement('div');
    d.preview.className = 'rw-drop-preview';
    d.el.classList.add('resizing');
    document.body.classList.add('rw-resizing');
    return;
  }
  d.ghost = d.el.cloneNode(true);
  d.ghost.removeAttribute('data-edit-task');
  d.ghost.removeAttribute('data-block-id');
  d.ghost.removeAttribute('data-new-type');
  d.ghost.classList.add('rw-task-ghost');
  Object.assign(d.ghost.style, { width: `${d.w}px`, height: `${d.h}px`, top: '0', left: '0' });
  document.body.appendChild(d.ghost);
  d.preview = document.createElement('div');
  d.preview.className = 'rw-drop-preview';
  d.el.classList.add('dragging');
  document.body.classList.add('rw-dragging');
}

function onRoutineDragMove(e) {
  const d = routineDrag;
  if (!d) return;
  if (!d.active) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    activateRoutineDrag();
  }
  e.preventDefault();
  if (d.mode !== 'move') return resizeRoutineItem(d, e);
  d.ghost.style.transform = `translate(${e.clientX - d.offX}px, ${e.clientY - d.offY}px)`;

  // Tự cuộn lưới khi kéo gần mép trên/dưới
  const sc = d.grid.querySelector('.rw-scroll');
  if (sc) {
    const r = sc.getBoundingClientRect();
    // Kéo nhãn từ hàng chú thích: chỉ bật tự cuộn sau khi con trỏ đã vào hẳn trong lưới,
    // để lúc đi ngang qua mép trên lưới không bị trôi.
    if (e.clientY >= r.top + 48 && e.clientY <= r.bottom - 32) d.scrollArmed = true;
    if (d.kind !== 'new' || d.scrollArmed) {
      if (e.clientY >= r.top && e.clientY < r.top + 48) sc.scrollTop -= 14;
      else if (e.clientY <= r.bottom && e.clientY > r.bottom - 32) sc.scrollTop += 14;
    }
  }

  // Cột ngày nằm dưới con trỏ (theo chiều ngang)
  const body = [...d.grid.querySelectorAll('.rw-body')].find(b => {
    const r = b.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX < r.right;
  });
  if (!body) {
    d.target = null;
    d.preview.remove();
    return;
  }
  const top = e.clientY - d.offY - body.getBoundingClientRect().top;
  let start = Math.round(top / PX_PER_MIN / DRAG_SNAP_MIN) * DRAG_SNAP_MIN;
  start = Math.max(0, Math.min(1440 - d.dur, start));
  const end = start + d.dur;
  d.target = { date: body.dataset.date, start: minToHM(start), end: end >= 1440 ? '24:00' : minToHM(end) };
  if (d.preview.parentNode !== body) body.appendChild(d.preview);
  Object.assign(d.preview.style, { top: `${start * PX_PER_MIN}px`, height: `${Math.max(10, d.dur * PX_PER_MIN)}px` });
  d.preview.textContent = `${d.target.start}–${d.target.end}`;
}

function endRoutineDragUI() {
  const d = routineDrag;
  window.removeEventListener('pointermove', onRoutineDragMove);
  window.removeEventListener('pointerup', onRoutineDragEnd);
  window.removeEventListener('pointercancel', cancelRoutineDrag);
  window.removeEventListener('keydown', onRoutineDragKey);
  if (d && d.active) {
    if (d.ghost) d.ghost.remove();
    d.preview.remove();
    d.el.classList.remove('dragging', 'resizing');
    document.body.classList.remove('rw-dragging', 'rw-resizing');
    routineDragClickGuard = Date.now() + 400;
  }
  routineDrag = null;
}

function cancelRoutineDrag() {
  const d = routineDrag;
  // Huỷ khi đang kéo mép: trả lại vị trí và chiều cao cũ
  if (d && d.mode !== 'move' && d.active) {
    d.el.style.top = `${d.start * PX_PER_MIN}px`;
    d.el.style.height = `${Math.max(10, d.dur * PX_PER_MIN)}px`;
  }
  endRoutineDragUI();
}

/**
 * Kéo mép: mép dưới đổi giờ kết thúc, mép trên đổi giờ bắt đầu; đầu còn lại đứng yên.
 * Bước 15 phút, dài tối thiểu 15 phút, trong khoảng 00:00–24:00.
 */
function resizeRoutineItem(d, e) {
  const body = d.el.closest('.rw-body');
  if (!body) return;
  const sc = d.grid.querySelector('.rw-scroll');
  if (sc) {
    const r = sc.getBoundingClientRect();
    if (e.clientY > r.bottom - 32) sc.scrollTop += 14;
    else if (e.clientY < r.top + 48) sc.scrollTop -= 14;
  }
  const y = e.clientY - body.getBoundingClientRect().top;
  const snapped = Math.round(y / PX_PER_MIN / DRAG_SNAP_MIN) * DRAG_SNAP_MIN;
  const origEnd = d.start + d.dur;
  let start = d.start;
  let end = origEnd;
  if (d.mode === 'resize-end') end = Math.max(d.start + DRAG_SNAP_MIN, Math.min(1440, snapped));
  else start = Math.max(0, Math.min(origEnd - DRAG_SNAP_MIN, snapped));
  d.el.style.top = `${start * PX_PER_MIN}px`;
  d.el.style.height = `${Math.max(10, (end - start) * PX_PER_MIN)}px`;
  d.target = { date: d.fromDate, start: minToHM(start), end: end >= 1440 ? '24:00' : minToHM(end), minutes: end - start };
  if (d.preview.parentNode !== body) body.appendChild(d.preview);
  Object.assign(d.preview.style, { top: `${start * PX_PER_MIN}px`, height: `${Math.max(10, (end - start) * PX_PER_MIN)}px` });
  d.preview.textContent = `${d.target.start}–${d.target.end} · ${d.target.minutes}′`;
}
function onRoutineDragKey(e) { if (e.key === 'Escape') cancelRoutineDrag(); }

async function onRoutineDragEnd() {
  const d = routineDrag;
  if (!d) return;
  const { task, target, active } = d;
  endRoutineDragUI();
  if (!active || !target) return; // chỉ là một lần bấm -> để sự kiện click mở form sửa
  if (d.kind === 'block') return dropRoutineBlock(d, target);
  if (d.kind === 'new') return dropNewItem(d, target);
  if (target.date === d.fromDate && target.start === task.start_time && target.end === task.end_time) return;
  const sc0 = d.grid.querySelector('.rw-scroll');
  const undo = undoTasks({ tasks: [{ ...task }] }); // trả lại đúng ngày, giờ và thời lượng cũ

  if (d.mode !== 'move') {
    try {
      await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ start_time: target.start, end_time: target.end, duration_minutes: target.minutes })
      });
      const cached = AppState.tasks.find(t => t.id === task.id);
      if (cached) Object.assign(cached, { start_time: target.start, end_time: target.end, duration_minutes: target.minutes });
      showUndo(L(
        `Đã đổi "${task.title}" thành ${target.start}–${target.end} (${target.minutes} phút).`,
        `"${task.title}" is now ${target.start}–${target.end} (${target.minutes} min).`
      ), undo);
    } catch (err) {
      showToast(err.message, 'error');
    }
    routineKeepScroll = sc0 ? sc0.scrollTop : null;
    loadRoutine({ silent: true });
    return;
  }

  // Cập nhật ngay trên giao diện rồi mới lưu lên máy chủ
  const sc = d.grid.querySelector('.rw-scroll');
  const body = d.grid.querySelector(`.rw-body[data-date="${target.date}"]`);
  if (body) {
    d.el.style.top = `${hmToMin(target.start) * PX_PER_MIN}px`;
    body.appendChild(d.el);
  }
  try {
    await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ date: target.date, start_time: target.start, end_time: target.end })
    });
    const cached = AppState.tasks.find(t => t.id === task.id);
    if (cached) Object.assign(cached, { date: target.date, start_time: target.start, end_time: target.end });
    showUndo(L(
      `Đã chuyển "${task.title}" sang ${DAY_SHORT[dayKeyOf(target.date)]} ${fmtDM(target.date)}, ${target.start}–${target.end}.`,
      `Moved "${task.title}" to ${DAY_SHORT[dayKeyOf(target.date)]} ${fmtDM(target.date)}, ${target.start}–${target.end}.`
    ), undo);
  } catch (err) {
    showToast(err.message, 'error');
  }
  routineKeepScroll = sc ? sc.scrollTop : null;
  loadRoutine({ silent: true });
}

// Khung giờ cố định lưu "HH:MM"; hết lúc 24:00 thì ghi là 00:00 (máy chủ hiểu là kết thúc lúc nửa đêm).
const blockEnd = hm => (hm === '24:00' ? '00:00' : hm);

/** Chữ nói rõ thao tác vừa rồi áp dụng cho tuần nào. */
const scopeText = scope => (scope === 'week'
  ? L(`chỉ tuần ${weekRangeText(viewedWeek())}`, `only ${weekRangeText(viewedWeek())}`)
  : L('mọi tuần', 'every week'));

/** Tải lại lưới tuần, giữ nguyên vị trí cuộn. */
function reloadRoutineGrid() {
  const sc = document.querySelector('#routineWeekGrid .rw-scroll');
  routineKeepScroll = sc ? sc.scrollTop : null;
  loadRoutine({ silent: true });
}

/** Thả một khung giờ cố định: hỏi áp dụng cho tuần này hay mọi tuần (khung riêng của tuần thì khỏi hỏi). */
async function dropRoutineBlock(d, target) {
  const { block } = d;
  const name = block.label || BLOCK_META[block.block_type]?.label || '';
  const toDay = dayKeyOf(target.date);
  if (d.fromDate === target.date && target.start === block.start_time && blockEnd(target.end) === block.end_time) return;
  const where = `${DAY_SHORT[toDay]}, ${target.start}–${target.end}`;
  const scope = isWeekOnlyBlock(block) ? 'week' : await askBlockScope(L(`Đổi "${name}" thành ${where}`, `Change "${name}" to ${where}`));
  if (scope) {
    try {
      const res = await apiRequest(`/api/routine/${encodeURIComponent(block.id)}/move`, {
        method: 'POST',
        body: JSON.stringify({ from_date: d.fromDate, to_date: target.date, start_time: target.start, end_time: blockEnd(target.end), scope })
      });
      showUndo(L(`Đã đổi "${name}" thành ${where} (${scopeText(scope)}).`, `"${name}" is now ${where} (${scopeText(scope)}).`), undoRoutine(res.undo));
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
  reloadRoutineGrid(); // huỷ hoặc lỗi: khung giờ trở về chỗ cũ
}

/** Thả một nhãn từ hàng chú thích: "Công việc" mở form thêm việc, các loại khác tạo khung giờ mới cho thứ đó. */
async function dropNewItem(d, target) {
  if (d.type === 'task') {
    openTaskModal(null, target.date, target.start, target.end === '24:00' ? '23:59' : target.end);
    return;
  }
  const label = BLOCK_META[d.type]?.label || '';
  const where = `${DAY_SHORT[dayKeyOf(target.date)]}, ${target.start}–${target.end}`;
  const scope = await askBlockScope(L(`Thêm "${label}" vào ${where}`, `Add "${label}" on ${where}`), {
    week: L(`Chỉ thêm vào tuần ${weekRangeText(viewedWeek())}.`, `Only added to ${weekRangeText(viewedWeek())}.`),
    all: L('Lặp lại hằng tuần.', 'Repeats every week.')
  });
  if (!scope) return;
  try {
    const res = await apiRequest('/api/routine', {
      method: 'POST',
      body: JSON.stringify({ block_type: d.type, label, start_time: target.start, end_time: blockEnd(target.end), days: [dayKeyOf(target.date)], scope, week_start: viewedWeek() })
    });
    showUndo(L(`Đã thêm "${label}" vào ${where} (${scopeText(scope)}).`, `Added "${label}" on ${where} (${scopeText(scope)}).`), undoRoutine(res.undo));
  } catch (err) {
    showToast(err.message, 'error');
  }
  reloadRoutineGrid();
}

/** Xoá một khung giờ (hỏi tuần này hay mọi tuần). Trả về true nếu đã xoá. */
async function deleteBlock(block) {
  const name = block.label || BLOCK_META[block.block_type]?.label || '';
  const title = L(`Xóa khung giờ "${name}" (${block.start_time}–${block.end_time})?`, `Delete the "${name}" block (${block.start_time}–${block.end_time})?`);
  const scope = isWeekOnlyBlock(block)
    ? (confirm(title) ? 'week' : null)
    : await askBlockScope(title, { all: L('Xóa khỏi mẫu lặp lại hằng tuần, ở tất cả các ngày của khung giờ này.', 'Removes it from the weekly pattern on all its days.') });
  if (!scope) return false;
  try {
    const res = await apiRequest(`/api/routine/${encodeURIComponent(block.id)}?scope=${scope}&week_start=${viewedWeek()}`, { method: 'DELETE' });
    const only = isWeekOnlyBlock(block) ? '' : ` (${scopeText(scope)})`;
    showUndo(L(`Đã xóa khung giờ "${name}"${only}.`, `Deleted the "${name}" block${only}.`), undoRoutine(res.undo));
    reloadRoutineGrid();
    return true;
  } catch (err) {
    showToast(err.message, 'error');
    return false;
  }
}

function renderBlockList() {
  const box = document.getElementById('routineBlockList');
  if (!routineBlocks.length) {
    box.innerHTML = `<p class="muted-text">${L('Chưa có khung giờ nào. Chọn một mẫu ở trên để thiết lập nhanh, hoặc bấm "+ Thêm khung giờ".', 'No blocks yet.')}</p>`;
    return;
  }
  // Khung riêng của tuần khác không liên quan tới tuần đang xem nên không liệt kê
  const shown = routineBlocks.filter(b => !isWeekOnlyBlock(b) || b.start_date === viewedWeek());
  const sorted = shown.sort((a, b) => Object.keys(BLOCK_META).indexOf(a.block_type) - Object.keys(BLOCK_META).indexOf(b.block_type) || a.start_time.localeCompare(b.start_time));
  box.innerHTML = `<div class="block-list">${sorted.map(b => {
    const days = b.days.split(',');
    const overnight = b.end_time <= b.start_time;
    return `
      <div class="block-row blk-border-${b.block_type}">
        <div class="block-row-main">
          <strong>${BLOCK_META[b.block_type]?.icon || ''} ${escapeHTML(b.label || BLOCK_META[b.block_type]?.label)}</strong>
          <span class="muted-text">${b.start_time} → ${b.end_time}${overnight ? L(' (qua đêm)', ' (overnight)') : ''}</span>
          ${isWeekOnlyBlock(b) ? `<span class="badge badge-week-only">${L('Chỉ tuần', 'Only')} ${fmtDM(b.start_date)}–${fmtDM(b.end_date)}</span>` : b.end_date ? `<span class="badge">${L('Đến', 'Until')} ${fmtDMY(b.end_date)}</span>` : ''}
        </div>
        <div class="block-days">${DAY_KEYS_UI.map(d => `<span class="${days.includes(d) ? 'on' : ''}">${DAY_SHORT[d]}</span>`).join('')}</div>
        <div class="btn-row">
          <button type="button" class="btn-icon small" data-edit-block="${b.id}" title="${L('Sửa', 'Edit')}">✎</button>
          <button type="button" class="btn-icon small danger" data-del-block="${b.id}" title="${L('Xoá', 'Delete')}">✕</button>
        </div>
      </div>`;
  }).join('')}</div>`;
  box.querySelectorAll('[data-edit-block]').forEach(b => b.addEventListener('click', () => openBlockModal(routineBlocks.find(x => x.id === b.dataset.editBlock))));
  box.querySelectorAll('[data-del-block]').forEach(b => b.addEventListener('click', () => deleteBlock(routineBlocks.find(x => x.id === b.dataset.delBlock))));
}

// ---------------------------------------------------------------- xoá kế hoạch trong tuần đang xem
// "Kế hoạch" = công việc đã lập trong tuần (bảng tasks). Khung giờ cố định không bị xoá.
let deletePlansTasks = [];

async function openDeletePlansModal() {
  const start = AppState.routineAnchor || mondayOf(todayLocal());
  const end = addDaysStr(start, 6);
  document.getElementById('deletePlansWeekLabel').textContent = L(`Tuần ${fmtDM(start)} – ${fmtDMY(end)}`, `Week ${fmtDM(start)} – ${fmtDMY(end)}`);
  showDeletePlansStep('choice');
  document.getElementById('deleteAllPlansHint').textContent = L('Đang tải...', 'Loading...');
  openModal('deletePlansModal');
  try {
    const sch = await apiRequest(`/api/schedule?start=${start}&end=${end}`);
    deletePlansTasks = sch.days.flatMap(d => d.tasks.map(t => ({ ...t, date: t.date || d.date })));
  } catch (err) {
    deletePlansTasks = [];
    showToast(err.message, 'error');
  }
  const n = deletePlansTasks.length;
  document.getElementById('deleteAllPlansHint').textContent = n
    ? L(`Xóa ${n} kế hoạch đã lập trong tuần này.`, `Delete all ${n} plans made for this week.`)
    : L('Tuần này chưa có kế hoạch nào.', 'There are no plans this week.');
  document.getElementById('btnDeleteAllPlans').disabled = !n;
  document.getElementById('btnDeleteSomePlans').disabled = !n;
}

function showDeletePlansStep(step) {
  document.getElementById('deletePlansChoice').hidden = step !== 'choice';
  document.getElementById('deletePlansPicker').hidden = step !== 'picker';
}

function renderDeletePlansList() {
  const box = document.getElementById('deletePlansList');
  const byDate = {};
  for (const t of deletePlansTasks) (byDate[t.date] = byDate[t.date] || []).push(t);
  const dates = Object.keys(byDate).sort();
  box.innerHTML = dates.length ? dates.map(date => {
    const dayName = DAY_LONG[dayKeyOf(date)];
    const items = byDate[date].sort((a, b) => (a.start_time || '99').localeCompare(b.start_time || '99'));
    return `<div class="delete-plan-day">${dayName} · ${fmtDM(date)}</div>` + items.map(t => `
      <label class="delete-plan-item ${t.status === 'completed' ? 'done' : ''}">
        <input type="checkbox" value="${escapeHTML(t.id)}" />
        <span class="dp-title">${escapeHTML(t.title)}</span>
        <span class="dp-meta">${t.start_time ? `${t.start_time}${t.end_time ? '–' + t.end_time : ''}` : L('Cả ngày', 'All day')}</span>
      </label>`).join('');
  }).join('') : `<p class="muted-text delete-plans-empty">${L('Tuần này chưa có kế hoạch nào.', 'There are no plans this week.')}</p>`;
  box.querySelectorAll('input[type=checkbox]').forEach(c => c.addEventListener('change', updateDeletePlansCount));
  document.getElementById('deletePlansSelectAll').checked = false;
  updateDeletePlansCount();
}

function selectedDeletePlanIds() {
  return [...document.querySelectorAll('#deletePlansList input[type=checkbox]:checked')].map(c => c.value);
}

function updateDeletePlansCount() {
  const n = selectedDeletePlanIds().length;
  const total = deletePlansTasks.length;
  document.getElementById('deletePlansCount').textContent = L(`Đã chọn ${n}/${total}`, `${n}/${total} selected`);
  document.getElementById('deletePlansSelectAll').checked = total > 0 && n === total;
  const btn = document.getElementById('btnDeleteSelectedPlans');
  btn.disabled = !n;
  btn.textContent = n ? L(`Xóa ${n} mục đã chọn`, `Delete ${n} selected`) : L('Xóa mục đã chọn', 'Delete selected');
}

async function deletePlans(ids) {
  if (!ids.length) return;
  try {
    const res = await apiRequest('/api/tasks/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
    closeModal('deletePlansModal');
    showUndo(L(`Đã xóa ${res.deleted} kế hoạch.`, `Deleted ${res.deleted} plans.`), undoTasks(res.undo));
    if (typeof refreshReminderTasks === 'function') refreshReminderTasks();
    loadRoutine({ silent: true });
  } catch (err) { showToast(err.message, 'error'); }
}

function bindDeletePlansUI() {
  document.getElementById('btnDeletePlans').addEventListener('click', openDeletePlansModal);
  document.getElementById('btnDeleteAllPlans').addEventListener('click', () => {
    const n = deletePlansTasks.length;
    if (!n) return;
    if (!confirm(L(`Xóa tất cả ${n} kế hoạch trong tuần này? Bạn có 5 giây để hoàn tác.`, `Delete all ${n} plans this week? You will have 5 seconds to undo.`))) return;
    deletePlans(deletePlansTasks.map(t => t.id));
  });
  document.getElementById('btnDeleteSomePlans').addEventListener('click', () => {
    renderDeletePlansList();
    showDeletePlansStep('picker');
  });
  document.getElementById('btnDeletePlansBack').addEventListener('click', () => showDeletePlansStep('choice'));
  document.getElementById('deletePlansSelectAll').addEventListener('change', e => {
    document.querySelectorAll('#deletePlansList input[type=checkbox]').forEach(c => { c.checked = e.target.checked; });
    updateDeletePlansCount();
  });
  document.getElementById('btnDeleteSelectedPlans').addEventListener('click', () => {
    const ids = selectedDeletePlanIds();
    if (!ids.length) return;
    if (!confirm(L(`Xóa ${ids.length} kế hoạch đã chọn? Bạn có 5 giây để hoàn tác.`, `Delete ${ids.length} selected plans? You will have 5 seconds to undo.`))) return;
    deletePlans(ids);
  });
}

function openBlockModal(block = null) {
  document.getElementById('blockModalTitle').textContent = block ? L('Sửa khung giờ', 'Edit block') : L('Thêm khung giờ', 'Add block');
  document.getElementById('blockIdInput').value = block ? block.id : '';
  // Loại hợp với nghề đang chọn đứng trước, các loại còn lại vẫn chọn được
  const jobTypes = JOB_TYPES[currentJob()];
  document.getElementById('blockType').innerHTML = [...jobTypes, ...Object.keys(BLOCK_META).filter(k => !jobTypes.includes(k))]
    .map(k => `<option value="${k}">${BLOCK_META[k].icon} ${BLOCK_META[k].label}</option>`).join('');
  document.getElementById('blockType').value = block ? block.block_type : JOB_NEW_BLOCK[currentJob()] || 'study';
  document.getElementById('blockLabel').value = block ? (block.label || '') : '';
  document.getElementById('blockStart').value = block ? block.start_time : '19:30';
  document.getElementById('blockEnd').value = block ? block.end_time : '21:00';
  renderDayPicker(document.getElementById('blockDayPicker'), block ? block.days.split(',') : DAY_KEYS_UI.slice(0, 5));
  document.getElementById('btnDeleteBlock').hidden = !block; // chỉ có nút xoá khi đang sửa
  const weekOnly = isWeekOnlyBlock(block);
  const weekStart = viewedWeek();
  document.querySelector('input[name="blockScope"][value="all"]').checked = true;
  document.getElementById('blockScopeSet').hidden = weekOnly;
  document.getElementById('blockScopeWeek').textContent = `(${weekRangeText(weekStart)})`;
  document.getElementById('blockUntil').value = block && !weekOnly ? (block.end_date || '') : '';
  document.getElementById('blockUntil').min = todayLocal();
  document.getElementById('blockUntilGroup').hidden = weekOnly;
  const note = document.getElementById('blockWeekOnlyNote');
  note.hidden = !weekOnly;
  if (weekOnly) note.textContent = L(`Khung giờ này chỉ áp dụng tuần ${weekRangeText(block.start_date)}.`, `This block only applies to ${weekRangeText(block.start_date)}.`);
  openModal('blockModal');
}

/** Xoá khung giờ đang mở trong form sửa. */
async function deleteBlockFromModal() {
  const block = routineBlocks.find(b => b.id === document.getElementById('blockIdInput').value);
  if (block && await deleteBlock(block)) closeModal('blockModal');
}

// ================================================================ MỤC TIÊU & TIẾN ĐỘ
let goalOptionsPromise = null;

/** Nạp danh sách mục tiêu cho ô "Thuộc mục tiêu" trong form công việc. */
function refreshGoalOptions(force = false) {
  if (!goalOptionsPromise || force) {
    goalOptionsPromise = apiRequest('/api/goals').then(res => {
      AppState.goals = res.goals || [];
      const sel = document.getElementById('taskGoal');
      const keep = sel.value;
      sel.innerHTML = `<option value="">${L('— Không thuộc mục tiêu nào —', '— No goal —')}</option>` +
        AppState.goals.filter(g => g.status !== 'done').map(g => `<option value="${g.id}">${escapeHTML(g.title)}</option>`).join('');
      sel.value = keep;
    }).catch(() => {});
  }
  return goalOptionsPromise;
}

function forecastHTML(g) {
  const p = g.progress;
  const f = p.forecast;
  if (f.basis === 'done') return `<div class="forecast good">🎉 ${L('Đã hoàn thành khối lượng dự kiến', 'Planned work completed')}${f.projected_date ? ` (${fmtDM(f.projected_date)})` : ''}</div>`;
  if (!f.projected_date) return `<div class="forecast neutral">🔮 ${L('Chưa đủ dữ liệu để dự báo. Hoàn thành vài việc hoặc ghi tiến độ để có dự báo.', 'Not enough data to forecast yet.')}</div>`;
  let cls = 'neutral';
  let rel = '';
  if (f.days_vs_deadline !== null) {
    if (f.days_vs_deadline > 0) { cls = 'good'; rel = L(` — sớm ${f.days_vs_deadline} ngày so với hạn`, ` — ${f.days_vs_deadline} days early`); }
    else if (f.days_vs_deadline === 0) { cls = 'good'; rel = L(' — đúng hạn', ' — on time'); }
    else { cls = 'bad'; rel = L(` — trễ ${-f.days_vs_deadline} ngày so với hạn`, ` — ${-f.days_vs_deadline} days late`); }
  }
  const basis = f.basis === 'pace'
    ? L(`theo nhịp thực tế ~${p.pace_minutes_per_day} phút/ngày trong 14 ngày qua`, `based on ~${p.pace_minutes_per_day} min/day over 14 days`)
    : L('theo các việc đã xếp lịch', 'based on scheduled tasks');
  return `<div class="forecast ${cls}">🔮 ${L('Dự kiến xong', 'Projected finish')}: <strong>${fmtDMY(f.projected_date)}</strong>${rel}<small> (${basis})</small></div>`;
}

function feasibilityHTML(g) {
  const fz = g.progress.feasibility;
  if (!fz || fz.level === 'ok' || !fz.message) return '';
  const icon = { infeasible: '⛔', overdue: '⏰', behind: '🐢', needs_scheduling: '📅' }[fz.level] || '⚠️';
  return `<div class="feasibility lvl-${fz.level}">${icon} ${escapeHTML(fz.message)}</div>`;
}

function goalCardHTML(g, tasks) {
  const p = g.progress;
  const left = g.deadline ? daysUntil(g.deadline) : null;
  const goalTasks = tasks.filter(t => t.goal_id === g.id).sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
  return `
    <div class="card goal-card status-${g.status}">
      <div class="goal-head">
        <div>
          <h3>${escapeHTML(g.title)}</h3>
          <div class="goal-meta">
            <span class="priority-${g.priority}">${L('Ưu tiên', 'Priority')}: ${PRIORITY_VI[g.priority] || g.priority}</span>
            ${g.deadline ? `<span>⏳ ${L('Hạn', 'Due')} ${fmtDMY(g.deadline)} ${left !== null ? (left >= 0 ? L(`(còn ${left} ngày)`, `(${left} days left)`) : L(`(quá ${-left} ngày)`, `(${-left} days over)`)) : ''}</span>` : `<span>${L('Chưa đặt hạn', 'No deadline')}</span>`}
            ${g.status !== 'active' ? `<span class="badge">${g.status === 'done' ? L('Đã xong', 'Done') : L('Tạm dừng', 'Paused')}</span>` : ''}
          </div>
        </div>
        <div class="goal-percent">${p.percent}%</div>
      </div>

      <div class="goal-bar" role="progressbar" aria-valuenow="${p.percent}" aria-valuemin="0" aria-valuemax="100">
        <div class="goal-bar-fill" style="width:${p.percent}%"></div>
        ${p.milestones.filter(m => m.percent < 100).map(m => `<span class="goal-tick ${m.reached_on ? 'reached' : ''}" style="left:${m.percent}%"></span>`).join('')}
      </div>
      <div class="milestones">
        ${p.milestones.map(m => `<span class="milestone ${m.reached_on ? 'reached' : ''}">${m.reached_on ? '🏁' : '○'} ${m.percent}%${m.reached_on ? ' · ' + fmtDM(m.reached_on) : ''}</span>`).join('')}
      </div>

      <div class="goal-stats">
        <div><b>${hoursText(p.done_minutes)}</b><span>/ ${hoursText(p.planned_minutes)} ${L('đã làm', 'done')}</span></div>
        <div><b>${p.tasks_done}/${p.tasks_total}</b><span>${L('việc hoàn thành', 'tasks done')}</span></div>
        <div><b>${hoursText(p.extra_minutes)}</b><span>${L('làm thêm ngoài lịch', 'extra beyond plan')}</span></div>
        <div><b>${hoursText(p.scheduled_minutes_ahead)}</b><span>${L('đã xếp lịch phía trước', 'scheduled ahead')}</span></div>
      </div>

      ${forecastHTML(g)}
      ${feasibilityHTML(g)}

      <div class="btn-row goal-actions">
        <button type="button" class="btn btn-primary small" data-goal-progress="${g.id}">+ ${L('Ghi thêm tiến độ', 'Log extra work')}</button>
        <button type="button" class="btn btn-accent small" data-goal-ai="${g.id}">✨ ${L('AI chia nhỏ & xếp lịch', 'AI breakdown')}</button>
        <button type="button" class="btn btn-secondary small" data-goal-behind="${g.id}">🐢 ${L('Mình đang bị trễ', "I'm behind")}</button>
        <button type="button" class="btn btn-secondary small" data-goal-edit="${g.id}">✎ ${L('Sửa', 'Edit')}</button>
        <button type="button" class="btn-icon small danger" data-goal-del="${g.id}" title="${L('Xoá mục tiêu', 'Delete goal')}">✕</button>
      </div>

      <details class="goal-tasks" ${goalTasks.length && goalTasks.length <= 6 ? 'open' : ''}>
        <summary>${L('Các việc của mục tiêu', 'Goal tasks')} (${goalTasks.length})</summary>
        ${goalTasks.length ? goalTasks.map(t => `
          <div class="sched-item task ${t.status === 'completed' ? 'done' : ''}">
            <input type="checkbox" class="task-checkbox" ${t.status === 'completed' ? 'checked' : ''} data-toggle-task="${t.id}" />
            <button type="button" class="sched-body" data-edit-task="${t.id}">
              <span class="sched-time">${fmtDM(t.date)} ${t.start_time || ''}</span>
              <span class="sched-title">${escapeHTML(t.title)}</span>
              <span class="sched-badges">${t.duration_minutes ? `⏱ ${t.duration_minutes}′` : ''} ${t.deadline ? `⏳ ${fmtDM(t.deadline)}` : ''} <span class="priority-${t.priority}">${PRIORITY_VI[t.priority] || ''}</span></span>
            </button>
          </div>`).join('') : `<p class="muted-text">${L('Chưa có việc nào. Bấm "AI chia nhỏ & xếp lịch".', 'No tasks yet.')}</p>`}
      </details>
    </div>`;
}

async function loadGoals() {
  const list = document.getElementById('goalsList');
  list.innerHTML = `<div class="card cal-loading">⌛ ${L('Đang tải mục tiêu...', 'Loading goals...')}</div>`;
  try {
    const [res, tasksRes] = await Promise.all([apiRequest('/api/goals'), apiRequest('/api/tasks')]);
    const goals = res.goals || [];
    AppState.goals = goals;
    AppState.tasks = tasksRes.tasks || AppState.tasks;
    const active = goals.filter(g => g.status === 'active');
    const avg = active.length ? Math.round(active.reduce((s, g) => s + g.progress.percent, 0) / active.length) : 0;
    const alerts = active.filter(g => g.progress.feasibility.level !== 'ok').length;
    const extra = goals.reduce((s, g) => s + g.progress.extra_minutes, 0);
    document.getElementById('goalsSummary').innerHTML = `
      <div class="summary-tile"><b>${active.length}</b><span>${L('mục tiêu đang làm', 'active goals')}</span></div>
      <div class="summary-tile"><b>${avg}%</b><span>${L('hoàn thành trung bình', 'average progress')}</span></div>
      <div class="summary-tile ${alerts ? 'warn' : ''}"><b>${alerts}</b><span>${L('cần chú ý', 'need attention')}</span></div>
      <div class="summary-tile"><b>${hoursText(extra)}</b><span>${L('đã làm thêm ngoài lịch', 'extra work logged')}</span></div>`;
    list.innerHTML = goals.length ? goals.map(g => goalCardHTML(g, AppState.tasks)).join('')
      : `<div class="card"><p class="muted-text">${L('Chưa có mục tiêu nào. Tạo một mục tiêu lớn (VD: "Ôn thi IELTS 6.5 trong 2 tháng"), AI sẽ chia nhỏ thành các việc cụ thể.', 'No goals yet.')}</p></div>`;

    list.querySelectorAll('[data-goal-progress]').forEach(b => b.addEventListener('click', () => openProgressModal(b.dataset.goalProgress)));
    list.querySelectorAll('[data-goal-edit]').forEach(b => b.addEventListener('click', () => openGoalModal(goals.find(g => g.id === b.dataset.goalEdit))));
    list.querySelectorAll('[data-goal-ai]').forEach(b => b.addEventListener('click', () => {
      const g = goals.find(x => x.id === b.dataset.goalAi);
      sendAiMessage(L(
        `Hãy chia nhỏ mục tiêu "${g.title}" (id: ${g.id}${g.deadline ? `, hạn ${g.deadline}` : ''}) thành các công việc cụ thể có thời lượng, mức ưu tiên và hạn, rồi xếp vào thời gian trống. Giữ lại các việc đã có.`,
        `Break the goal "${g.title}" (id: ${g.id}${g.deadline ? `, deadline ${g.deadline}` : ''}) into concrete tasks with duration, priority and deadline, then schedule them in free time. Keep existing tasks.`
      ), { intent: 'goal_breakdown' });
    }));
    list.querySelectorAll('[data-goal-behind]').forEach(b => b.addEventListener('click', () => {
      const g = goals.find(x => x.id === b.dataset.goalBehind);
      sendAiMessage(L(
        `Mình đang bị trễ tiến độ mục tiêu "${g.title}" (id: ${g.id}). Hãy điều chỉnh phần còn lại cho hợp lý mà không cần tạo lại toàn bộ lịch.`,
        `I'm behind on the goal "${g.title}" (id: ${g.id}). Please adjust the remaining work sensibly without rebuilding the whole schedule.`
      ), { intent: 'behind_schedule' });
    }));
    list.querySelectorAll('[data-goal-del]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm(L('Xoá mục tiêu này? Các công việc vẫn được giữ lại trong lịch.', 'Delete this goal? Its tasks stay in your planner.'))) return;
      try {
        await apiRequest(`/api/goals/${b.dataset.goalDel}`, { method: 'DELETE' });
        refreshGoalOptions(true);
        loadGoals();
      } catch (err) { showToast(err.message, 'error'); }
    }));
    bindScheduleItemEvents(list, AppState.tasks);
    renderProgressLogs(res.recentLogs || [], goals);
  } catch (err) {
    list.innerHTML = `<div class="card cal-error">⚠️ ${escapeHTML(err.message)}</div>`;
  }
}

function renderProgressLogs(logs, goals) {
  const box = document.getElementById('progressLogList');
  if (!logs.length) { box.innerHTML = `<p class="muted-text">${L('Chưa có ghi nhận nào.', 'Nothing logged yet.')}</p>`; return; }
  box.innerHTML = logs.map(l => {
    const g = goals.find(x => x.id === l.goal_id);
    return `
      <div class="log-row">
        <span class="log-date">${fmtDM(l.log_date)}</span>
        <span class="log-kind ${l.kind}">${l.kind === 'extra' ? L('Làm thêm', 'Extra') : L('Hoàn thành', 'Done')}</span>
        <span class="log-text">${escapeHTML(l.note || '')}${g ? ` <span class="muted-text">· 🎯 ${escapeHTML(g.title)}</span>` : ''}</span>
        <strong>${l.minutes}′</strong>
        ${l.kind === 'extra' ? `<button type="button" class="btn-icon small danger" data-del-log="${l.id}" title="${L('Xoá', 'Delete')}">✕</button>` : '<span></span>'}
      </div>`;
  }).join('');
  box.querySelectorAll('[data-del-log]').forEach(b => b.addEventListener('click', async () => {
    try {
      await apiRequest(`/api/progress/${b.dataset.delLog}`, { method: 'DELETE' });
      loadGoals();
    } catch (err) { showToast(err.message, 'error'); }
  }));
}

function openGoalModal(goal = null) {
  document.getElementById('goalModalTitle').textContent = goal ? L('Sửa mục tiêu', 'Edit goal') : L('Mục tiêu mới', 'New goal');
  document.getElementById('goalIdInput').value = goal ? goal.id : '';
  document.getElementById('goalTitle').value = goal ? goal.title : '';
  document.getElementById('goalDesc').value = goal ? (goal.description || '') : '';
  document.getElementById('goalDeadline').value = goal ? (goal.deadline || '') : '';
  document.getElementById('goalHours').value = goal && goal.estimated_minutes ? Math.round((goal.estimated_minutes / 60) * 10) / 10 : '';
  document.getElementById('goalPriority').value = goal ? goal.priority : 'medium';
  document.getElementById('goalStatus').value = goal ? goal.status : 'active';
  document.getElementById('goalStatusGroup').style.display = goal ? '' : 'none';
  document.getElementById('goalAiRow').style.display = goal ? 'none' : '';
  renderGoalCheck(null);
  openModal('goalModal');
  if (goal) checkGoalForm(0);
}

// ---------------------------------------------------------------- kiểm tra mục tiêu có thực tế không (khi đang gõ)
let goalCheckState = { check: null, accepted: false };
let goalCheckTimer = null;
function renderGoalCheck(check) {
  goalCheckState = { check, accepted: false };
  const box = document.getElementById('goalCheckBox');
  const submit = document.querySelector('#goalForm button[type="submit"]');
  if (submit) submit.disabled = !!(check && check.level === 'impossible');
  if (!box) return;
  if (!check) { box.className = 'cf-check'; box.innerHTML = ''; return; }
  box.className = `cf-check ${check.level}`;
  box.style.marginBottom = '14px';
  box.innerHTML = `<p>${escapeHTML(check.message)}</p>` +
    `<div class="cf-suggest">${(check.suggestions || []).map(s => `<button type="button" class="cf-chip" data-sg="${escapeHTML(s)}">${escapeHTML(s)}</button>`).join('')}` +
    `${check.level === 'unrealistic' ? `<button type="button" class="cf-chip" data-keep>${L('Vẫn giữ mục tiêu này', 'Keep my goal')}</button>` : ''}</div>`;
  box.querySelectorAll('[data-sg]').forEach(b => b.addEventListener('click', () => {
    document.getElementById('goalTitle').value = b.dataset.sg;
    checkGoalForm(0);
  }));
  box.querySelector('[data-keep]')?.addEventListener('click', () => {
    goalCheckState.accepted = true;
    box.className = 'cf-check';
    box.innerHTML = '';
  });
}
function checkGoalForm(delay = 450) {
  clearTimeout(goalCheckTimer);
  goalCheckTimer = setTimeout(async () => {
    const goal = `${document.getElementById('goalTitle').value} ${document.getElementById('goalDesc').value}`.trim();
    if (goal.length < 3) return renderGoalCheck(null);
    try {
      const r = await apiRequest('/api/goal/check', { method: 'POST', body: JSON.stringify({ goal, deadline: document.getElementById('goalDeadline').value || '', language: AppState.language }) });
      renderGoalCheck(r.check);
    } catch (e) { /* mất mạng: máy chủ kiểm tra lại khi lưu */ }
  }, delay);
}
['goalTitle', 'goalDesc', 'goalDeadline'].forEach(id => {
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(id === 'goalDeadline' ? 'change' : 'input', () => checkGoalForm());
  });
});

function openProgressModal(goalId) {
  document.getElementById('progressGoalId').value = goalId;
  document.getElementById('progressMinutes').value = 30;
  document.getElementById('progressDate').value = todayLocal();
  document.getElementById('progressNote').value = '';
  openModal('progressModal');
}

// Dashboard: cảnh báo tính khả thi + tiến độ các mục tiêu đang làm
async function loadGoalAlerts() {
  const box = document.getElementById('dashGoalAlerts');
  if (!box) return;
  try {
    const res = await apiRequest('/api/goals');
    AppState.goals = res.goals || [];
    const active = AppState.goals.filter(g => g.status === 'active');
    if (!active.length) { box.innerHTML = ''; return; }
    const alerts = active.filter(g => g.progress.feasibility.level !== 'ok');
    box.innerHTML = `
      <div class="card goal-alert-card ${alerts.length ? 'has-alert' : ''}">
        <div class="section-head">
          <h4>${L('Tiến độ mục tiêu', 'Goal progress')}</h4>
          <button type="button" class="btn btn-ghost small" id="dashOpenGoals">${L('Xem chi tiết', 'Details')}</button>
        </div>
        ${active.slice(0, 3).map(g => `
          <div class="mini-goal">
            <span>${escapeHTML(g.title)}</span>
            <div class="goal-bar small"><div class="goal-bar-fill" style="width:${g.progress.percent}%"></div></div>
            <strong>${g.progress.percent}%</strong>
          </div>`).join('')}
        ${alerts.map(g => `<div class="feasibility lvl-${g.progress.feasibility.level}" data-goal-id="${g.id}">⚠️ <strong>${escapeHTML(g.title)}:</strong> ${escapeHTML(g.progress.feasibility.message)}
          <div class="ai-fix">
            <button type="button" class="btn-ai" data-fix-goal="${g.id}" aria-label="${escapeHTML(L(`Nhờ AI xử lý mục tiêu ${g.title}`, `Ask AI to fix the goal ${g.title}`))}"><span class="btn-ai-spark" aria-hidden="true">✨</span>${L('Nhờ AI xử lý', 'Ask AI to fix it')}</button>
            <small>${L('AI xem hạn chót và giờ trống, rồi giúp bạn điều chỉnh kế hoạch.', 'AI checks your deadline and free time, then helps adjust the plan.')}</small>
          </div></div>`).join('')}
      </div>`;
    document.getElementById('dashOpenGoals').addEventListener('click', () => navigateToView('goals'));
    if (typeof dedupeGoalAlerts === 'function') dedupeGoalAlerts(); // thẻ AI đã nói về mục tiêu này thì không lặp lại ở đây
    box.querySelectorAll('[data-fix-goal]').forEach(b => b.addEventListener('click', () => {
      const g = active.find(x => x.id === b.dataset.fixGoal);
      sendAiMessage(L(
        `Mục tiêu "${g.title}" (id: ${g.id}) đang có cảnh báo: ${g.progress.feasibility.message} Hãy giúp mình điều chỉnh cho khả thi.`,
        `The goal "${g.title}" (id: ${g.id}) has a warning: ${g.progress.feasibility.message} Please help me make it feasible.`
      ), { intent: 'behind_schedule' });
    }));
  } catch (e) {
    box.innerHTML = '';
  }
}

// ================================================================ GIÁN ĐOẠN
async function openDisruptionModal(date) {
  document.getElementById('disDate').value = date || AppState.calendarAnchor || todayLocal();
  document.getElementById('disKind').value = 'incident';
  document.getElementById('disAllDay').checked = false;
  document.getElementById('disTimeRow').style.display = '';
  const now = new Date();
  document.getElementById('disStart').value = minToHM(Math.min(now.getHours() * 60, 22 * 60));
  document.getElementById('disEnd').value = minToHM(Math.min(now.getHours() * 60 + 120, 23 * 60 + 59));
  document.getElementById('disNote').value = '';
  document.getElementById('disruptionForm').hidden = false;
  document.getElementById('disReplanBox').hidden = true;
  openModal('disruptionModal');
  const box = document.getElementById('disUpcomingList');
  box.innerHTML = '';
  try {
    const res = await apiRequest(`/api/disruptions?start=${todayLocal()}`);
    const list = res.disruptions || [];
    if (list.length) {
      box.innerHTML = `<div class="muted-text" style="margin-bottom:6px;">${L('Gián đoạn sắp tới:', 'Upcoming disruptions:')}</div>` + list.map(x => `
        <div class="sched-item disruption">
          <span class="sched-time">${fmtDM(x.date)} ${x.start_time ? `${x.start_time}–${x.end_time}` : L('cả ngày', 'all day')}</span>
          <span class="sched-title">${DISRUPTION_META[x.kind]?.icon} ${DISRUPTION_META[x.kind]?.label}${x.note ? ': ' + escapeHTML(x.note) : ''}</span>
          <button type="button" class="btn-icon small" data-del-disruption="${x.id}" title="${L('Xoá', 'Remove')}">✕</button>
        </div>`).join('');
      box.querySelectorAll('[data-del-disruption]').forEach(b => b.addEventListener('click', async () => {
        await deleteDisruption(b.dataset.delDisruption);
        b.closest('.sched-item').remove();
      }));
    }
  } catch (e) {}
}

async function deleteDisruption(id) {
  try {
    await apiRequest(`/api/disruptions/${id}`, { method: 'DELETE' });
    showToast(L('Đã xoá gián đoạn.', 'Disruption removed.'));
    if (AppState.activeView === 'planner') renderCalendar();
    if (AppState.activeView === 'routine') loadRoutine({ silent: true });
  } catch (err) { showToast(err.message, 'error'); }
}

/** Đề xuất dời lịch sau gián đoạn (server/insights.js replanAfterDisruption), có nút áp dụng ngay và hoàn tác. */
function showReplanProposal(replan, askChat) {
  const box = document.getElementById('disReplanBox');
  document.getElementById('disruptionForm').hidden = true;
  box.hidden = false;
  box.innerHTML = `
    <div class="replan-head">
      <span class="ai-insight-badge" aria-hidden="true">✨</span>
      <div>
        <strong>${L('AI đã xếp lại giúp bạn', 'AI has re-planned for you')}</strong>
        <p>${escapeHTML(replan.summary)}</p>
      </div>
    </div>
    <ul class="ai-insight-list"></ul>
    ${replan.missing.length ? `<p class="muted-text">${escapeHTML(L(`Chưa tìm được giờ trống cho: ${replan.missing.map(t => t.title).join(', ')}. Bạn có thể nhờ AI trong chat.`, `No free time found for: ${replan.missing.map(t => t.title).join(', ')}. Ask AI in the chat.`))}</p>` : ''}
    <div class="btn-row replan-actions">
      <button type="button" class="btn btn-primary" data-r="apply">✓ ${L('Áp dụng ngay', 'Apply now')}</button>
      <button type="button" class="btn btn-secondary" data-r="chat">${L('Nhờ AI chỉnh trong chat', 'Adjust with AI chat')}</button>
      <button type="button" class="btn btn-ghost" data-r="later">${L('Để sau', 'Later')}</button>
    </div>`;
  renderPlanList(box.querySelector('ul'), { moves: replan.moves });
  box.querySelector('[data-r="apply"]').addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    const res = await applyAiPlan({ moves: replan.moves.map(m => ({ task_id: m.task_id, to: m.to })) });
    closeModal('disruptionModal');
    if (!res) return;
    refreshAfterPlanChange();
    showUndoToast(L(`Đã dời ${res.moved.length} việc.`, `Moved ${res.moved.length} task(s).`), async () => { await undoAiPlan(res.undo); refreshAfterPlanChange(); });
  });
  box.querySelector('[data-r="chat"]').addEventListener('click', () => { closeModal('disruptionModal'); askChat(); });
  box.querySelector('[data-r="later"]').addEventListener('click', () => {
    closeModal('disruptionModal');
    showToast(L('Đã ghi gián đoạn. Các việc vẫn giữ giờ cũ.', 'Disruption saved. Tasks keep their times.'));
  });
}

function refreshAfterPlanChange() {
  if (AppState.activeView === 'dashboard') loadDashboard();
  if (AppState.activeView === 'planner') renderCalendar();
  if (AppState.activeView === 'routine') loadRoutine({ silent: true });
  refreshReminderTasks();
}

/** Thông báo nhỏ có nút Hoàn tác (tự tắt sau 8 giây). */
function showUndoToast(message, onUndo) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast toast-guest';
  toast.innerHTML = `<span aria-hidden="true">✓</span><span>${escapeHTML(message)}</span><button type="button" class="btn btn-secondary small">${L('Hoàn tác', 'Undo')}</button>`;
  toast.querySelector('button').addEventListener('click', () => { toast.remove(); onUndo(); });
  container.appendChild(toast);
  setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, 8000);
}

// ================================================================ TÂM LÝ NỀN
function loadPsychForm() {
  let p = {};
  try { p = JSON.parse((AppState.user && AppState.user.psych_profile) || '{}') || {}; } catch (e) {}
  document.getElementById('psyWillpower').value = String(p.willpower || 3);
  document.getElementById('psyStress').value = String(p.stress_tolerance || 3);
  if (p.motivation_source) document.getElementById('psyMotivation').value = p.motivation_source;
  document.getElementById('psyFocusTime').value = p.best_focus_time || 'morning';
  document.getElementById('psyFocusMinutes').value = p.max_focus_minutes || 45;
  document.getElementById('psyNotes').value = p.notes || '';
}

// ================================================================ CHECK-IN TRẠNG THÁI MỖI NGÀY
async function maybePromptDailyCheckin(doneToday) {
  if (doneToday) return;
  // Đợi hướng dẫn người mới / tour xong; nếu vừa xem chúng thì để lần mở app sau mới hỏi
  if (await AppState.introReady) return;
  if (!AppState.user) return;
  // Đang xem hướng dẫn người mới / đang tạo lịch trình: không bật thêm hộp check-in (hỏi lại lần sau)
  const busy = () => document.querySelector('.onb-overlay, .tour-root') || document.body.classList.contains('studio-open');
  if (busy()) return;
  const key = 'lifecare_checkin_prompted';
  if (localStorage.getItem(key) === todayLocal()) return; // mỗi ngày chỉ tự hỏi một lần
  localStorage.setItem(key, todayLocal());
  setTimeout(() => {
    if (!document.querySelector('.modal-overlay.active') && !busy()) openModal('rapidCheckinModal');
  }, 900);
}

// ================================================================ NHẮC VIỆC
const Reminders = {
  tasks: [],
  timer: null,
  state: null // { date, entries: { taskId: { last, snoozeUntil } } }
};

function reminderState() {
  if (!Reminders.state || Reminders.state.date !== todayLocal()) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('lifecare_reminders') || 'null'); } catch (e) {}
    Reminders.state = saved && saved.date === todayLocal() ? saved : { date: todayLocal(), entries: {} };
  }
  return Reminders.state;
}
const saveReminderState = () => localStorage.setItem('lifecare_reminders', JSON.stringify(Reminders.state));

async function loadReminderSettings() {
  try {
    const res = await apiRequest('/api/user/settings');
    AppState.settings = res.settings;
    AppState.reminderPlan = res.plan;
    syncRemindOff(res.settings);
  } catch (e) {}
}

/** Việc bỏ tích được lưu cả trên máy chủ, để thông báo khi đã tắt app cũng không nhắc việc đó. */
let remindOffTimer = null;
function syncRemindOff(settings) {
  if (remindOffTimer) return; // đang chờ gửi thay đổi mới hơn
  if (settings && settings.remind_off) {
    try { localStorage.setItem('lifecare_remind_off', settings.remind_off); } catch (e) {}
  } else if (remindOffSet().size) uploadRemindOff();
}
function uploadRemindOff() {
  clearTimeout(remindOffTimer);
  remindOffTimer = setTimeout(async () => {
    try { await apiRequest('/api/user/settings', { method: 'PUT', body: JSON.stringify({ remind_off: [...remindOffSet()] }) }); }
    catch (e) { showToast(e.message, 'error'); }
    remindOffTimer = null;
  }, 500);
}

/**
 * Lời chúc, nghỉ mắt, điểm danh...: máy chủ cũng nhắc thiết bị này (Web Push) thì app chờ thêm vài phút để không
 * nhắc hai lần. Công việc và uống nước KHÔNG chờ (phải đúng số phút đã chọn): chống trùng bằng onPushShown.
 */
const PUSH_GRACE_MS = 7 * 60000;
const pushOn = () => typeof PushUI !== 'undefined' && PushUI.isOn();
const pushGrace = () => (pushOn() ? PUSH_GRACE_MS : 0);

/** App vừa TỰ nhắc (own) ngay trước push này: cùng một lượt nhắc, push không cần kêu nữa. */
const isDuplicatePush = (own, at, everyMs) => !!own && at - own < Math.min(everyMs / 2, PUSH_GRACE_MS);

/**
 * Số ms chờ trước lần nhắc tiếp theo, khi đã nhắc `times` lần trong giai đoạn này. Giãn dần (5, 7, 10, 15, 20 phút...)
 * vì chưa bấm "Đã xong" thường là đang bận. Giống taskGap ở server/reminders.js (lịch lấy từ AppState.reminderPlan).
 */
const DEFAULT_NUDGE_GAPS = [5, 7, 10, 15, 20];
const DEFAULT_MISSED_GAPS = [15, 20];
function taskGapMs(ended, times = 1) {
  const plan = AppState.reminderPlan || {};
  const gaps = (ended ? plan.missed_gaps : plan.nudge_gaps) || (ended ? DEFAULT_MISSED_GAPS : DEFAULT_NUDGE_GAPS);
  return gaps[Math.min(Math.max(1, times) - 1, gaps.length - 1)] * 60000;
}

/**
 * Service worker vừa nhận push (lúc `at`). Trả về true nếu push nên im lặng.
 * Push sẽ kêu thì tính là đã nhắc, để app không nhắc lại ngay. Chỉ im lặng khi CHẮC CHẮN app vừa tự nhắc
 * hoặc người dùng không muốn nghe: app chạy nền có thể bị tạm dừng bất cứ lúc nào, không được trông vào "lát nữa app sẽ nhắc".
 */
function onPushShown({ tag, slot, at = Date.now() }) {
  const muted = tag !== 'lifecare-test' && !document.hidden && !remindSoundOn(); // đang xem app và đã tắt âm báo
  const late = Date.now() - at > 60000; // app vừa hết bị tạm dừng, push đã hiện từ trước: chỉ ghi nhớ giờ nhắc
  if (tag === 'water') {
    const st = Water.state();
    if (at < st.snoozeUntil || isDuplicatePush(st.own, at, Water.everyMin() * 60000)) return true;
    st.last = Math.max(st.last, at);
    Water.save(st);
  } else if (tag === 'cheer' && slot) Cheer.markShown(slot);
  else if (String(tag).startsWith('extra-')) ExtraReminders.mark(tag.slice(6));
  else if (String(tag).startsWith('task-')) {
    const id = tag.slice(5);
    const st = reminderState();
    const task = Reminders.tasks.find(x => x.id === id);
    const e = st.entries[id] || (st.entries[id] = {});
    if (at < e.snoozeUntil || remindOffSet().has(id) || (task && task.status === 'completed')) return true;
    if (task && !late) {
      const ended = isPastEnd(task);
      const phase = ended ? 'end' : 'start';
      if (e.phase === phase && isDuplicatePush(e.own, at, taskGapMs(ended, e.count))) return true;
      const times = countIn(e, task);
      // App đang hiện trên màn hình: vẫn cần thẻ có nút "Đã xong"; tiếng thì để thông báo push phát
      if (!document.hidden) showTaskReminder(task, ended, { alert: false, times });
      Object.assign(e, { phase, count: times + 1 });
    }
    e.last = Math.max(e.last || 0, at);
    saveReminderState();
  }
  return muted;
}
/** Số lần đã nhắc việc này trong giai đoạn hiện tại (trong giờ làm / sau khi hết giờ). */
const countIn = (entry, task) => (entry && entry.phase === (isPastEnd(task) ? 'end' : 'start') ? entry.count || 0 : 0);
const isPastEnd = task => hmToMin(nowHM()) >= (task.end_time ? hmToMin(task.end_time) : hmToMin(task.start_time) + (task.duration_minutes || 30));

async function refreshReminderTasks() {
  try {
    const res = await apiRequest(`/api/tasks?date=${todayLocal()}`);
    Reminders.tasks = res.tasks || [];
    checkReminders();
  } catch (e) {}
}

/** Giống inQuiet ở server/reminders.js: chưa có giá trị = 22:00–07:00, xoá trống = không dùng giờ yên tĩnh. */
function inQuietHours(s) {
  const a = s?.quiet_hours_start ?? '22:00', b = s?.quiet_hours_end ?? '07:00';
  if (!a || !b || a === b) return false;
  const now = nowHM();
  return a < b ? now >= a && now < b : now >= a || now < b;
}

/** Lúc này có phải giữ im lặng không. Chưa tải được cài đặt thì coi như có, để không lỡ làm phiền. */
const quietNow = () => !AppState.settings || inQuietHours(AppState.settings);

const TIMER_SLACK_MS = 15000; // bộ đếm 30 giây có thể chạy sớm vài mili giây: không để lần nhắc bị trễ dần
function checkReminders() {
  if (quietNow() || AppState.settings.remind_tasks === 0) return;
  const maxMissed = (AppState.reminderPlan && AppState.reminderPlan.missed.length) || 3;
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const st = reminderState();
  const off = remindOffSet();
  for (const t of Reminders.tasks) {
    if (t.status === 'completed' || !t.start_time || t.date !== todayLocal()) continue;
    if (off.has(t.id)) continue; // người dùng bỏ tích công việc này trong danh sách nhắc
    const start = hmToMin(t.start_time);
    const end = t.end_time ? hmToMin(t.end_time) : start + (t.duration_minutes || 30);
    if (nowMin < start || nowMin > end + 60) continue; // chỉ nhắc từ lúc bắt đầu tới 1 giờ sau khi kết thúc
    const e = st.entries[t.id] || (st.entries[t.id] = {});
    if (e.snoozeUntil && Date.now() < e.snoozeUntil) continue;
    const ended = nowMin >= end;
    const phase = ended ? 'end' : 'start';
    const count = e.phase === phase ? e.count || 0 : 0; // vừa hết giờ: hỏi ngay, không chờ hết khoảng nhắc lại
    if (count && Date.now() - e.last < taskGapMs(ended, count) - TIMER_SLACK_MS) continue;
    if (ended && count >= maxMissed) continue;
    showTaskReminder(t, ended, { times: count });
    Object.assign(e, { last: Date.now(), own: Date.now(), phase, count: count + 1 });
    saveReminderState();
  }
}

/** Câu nhắc công việc, cùng kho câu với máy chủ (AppState.reminderPlan). */
function taskReminderText(t, overdue, times) {
  const plan = AppState.reminderPlan || {};
  const list = overdue ? plan.missed : times ? plan.nudge : null;
  if (!list || !list.length) return '';
  const end = t.end_time || minToHM(Math.min(1439, hmToMin(t.start_time) + (t.duration_minutes || 30)));
  const line = list[(overdue ? times : times - 1) % list.length][AppState.language === 'en' ? 1 : 0];
  return line.replace(/\{(task|end)\}/g, (_, k) => (k === 'task' ? t.title : end));
}

function showTaskReminder(t, overdue, { alert = true, times = 0 } = {}) {
  const stack = document.getElementById('reminderStack');
  // "Nhắc lại sau": khoảng chờ của lần nhắc kế tiếp (lần này là lần thứ times + 1)
  const repeat = Math.round(taskGapMs(overdue, times + 1) / 60000);
  stack.querySelector(`[data-reminder="${t.id}"]`)?.remove();
  const icon = overdue ? '💙' : '⏰';
  const title = overdue ? L('Có vẻ bạn đang bận nhỉ?', 'Looks like you were busy?')
    : times ? L('Việc chưa hoàn thành', 'Not done yet') : L('Đến giờ thực hiện', "It's time");
  const line = taskReminderText(t, overdue, times);
  const card = document.createElement('div');
  card.className = `reminder-card ${overdue ? 'overdue' : ''}`;
  card.dataset.reminder = t.id;
  card.innerHTML = `
    <div class="reminder-title">${icon} ${title}</div>
    ${line ? `<p class="reminder-line">${escapeHTML(line)}</p>` : ''}
    <div class="reminder-task">${escapeHTML(t.title)} <span class="muted-text">${t.start_time}${t.end_time ? '–' + t.end_time : ''}</span></div>
    <div class="btn-row">
      <button type="button" class="btn btn-primary small" data-r="done">✓ ${L('Đã xong', 'Done')}</button>
      <button type="button" class="btn btn-secondary small" data-r="snooze">${L(`Nhắc lại sau ${repeat}′`, `Remind in ${repeat}′`)}</button>
      <button type="button" class="btn-icon small" data-r="close" title="${L('Đóng', 'Close')}">✕</button>
    </div>`;
  card.querySelector('[data-r="done"]').addEventListener('click', () => { toggleTaskStatus(t.id, true); card.remove(); });
  card.querySelector('[data-r="snooze"]').addEventListener('click', () => {
    const st = reminderState();
    st.entries[t.id] = { ...(st.entries[t.id] || {}), snoozeUntil: Date.now() + repeat * 60000, last: Date.now() };
    saveReminderState();
    card.remove();
  });
  card.querySelector('[data-r="close"]').addEventListener('click', () => card.remove());
  stack.prepend(card);
  while (stack.children.length > 3) stack.lastChild.remove();
  if (alert) alertReminder(`${icon} ${title}`, line || `${t.title} (${t.start_time}${t.end_time ? '–' + t.end_time : ''})`, `task-${t.id}`);
}

// ---------------------------------------------------------------- chọn việc cần nhắc + âm báo
// Lưu trên thiết bị (nhắc việc chạy trong trình duyệt của máy này):
// - lifecare_remind_off: mã các công việc đã bỏ tích (mặc định mọi việc có giờ đều được nhắc)
// - lifecare_remind_sound: '1' / '0' (mặc định bật)
function remindOffSet() {
  try { return new Set(JSON.parse(localStorage.getItem('lifecare_remind_off') || '[]')); } catch (e) { return new Set(); }
}
function saveRemindOff(set) {
  try { localStorage.setItem('lifecare_remind_off', JSON.stringify([...set].slice(-100))); } catch (e) {}
  uploadRemindOff();
}
const remindSoundOn = () => { try { return localStorage.getItem('lifecare_remind_sound') !== '0'; } catch (e) { return true; } };

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

/**
 * Nhắc có âm thanh. Thông báo hệ thống (qua service worker) dùng âm báo mặc định của điện thoại
 * và rung, kể cả khi đang mở ứng dụng. Nếu chưa được phép gửi thông báo thì phát tiếng chuông ngắn.
 */
async function alertReminder(title, body, tag) {
  if (quietNow()) return;
  const sound = remindSoundOn();
  const shown = await browserNotify(title, body, tag, { force: sound, sound });
  if (sound && !shown) playReminderChime();
  if (sound && navigator.vibrate) { try { navigator.vibrate([250, 120, 250]); } catch (e) {} }
}

let reminderAudioCtx = null;
function unlockReminderAudio() {
  // Trình duyệt chỉ cho phát âm thanh sau một lần người dùng chạm / bấm
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    reminderAudioCtx = reminderAudioCtx || new AC();
    if (reminderAudioCtx.state === 'suspended') reminderAudioCtx.resume();
  } catch (e) {}
}
function playReminderChime() {
  try {
    unlockReminderAudio();
    const ctx = reminderAudioCtx;
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.02;
    [[880, 0], [1175, 0.18], [880, 0.5], [1175, 0.68]].forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.35, t0 + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.18);
    });
  } catch (e) {}
}

function updateRemindSoundNote() {
  const el = document.getElementById('remindSoundNote');
  if (!el) return;
  let msg;
  if (isIOS() && !isStandalone()) {
    msg = L('Trên iPhone/iPad: bấm Chia sẻ → "Thêm vào MH chính" rồi mở LifeCare từ màn hình chính để nhận thông báo có âm báo của máy.',
      'On iPhone/iPad: tap Share → "Add to Home Screen", then open LifeCare from the home screen to get notifications with the phone\'s sound.');
  } else if (!('Notification' in window)) {
    msg = L('Trình duyệt này không hỗ trợ thông báo hệ thống, ứng dụng sẽ phát tiếng chuông ngắn thay thế.', 'This browser has no system notifications; the app plays a short chime instead.');
  } else if (Notification.permission === 'granted') {
    msg = L('Đã cho phép thông báo: nhắc việc dùng âm báo và rung mặc định của máy. Nếu không nghe thấy, kiểm tra chế độ im lặng hoặc cài đặt thông báo của trình duyệt.',
      'Notifications allowed: reminders use your phone\'s default sound and vibration. If you hear nothing, check silent mode or the browser\'s notification settings.');
  } else if (Notification.permission === 'denied') {
    msg = L('Thông báo đang bị chặn nên chỉ phát được tiếng chuông ngắn khi đang mở ứng dụng. Mở cài đặt trang web để cho phép lại.',
      'Notifications are blocked, so only a short chime plays while the app is open. Allow them again in the site settings.');
  } else {
    msg = L('Bấm "Thử âm báo" và chọn Cho phép để dùng âm báo mặc định của máy.', 'Tap "Test sound" and choose Allow to use your phone\'s default sound.');
  }
  const st = AppState.settings || {};
  let extra = '';
  if (st.remind_tasks === 0) extra = ' ' + L('⚠️ Nhắc công việc đang tắt trong Cài đặt.', '⚠️ Task reminders are turned off in Settings.');
  else if (inQuietHours(st)) extra = ' ' + L(`🌙 Đang trong giờ yên lặng (${st.quiet_hours_start}–${st.quiet_hours_end}) nên tạm không nhắc.`, `🌙 Quiet hours (${st.quiet_hours_start}–${st.quiet_hours_end}): reminders are paused.`);
  el.textContent = msg + ' ' + (pushOn()
    ? L('Máy chủ cũng nhắc thiết bị này khi bạn đã tắt LifeCare.', 'The server also reminds this device when LifeCare is closed.')
    : L('Nhắc việc chỉ chạy khi LifeCare đang mở. Muốn được nhắc cả khi tắt app, bật "Nhắc cả khi đã tắt app" trong Cài đặt.', 'Reminders only run while LifeCare is open. To get them when it is closed, turn on reminders when closed in Settings.')) + extra;
}

async function renderTodayReminderPicker() {
  const box = document.getElementById('todayRemindList');
  if (!box) return;
  box.innerHTML = `<p class="muted-text">${L('Đang tải...', 'Loading...')}</p>`;
  await refreshReminderTasks();
  const off = remindOffSet();
  const tasks = Reminders.tasks.filter(t => t.date === todayLocal())
    .sort((a, b) => (a.start_time || '99').localeCompare(b.start_time || '99'));
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  if (!tasks.length) {
    box.innerHTML = `<p class="muted-text">${L('Hôm nay chưa có công việc nào.', 'No tasks today.')}</p>`;
  } else {
    box.innerHTML = tasks.map(t => {
      const done = t.status === 'completed';
      const noTime = !t.start_time;
      const end = t.end_time ? hmToMin(t.end_time) : (t.start_time ? hmToMin(t.start_time) + (t.duration_minutes || 30) : 0);
      const past = !noTime && nowMin > end + 60;
      const note = done ? L('đã xong', 'done') : noTime ? L('chưa có giờ', 'no time set') : past ? L('đã qua', 'passed') : '';
      return `
        <label class="today-remind-item ${done || noTime || past ? 'muted' : ''}">
          <input type="checkbox" value="${escapeHTML(t.id)}" ${off.has(t.id) || done || noTime ? '' : 'checked'} ${done || noTime ? 'disabled' : ''} />
          <span class="tr-time">${t.start_time || '--:--'}</span>
          <span class="tr-title">${escapeHTML(t.title)}</span>
          ${note ? `<span class="tr-note">${note}</span>` : ''}
        </label>`;
    }).join('');
    box.querySelectorAll('input[type=checkbox]').forEach(c => c.addEventListener('change', () => {
      const set = remindOffSet();
      if (c.checked) set.delete(c.value); else set.add(c.value);
      saveRemindOff(set);
      syncRemindAllBox();
    }));
  }
  document.getElementById('remindSoundToggle').checked = remindSoundOn();
  syncRemindAllBox();
  updateRemindSoundNote();
}

function syncRemindAllBox() {
  const boxes = [...document.querySelectorAll('#todayRemindList input[type=checkbox]:not(:disabled)')];
  const all = document.getElementById('todayRemindAll');
  all.disabled = !boxes.length;
  all.checked = boxes.length > 0 && boxes.every(b => b.checked);
  all.indeterminate = boxes.some(b => b.checked) && !all.checked;
}

function bindTodayReminderPicker() {
  document.getElementById('notifBellBtn')?.addEventListener('click', renderTodayReminderPicker);
  document.getElementById('todayRemindAll').addEventListener('change', e => {
    const set = remindOffSet();
    document.querySelectorAll('#todayRemindList input[type=checkbox]:not(:disabled)').forEach(c => {
      c.checked = e.target.checked;
      if (c.checked) set.delete(c.value); else set.add(c.value);
    });
    saveRemindOff(set);
    syncRemindAllBox();
  });
  document.getElementById('remindSoundToggle').addEventListener('change', e => {
    try { localStorage.setItem('lifecare_remind_sound', e.target.checked ? '1' : '0'); } catch (err) {}
    if (e.target.checked) unlockReminderAudio();
  });
  document.getElementById('btnTestReminderSound').addEventListener('click', async () => {
    unlockReminderAudio();
    if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch (e) {}
      updateNotifPermissionText();
      updateRemindSoundNote();
    }
    const shown = await browserNotify(L('🔔 Thử âm báo LifeCare', '🔔 LifeCare test sound'),
      L('Bạn sẽ nghe âm báo này khi đến giờ công việc đã chọn.', 'You will hear this when a selected task is due.'), 'lifecare-test', { force: true, sound: true });
    if (!shown) playReminderChime();
    if (navigator.vibrate) { try { navigator.vibrate([250, 120, 250]); } catch (e) {} }
  });
  // Mở khoá âm thanh ở lần chạm đầu tiên để tiếng chuông dự phòng phát được về sau
  window.addEventListener('pointerdown', unlockReminderAudio, { once: true });
}

/**
 * Thông báo hệ thống. Mặc định chỉ hiện khi đang ở tab khác; force = hiện cả khi đang mở app.
 * sound = để máy phát âm báo + rung mặc định (silent: false, renotify). Trả về true nếu đã hiện.
 */
async function browserNotify(title, body, tag, { force = false, sound = false } = {}) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  if (!document.hidden && !force) return false;
  if (tag !== 'lifecare-test' && quietNow()) return false; // chỉ nút "Thử âm báo" do người dùng bấm mới được qua
  const opts = { body, tag, icon: '/icons/icon-192.svg', badge: '/icons/icon-192.svg', silent: !sound, renotify: sound, requireInteraction: sound };
  if (sound) opts.vibrate = [250, 120, 250];
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      // Đóng thông báo cũ cùng loại trước, để lần nhắc lại vẫn hiện và kêu trên mọi máy
      try { (await reg.getNotifications({ tag })).forEach(n => n.close()); } catch (e) {}
      await reg.showNotification(title, opts);
      return true;
    }
  } catch (e) {}
  try { new Notification(title, opts); return true; } catch (e) { return false; }
}

function updateNotifPermissionText() {
  const el = document.getElementById('notifPermissionText');
  const btn = document.getElementById('btnEnableBrowserNotif');
  if (!el) return;
  if (!('Notification' in window)) {
    el.textContent = L('Trình duyệt này không hỗ trợ thông báo. Nhắc nhở vẫn hiện trong ứng dụng.', 'Notifications not supported; reminders still show in the app.');
    btn.style.display = 'none';
  } else if (Notification.permission === 'granted') {
    el.textContent = L('✅ Đã bật thông báo trình duyệt (hiện khi bạn đang ở tab khác).', '✅ Browser notifications on.');
    btn.style.display = 'none';
  } else if (Notification.permission === 'denied') {
    el.textContent = L('Bạn đã chặn thông báo. Mở cài đặt trang web của trình duyệt để cho phép lại.', 'Notifications blocked in browser settings.');
    btn.style.display = 'none';
  } else {
    el.textContent = L('Thông báo trình duyệt đang tắt. Nhắc nhở chỉ hiện trong ứng dụng.', 'Browser notifications off.');
    btn.style.display = '';
  }
}

function startReminderEngine() {
  if (Reminders.timer) return;
  Reminders.timer = setInterval(checkReminders, 30000);
  // Định kỳ lấy lại cài đặt (giờ yên tĩnh có thể vừa đổi trên máy khác) rồi danh sách việc hôm nay
  setInterval(() => { if (AppState.token) loadReminderSettings().then(refreshReminderTasks); }, 5 * 60000);
  // Điện thoại tạm dừng bộ đếm khi app chạy nền: quay lại app thì kiểm tra ngay
  document.addEventListener('visibilitychange', () => { if (!document.hidden && AppState.token) loadReminderSettings().then(() => { refreshReminderTasks(); Water.check(); Cheer.check(); ExtraReminders.check(); }); });
  navigator.serviceWorker?.addEventListener('message', e => {
    if (e.data && e.data.type === 'lifecare-push') {
      let silent = false;
      try { silent = onPushShown(e.data); } finally { e.ports[0]?.postMessage({ silent }); } // lỗi gì thì push vẫn kêu
    }
    if (e.data && e.data.type === 'lifecare-open') openReminderUrl(e.data.url);
  });
}

/** Bấm vào thông báo: mở đúng trang ("/?view=mental"). clean = xoá tham số khỏi thanh địa chỉ sau khi dùng. */
const REMINDER_VIEWS = ['dashboard', 'planner', 'goals', 'physical', 'mental'];
function openReminderUrl(href, clean = false) {
  let url;
  try { url = new URL(href, location.origin); } catch (e) { return; }
  const view = url.searchParams.get('view');
  if (!view) return;
  if (clean) {
    url.searchParams.delete('view');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  if (AppState.token && REMINDER_VIEWS.includes(view)) navigateToView(view);
}

function afterLoginInit() {
  if (typeof PushUI !== 'undefined') PushUI.refresh();
  loadReminderSettings().then(refreshReminderTasks);
  refreshGoalOptions(true);
  openReminderUrl(location.href, true);
}

// ================================================================ GẮN SỰ KIỆN
function bindPlanningUI() {
  // Đóng modal bằng nút ✕
  document.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.closeModal)));

  // Kế hoạch: điều hướng
  document.getElementById('calPrevBtn').addEventListener('click', () => shiftCalendar(-1));
  document.getElementById('calNextBtn').addEventListener('click', () => shiftCalendar(1));
  document.getElementById('calTodayBtn').addEventListener('click', () => { AppState.calendarAnchor = todayLocal(); renderCalendar(); });
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (AppState.activeView === 'planner' && AppState.calendarView === 'month') renderCalendar(); }, 250);
  });

  // Gián đoạn
  document.getElementById('btnOpenDisruption').addEventListener('click', () => openDisruptionModal());
  document.getElementById('btnDashDisruption')?.addEventListener('click', () => openDisruptionModal(todayLocal()));
  document.getElementById('disAllDay').addEventListener('change', e => {
    document.getElementById('disTimeRow').style.display = e.target.checked ? 'none' : '';
  });
  document.getElementById('disruptionForm').addEventListener('submit', async e => {
    e.preventDefault();
    const allDay = document.getElementById('disAllDay').checked;
    const body = {
      kind: document.getElementById('disKind').value,
      date: document.getElementById('disDate').value,
      start_time: allDay ? null : document.getElementById('disStart').value,
      end_time: allDay ? null : document.getElementById('disEnd').value,
      note: document.getElementById('disNote').value.trim()
    };
    const aiReplan = document.getElementById('disAiReplan').checked;
    body.ai_replan = aiReplan;
    try {
      const res = await apiRequest('/api/disruptions', { method: 'POST', body: JSON.stringify(body) });
      const affected = res.affectedTasks || [];
      refreshAfterPlanChange();
      const askChat = () => {
        const when = allDay ? L('cả ngày', 'all day') : `${body.start_time}–${body.end_time}`;
        const affectedList = affected.map(t => `"${t.title}" (id ${t.id})`).join(', ');
        sendAiMessage(L(
          `Mình vừa khai báo gián đoạn: ${DISRUPTION_META[body.kind].label} ngày ${fmtDMY(body.date)} (${when})${body.note ? '. ' + body.note : ''}. ` +
          (affected.length ? `Các việc bị ảnh hưởng: ${affectedList}. ` : '') +
          'Hãy xếp lại giúp mình theo mức ưu tiên, hạn chót và năng lượng hôm nay.',
          `I just reported a disruption: ${DISRUPTION_META[body.kind].label} on ${fmtDMY(body.date)} (${when})${body.note ? '. ' + body.note : ''}. ` +
          (affected.length ? `Affected tasks: ${affectedList}. ` : '') +
          'Please re-plan them by priority, deadline and my energy today.'
        ), { intent: 'disruption' });
      };
      // AI đã có phương án dời cụ thể: hiện ngay trong hộp thoại để xem và áp dụng
      if (aiReplan && res.replan && res.replan.moves.length) {
        showReplanProposal(res.replan, askChat);
        return;
      }
      closeModal('disruptionModal');
      showToast(L(`Đã ghi gián đoạn. ${affected.length} việc bị ảnh hưởng.`, `Saved. ${affected.length} tasks affected.`));
      if (aiReplan && (affected.length || body.kind === 'new_work')) askChat();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Thời gian biểu
  bindUndo();
  bindDeletePlansUI();
  renderDayPicker(document.getElementById('templateDayPicker'));
  renderDayPicker(document.getElementById('customBusyDays'), DAY_KEYS_UI.slice(0, 5));
  const templateSelect = document.getElementById('routineTemplateSelect');
  templateSelect.addEventListener('change', () => {
    try { localStorage.setItem(jobKey(), templateSelect.value); } catch (e) { /* bỏ qua */ }
    renderVariants();
    renderBlockLegend();
  });
  const variantSelect = document.getElementById('routineVariantSelect');
  variantSelect.addEventListener('change', renderTemplatePreview);
  document.getElementById('templateDayPicker').addEventListener('click', () => setTimeout(renderTemplatePreview)); // sau khi nút ngày đổi trạng thái
  const quickSetup = document.getElementById('quickSetup');
  quickSetup.querySelector('summary').addEventListener('click', () => saveQuickSetup(!quickSetup.open)); // click chạy trước khi đổi trạng thái
  document.querySelectorAll('input[name="blockScope"]').forEach(r => r.addEventListener('change', () => {
    document.getElementById('blockUntilGroup').hidden = document.querySelector('input[name="blockScope"]:checked').value === 'week';
  }));
  document.getElementById('btnAddBlock').addEventListener('click', () => openBlockModal());
  document.getElementById('routinePrevWeek').addEventListener('click', () => { AppState.routineAnchor = addDaysStr(AppState.routineAnchor, -7); loadRoutine(); });
  document.getElementById('routineNextWeek').addEventListener('click', () => { AppState.routineAnchor = addDaysStr(AppState.routineAnchor, 7); loadRoutine(); });
  document.getElementById('btnAiAllocate').addEventListener('click', () => {
    const start = AppState.routineAnchor || mondayOf(todayLocal());
    const from = start < todayLocal() ? todayLocal() : start;
    sendAiMessage(L(
      `Hãy phân bổ thời gian trống từ ${fmtDMY(from)} đến ${fmtDMY(addDaysStr(start, 6))} theo mục tiêu và thói quen của mình. Đừng lấp kín mọi khoảng trống.`,
      `Please fill my free time from ${fmtDMY(from)} to ${fmtDMY(addDaysStr(start, 6))} based on my goals and habits. Don't fill every gap.`
    ), { intent: 'allocate_free_time' });
  });
  document.getElementById('btnApplyTemplate').addEventListener('click', async () => {
    const days = pickedDays(document.getElementById('templateDayPicker'));
    if (!days.length) return showToast(L('Chọn ít nhất một ngày.', 'Pick at least one day.'), 'error');
    const replace = document.getElementById('routineTemplateReplace').checked;
    const val = id => document.getElementById(id).value;
    const custom = templateSelect.value === 'other' ? {
      wake: val('customWake'), sleep: val('customSleep'), busy_label: val('customBusyLabel').trim(),
      busy_start: val('customBusyStart'), busy_end: val('customBusyEnd'), busy_days: pickedDays(document.getElementById('customBusyDays'))
    } : undefined;
    if (replace && routineBlocks.length && !confirm(L('Thay toàn bộ thời gian biểu hiện tại bằng mẫu này?', 'Replace your current blocks with this template?'))) return;
    try {
      const res = await apiRequest('/api/routine/template', {
        method: 'POST',
        body: JSON.stringify({ template: (!variantSelect.hidden && variantSelect.value) || templateSelect.value, days, replace, custom })
      });
      saveQuickSetup(false); // thiết lập xong thì thu gọn để lưới tuần lên cao
      showUndo(L(`Đã thêm ${res.created} khung giờ, lặp lại mỗi tuần.`, `${res.created} blocks added, repeating every week.`) +
        (res.skipped ? L(` Bỏ qua ${res.skipped} khung giờ bị trùng.`, ` ${res.skipped} overlapping blocks skipped.`) : ''), undoRoutine(res.undo));
      loadRoutine({ silent: true });
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btnDeleteBlock').addEventListener('click', deleteBlockFromModal);
  document.getElementById('blockForm').addEventListener('submit', async e => {
    e.preventDefault();
    const id = document.getElementById('blockIdInput').value;
    const body = {
      block_type: document.getElementById('blockType').value,
      label: document.getElementById('blockLabel').value.trim(),
      start_time: document.getElementById('blockStart').value,
      end_time: document.getElementById('blockEnd').value,
      days: pickedDays(document.getElementById('blockDayPicker'))
    };
    if (!body.days.length) return showToast(L('Chọn ít nhất một ngày.', 'Pick at least one day.'), 'error');
    const weekOnly = isWeekOnlyBlock(routineBlocks.find(b => b.id === id));
    if (!weekOnly) {
      body.scope = document.querySelector('input[name="blockScope"]:checked').value;
      body.week_start = viewedWeek();
      if (body.scope === 'all') body.until = document.getElementById('blockUntil').value || null;
    }
    try {
      const res = await apiRequest(id ? `/api/routine/${id}` : '/api/routine', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      closeModal('blockModal');
      showUndo(L(`Đã lưu khung giờ (${scopeText(weekOnly ? 'week' : body.scope)}).`, `Block saved (${scopeText(weekOnly ? 'week' : body.scope)}).`), undoRoutine(res.undo));
      reloadRoutineGrid();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Mục tiêu
  document.getElementById('btnNewGoal').addEventListener('click', () => openGoalModal());
  document.getElementById('goalForm').addEventListener('submit', async e => {
    e.preventDefault();
    const id = document.getElementById('goalIdInput').value;
    const hours = parseFloat(document.getElementById('goalHours').value);
    const body = {
      title: document.getElementById('goalTitle').value.trim(),
      description: document.getElementById('goalDesc').value.trim(),
      deadline: document.getElementById('goalDeadline').value || null,
      estimated_minutes: hours > 0 ? Math.round(hours * 60) : null,
      priority: document.getElementById('goalPriority').value
    };
    if (id) body.status = document.getElementById('goalStatus').value;
    if (goalCheckState.check && goalCheckState.check.level === 'impossible') return;
    if (goalCheckState.accepted) body.accept_unrealistic = true;
    try {
      const res = await apiRequest(id ? `/api/goals/${id}` : '/api/goals', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      closeModal('goalModal');
      refreshGoalOptions(true);
      if (AppState.activeView === 'goals') loadGoals();
      if (!id && document.getElementById('goalAiBreakdown').checked) {
        const g = res.goal;
        sendAiMessage(L(
          `Mình vừa tạo mục tiêu "${g.title}" (id: ${g.id})${g.deadline ? `, hạn ${g.deadline}` : ''}${g.estimated_minutes ? `, ước tính ${Math.round(g.estimated_minutes / 60)} giờ` : ''}.` +
          `${g.description ? ' Chi tiết: ' + g.description + '.' : ''} Hãy chia nhỏ thành các công việc cụ thể (thời lượng, ưu tiên, hạn) và xếp vào thời gian trống.` +
          `${g.estimated_minutes ? '' : ' Ước lượng luôn tổng thời lượng và cập nhật cho mục tiêu.'}`,
          `I just created the goal "${g.title}" (id: ${g.id})${g.deadline ? `, deadline ${g.deadline}` : ''}${g.estimated_minutes ? `, estimated ${Math.round(g.estimated_minutes / 60)} hours` : ''}.` +
          `${g.description ? ' Details: ' + g.description + '.' : ''} Please break it into concrete tasks (duration, priority, deadline) and schedule them in free time.` +
          `${g.estimated_minutes ? '' : ' Also estimate the total time and update the goal.'}`
        ), { intent: 'goal_breakdown' });
      }
    } catch (err) {
      if (err.data && err.data.goalCheck) renderGoalCheck(err.data.goalCheck); // máy chủ chặn: hiện lý do và gợi ý ngay trong form
      else showToast(err.message, 'error');
    }
  });
  document.getElementById('progressForm').addEventListener('submit', async e => {
    e.preventDefault();
    const goalId = document.getElementById('progressGoalId').value;
    try {
      const res = await apiRequest(`/api/goals/${goalId}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          minutes: Number(document.getElementById('progressMinutes').value),
          date: document.getElementById('progressDate').value,
          note: document.getElementById('progressNote').value.trim()
        })
      });
      closeModal('progressModal');
      const p = res.goal.progress;
      showToast(L(`Đã ghi! Mục tiêu đạt ${p.percent}%.`, `Logged! Goal at ${p.percent}%.`));
      loadGoals();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Tâm lý nền
  document.getElementById('psychForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/user/profile', {
        method: 'PUT',
        body: JSON.stringify({
          psych_profile: {
            willpower: Number(document.getElementById('psyWillpower').value),
            stress_tolerance: Number(document.getElementById('psyStress').value),
            motivation_source: document.getElementById('psyMotivation').value,
            best_focus_time: document.getElementById('psyFocusTime').value,
            max_focus_minutes: Number(document.getElementById('psyFocusMinutes').value),
            notes: document.getElementById('psyNotes').value.trim()
          }
        })
      });
      AppState.user = res.user;
      showToast(L('Đã lưu tâm lý nền.', 'Baseline saved.'));
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Chọn việc cần nhắc hôm nay + âm báo
  bindTodayReminderPicker();

  // Quyền thông báo trình duyệt
  document.getElementById('btnEnableBrowserNotif').addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    await Notification.requestPermission();
    updateNotifPermissionText();
  });
}
