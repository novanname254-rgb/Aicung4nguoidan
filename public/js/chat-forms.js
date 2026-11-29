/**
 * Phiếu điền ngay trong khung chat (dùng chung cho trợ lý AI ✨ và màn hình "Tạo lịch trình").
 * AI không hỏi từng mốc giờ bằng chữ nữa: khi cần, máy chủ trả về `form` và khung chat hiện phiếu.
 * - routine: giờ dậy, giờ ngủ, giờ bận học/làm và ngày bận, kèm dải 24 giờ xem trước khoảng trống
 * - focus:   giờ tập trung tốt nhất, mỗi lần bao lâu, mỗi ngày dành bao nhiêu
 * - goal:    mục tiêu, trình độ hiện tại, thời hạn; kiểm tra tính thực tế ngay khi đang gõ
 */
const ChatForms = (() => {
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const FOCUS = { morning: ['Buổi sáng', 'Morning'], afternoon: ['Buổi chiều', 'Afternoon'], evening: ['Buổi tối', 'Evening'], night: ['Đêm khuya', 'Late night'] };
  const SESSION = [25, 45, 60, 90];
  const DAILY = [30, 60, 90, 120, 180];
  const DEADLINES = [
    { days: 14, label: ['2 tuần', '2 weeks'] },
    { days: 30, label: ['1 tháng', '1 month'] },
    { days: 90, label: ['3 tháng', '3 months'] },
    { days: 180, label: ['6 tháng', '6 months'] },
    { days: 0, label: ['Chưa có hạn', 'No deadline'] }
  ];
  const ROLE_DEFAULTS = {
    student: { wake: '06:00', sleep: '22:30', busy_start: '07:00', busy_end: '11:30', busy_days: DAYS.slice(0, 5) },
    university: { wake: '07:00', sleep: '23:30', busy_start: '08:00', busy_end: '11:30', busy_days: DAYS.slice(0, 5) },
    worker: { wake: '06:30', sleep: '23:00', busy_start: '08:00', busy_end: '17:00', busy_days: DAYS.slice(0, 5) },
    other: { wake: '06:30', sleep: '23:00', busy_start: '', busy_end: '', busy_days: [] }
  };

  const lbl = pair => L(pair[0], pair[1]);
  const esc = s => escapeHTML(s == null ? '' : String(s));
  const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const dur = m => {
    const h = Math.floor(m / 60), r = m % 60;
    if (AppState.language === 'en') return h ? `${h}h${r ? ` ${r}m` : ''}` : `${r} min`;
    return h ? `${h} giờ${r ? ` ${r} phút` : ''}` : `${r} phút`;
  };
  let seq = 0;
  const uid = p => `cf-${p}-${++seq}`;

  function daysText(days) {
    if (!days || !days.length) return '';
    const k = days.join(',');
    if (k === 'mon,tue,wed,thu,fri') return L('T2–T6', 'Mon–Fri');
    if (k === 'mon,tue,wed,thu,fri,sat') return L('T2–T7', 'Mon–Sat');
    if (days.length === 7) return L('cả tuần', 'every day');
    return days.map(d => DAY_SHORT[d]).join(', ');
  }

  const pills = (name, items, checked, type = 'radio') => items.map(([value, text]) =>
    `<label class="cf-pill"><input type="${type}" name="${name}" value="${esc(value)}" ${checked(value) ? 'checked' : ''} /><span>${esc(text)}</span></label>`).join('');

  // ------------------------------------------------------------ giờ giấc
  /** Số phút ngủ, bận và trống trong ngày (tính cả giấc ngủ qua nửa đêm). */
  function dayParts(v) {
    const wake = toMin(v.wake), sleep = toMin(v.sleep);
    const sleepMin = sleep > wake ? 1440 - sleep + wake : wake - sleep;
    const hasBusy = v.busy_start && v.busy_end && toMin(v.busy_end) > toMin(v.busy_start);
    const busyMin = hasBusy ? toMin(v.busy_end) - toMin(v.busy_start) : 0;
    return { wake, sleep, sleepMin, busyMin, freeBusyDay: Math.max(0, 1440 - sleepMin - busyMin), freeOffDay: 1440 - sleepMin, hasBusy };
  }

  /** Dải 24 giờ: ngủ / học-làm / còn trống. Đây là chỗ người dùng thấy ngay AI được xếp việc vào đâu. */
  function stripHTML(v) {
    const p = dayParts(v);
    const pct = m => `${(m / 1440) * 100}%`;
    const seg = (cls, from, to) => to > from ? `<i class="cf-seg ${cls}" style="left:${pct(from)};width:${pct(to - from)}"></i>` : '';
    const sleepSegs = p.sleep > p.wake
      ? seg('sleep', 0, p.wake) + seg('sleep', p.sleep, 1440)
      : seg('sleep', p.sleep, p.wake);
    const busy = p.hasBusy ? seg('busy', toMin(v.busy_start), toMin(v.busy_end)) : '';
    return `
      <div class="cf-strip" aria-hidden="true">${sleepSegs}${busy}</div>
      <div class="cf-ticks" aria-hidden="true"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></div>`;
  }

  function stripSummary(v) {
    const p = dayParts(v);
    if (p.sleepMin < 6 * 60) return { warn: true, text: L(`Bạn chỉ ngủ ${dur(p.sleepMin)}. Ngủ dưới 7 tiếng mỗi đêm dễ mệt và khó tập trung, mình sẽ không xếp thêm việc vào giờ khuya.`, `That's only ${dur(p.sleepMin)} of sleep. Under 7 hours a night makes focus harder; I won't add late-night work.`) };
    if (p.hasBusy && (v.busy_days || []).length) {
      return { text: L(`Ngày bận (${daysText(v.busy_days)}) còn trống ${dur(p.freeBusyDay)}, ngày nghỉ còn ${dur(p.freeOffDay)}. AI chỉ xếp việc vào phần trống.`, `Busy days (${daysText(v.busy_days)}) leave ${dur(p.freeBusyDay)} free, days off ${dur(p.freeOffDay)}. The AI only plans inside the free part.`) };
    }
    return { text: L(`Mỗi ngày còn trống ${dur(p.freeOffDay)} ngoài giờ ngủ. AI chỉ xếp việc vào phần trống.`, `${dur(p.freeOffDay)} free outside sleep each day. The AI only plans inside the free part.`) };
  }

  function routineFields(d) {
    const ids = { wake: uid('wake'), sleep: uid('sleep'), bs: uid('bs'), be: uid('be') };
    return `
      <div class="cf-grid">
        <label class="cf-field" for="${ids.wake}"><span>${L('Thức dậy', 'Wake up')}</span><input id="${ids.wake}" type="time" name="wake" value="${esc(d.wake)}" required /></label>
        <label class="cf-field" for="${ids.sleep}"><span>${L('Đi ngủ', 'Bedtime')}</span><input id="${ids.sleep}" type="time" name="sleep" value="${esc(d.sleep)}" required /></label>
        <label class="cf-field" for="${ids.bs}"><span>${L('Bận học / làm từ', 'Busy from')}</span><input id="${ids.bs}" type="time" name="busy_start" value="${esc(d.busy_start || '')}" /></label>
        <label class="cf-field" for="${ids.be}"><span>${L('Đến', 'Until')}</span><input id="${ids.be}" type="time" name="busy_end" value="${esc(d.busy_end || '')}" /></label>
      </div>
      <fieldset class="cf-set"><legend>${L('Những ngày bận', 'Busy days')}</legend>
        <div class="cf-pills cf-days">${pills('days', DAYS.map(k => [k, DAY_SHORT[k]]), k => (d.busy_days || []).includes(k), 'checkbox')}</div>
      </fieldset>
      <div class="cf-preview">
        <div class="cf-strip-wrap"></div>
        <ul class="cf-legend" aria-hidden="true">
          <li><i class="sleep"></i>${L('Ngủ', 'Sleep')}</li><li><i class="busy"></i>${L('Học / làm', 'Class / work')}</li><li><i class="free"></i>${L('Còn trống', 'Free')}</li>
        </ul>
        <p class="cf-note" role="status"></p>
      </div>`;
  }

  function readRoutine(f) {
    const bs = f.get('busy_start') || '', be = f.get('busy_end') || '';
    const okBusy = bs && be && be > bs;
    return { wake: f.get('wake'), sleep: f.get('sleep'), busy_start: okBusy ? bs : null, busy_end: okBusy ? be : null, busy_days: okBusy ? f.getAll('days') : [] };
  }

  /**
   * Hiểu câu gõ tay về giờ giấc, VD "dậy 6h, ngủ 23h, học 7h-11h30 T2-T6", "ngủ lúc 11h đêm, đi làm 8h đến 5h chiều".
   * Trả về các trường đọc được (có thể rỗng).
   */
  function parseRoutineText(raw) {
    const text = ' ' + String(raw || '').toLowerCase().replace(/ngủ dậy/g, 'dậy') + ' ';
    const T = '(\\d{1,2})(?:\\s*(?:giờ|h|g|:)\\s*(\\d{2})?)?(\\s*(?:sáng|trưa|chiều|tối|đêm|khuya|am|pm))?';
    const hm = (h, m, part, kind) => {
      let H = Number(h);
      const M = Number(m || 0);
      if (part && /chiều|tối|pm/.test(part) && H < 12) H += 12;
      if (kind === 'sleep' && H >= 7 && H < 12 && !/sáng|am/.test(part || '')) H += 12; // "ngủ 11h (đêm)" = 23:00
      if (H > 23 || M > 59) return null;
      return `${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}`;
    };
    const out = {};
    let m = text.match(new RegExp(`(?:dậy|thức)[^\\d]{0,12}${T}`));
    if (m) out.wake = hm(m[1], m[2], m[3], 'wake');
    m = text.match(new RegExp(`(?:ngủ|lên giường)[^\\d]{0,12}${T}`));
    if (m) out.sleep = hm(m[1], m[2], m[3], 'sleep');
    m = text.match(new RegExp(`(?:học|làm|bận|ca)[^\\d]{0,15}${T}\\s*(?:-|–|—|đến|tới|to)\\s*${T}`));
    if (m) {
      let a = hm(m[1], m[2], m[3]), b = hm(m[4], m[5], m[6]);
      if (a && b && b <= a && Number(m[4]) < 12) b = hm(Number(m[4]) + 12, m[5]); // "8h đến 5h" = 08:00–17:00
      if (a && b && b > a) { out.busy_start = a; out.busy_end = b; }
    }
    if (/không (đi )?(học|làm|bận)|không có (giờ|lịch) (học|làm)/.test(text)) { out.busy_start = ''; out.busy_end = ''; out.busy_days = []; }
    if (/t2\s*(-|–|đến|tới)\s*t6|thứ (2|hai)\s*(-|–|đến|tới)\s*(thứ )?(6|sáu)|mon\w*\s*(-|–|to)\s*fri/.test(text)) out.busy_days = DAYS.slice(0, 5);
    else if (/t2\s*(-|–|đến|tới)\s*t7|thứ (2|hai)\s*(-|–|đến|tới)\s*(thứ )?(7|bảy)|mon\w*\s*(-|–|to)\s*sat/.test(text)) out.busy_days = DAYS.slice(0, 6);
    else if (/cả tuần|mỗi ngày|hằng ngày|hàng ngày|every day/.test(text) && out.busy_start) out.busy_days = DAYS.slice();
    Object.keys(out).forEach(k => { if (out[k] === null) delete out[k]; });
    return out;
  }

  /** Điền giờ giấc đọc được vào phiếu giờ giấc đang mở. */
  function fillRoutine(form, p) {
    ['wake', 'sleep', 'busy_start', 'busy_end'].forEach(k => { if (p[k] !== undefined) form.querySelector(`[name="${k}"]`).value = p[k]; });
    if (p.busy_days) form.querySelectorAll('[name="days"]').forEach(c => { c.checked = p.busy_days.includes(c.value); });
    // có giờ bận mà chưa chọn ngày nào: mặc định T2–T6
    if (p.busy_start && !form.querySelector('[name="days"]:checked')) form.querySelectorAll('[name="days"]').forEach(c => { c.checked = DAYS.slice(0, 5).includes(c.value); });
    form.dispatchEvent(new Event('change')); // cập nhật dải 24 giờ
  }

  /** "Bạn là…" gõ tay: học sinh / sinh viên / đi làm / khác. */
  function parseRole(raw) {
    const t = String(raw || '').toLowerCase();
    if (/sinh viên|đại học|cao đẳng|university|college/.test(t)) return 'university';
    if (/học sinh|cấp (2|3|ba|hai)|thpt|thcs|lớp \d|school student|high school/.test(t)) return 'student';
    if (/đi làm|nhân viên|công ty|công việc|văn phòng|working|\bwork|job|employee/.test(t)) return 'worker';
    if (/khác|tự do|nội trợ|other|freelance/.test(t)) return 'other';
    return null;
  }

  const routineSummary = v => L(`Dậy ${v.wake}, ngủ ${v.sleep}`, `Up ${v.wake}, bed ${v.sleep}`) +
    (v.busy_start ? L(`; bận ${v.busy_start}–${v.busy_end} ${daysText(v.busy_days)}`, `; busy ${v.busy_start}–${v.busy_end} ${daysText(v.busy_days)}`) : L('; không có giờ học / làm cố định', '; no fixed class or work hours'));

  // ------------------------------------------------------------ giờ tập trung
  // Chọn được nhiều buổi, thêm một khung giờ riêng (VD 14:00–16:00), số phút tự nhập ngoài các mức gợi ý.
  const FOCUS_KEYS = Object.keys(FOCUS);
  const focusTimesOf = d => {
    const list = Array.isArray(d.focus_times) ? d.focus_times.filter(k => FOCUS[k]) : [];
    if (list.length) return list;
    return FOCUS[d.focus_time] ? [d.focus_time] : (d.focus_windows && d.focus_windows.length ? [] : ['evening']);
  };

  /** Hàng gợi ý số phút + ô "Khác" để tự nhập. */
  function minutePills(name, presets, value, fmt, max) {
    const isPreset = presets.includes(value);
    return `
      <div class="cf-pills">${pills(name, presets.map(m => [m, fmt(m)]), m => isPreset && value === m)}
        <label class="cf-pill"><input type="radio" name="${name}" value="custom" ${isPreset ? '' : 'checked'} /><span>${L('Khác', 'Other')}</span></label>
      </div>
      <label class="cf-custom" ${isPreset ? 'hidden' : ''}>
        <input type="number" name="${name}_custom" min="10" max="${max}" step="5" inputmode="numeric" value="${isPreset ? '' : esc(value)}" ${isPreset ? 'disabled' : ''} aria-label="${L('Số phút', 'Minutes')}" />
        <span>${L('phút', 'min')}</span>
      </label>`;
  }

  function focusFields(d) {
    const times = focusTimesOf(d);
    const w = (d.focus_windows || [])[0] || {};
    const ids = { ws: uid('ws'), we: uid('we') };
    return `
      <fieldset class="cf-set"><legend>${L('Bạn tập trung tốt nhất vào (chọn được nhiều buổi)', 'You focus best in the (pick any)')}</legend>
        <div class="cf-pills">${pills('focus_times', FOCUS_KEYS.map(k => [k, lbl(FOCUS[k])]), k => times.includes(k), 'checkbox')}</div>
      </fieldset>
      <div class="cf-grid">
        <label class="cf-field" for="${ids.ws}"><span>${L('Hoặc khung giờ riêng, từ', 'Or your own hours, from')} <em>${L('không bắt buộc', 'optional')}</em></span><input id="${ids.ws}" type="time" name="window_start" value="${esc(w.start || '')}" /></label>
        <label class="cf-field" for="${ids.we}"><span>${L('Đến', 'Until')}</span><input id="${ids.we}" type="time" name="window_end" value="${esc(w.end || '')}" /></label>
      </div>
      <input type="hidden" name="extra_windows" value="${esc(JSON.stringify((d.focus_windows || []).slice(1)))}" />
      <fieldset class="cf-set"><legend>${L('Mỗi lần ngồi học / làm được', 'Each session lasts')}</legend>
        ${minutePills('focus_minutes', SESSION, Number(d.focus_minutes || 45), m => `${m} ${L('phút', 'min')}`, 240)}
      </fieldset>
      <fieldset class="cf-set"><legend>${L('Mỗi ngày dành cho mục tiêu', 'Time a day for your goals')}</legend>
        ${minutePills('daily_minutes', DAILY, Number(d.daily_minutes || 60), dur, 720)}
      </fieldset>
      <p class="cf-hint">${L('Bạn cũng có thể gõ vào ô chat, ví dụ: "chiều và tối, mỗi lần 30 phút, mỗi ngày 1 tiếng" hoặc "14h-16h".', 'You can also type in the chat, e.g. "afternoon and evening, 30 min sessions, 1 hour a day" or "2pm-4pm".')}</p>`;
  }

  function readFocus(f) {
    const minutes = name => Number(f.get(name) === 'custom' ? f.get(`${name}_custom`) : f.get(name));
    const ws = f.get('window_start') || '', we = f.get('window_end') || '';
    const times = f.getAll('focus_times');
    let extra = [];
    try { extra = JSON.parse(f.get('extra_windows') || '[]'); } catch (e) { extra = []; }
    return {
      focus_times: times,
      focus_time: times[0] || null,
      focus_windows: [...(ws && we ? [{ start: ws, end: we }] : []), ...(Array.isArray(extra) ? extra : [])],
      focus_minutes: minutes('focus_minutes'),
      daily_minutes: minutes('daily_minutes'),
      _window_partial: !!(ws || we) && !(ws && we)
    };
  }

  /** Lỗi của phiếu giờ tập trung (chuỗi rỗng nếu ổn). Dùng chung cho phiếu và câu gõ trong chat. */
  function focusError(v) {
    if (v._window_partial) return L('Điền cả giờ bắt đầu và giờ kết thúc của khung giờ riêng, hoặc xoá cả hai.', 'Fill both ends of your own hours, or clear both.');
    if ((v.focus_windows || []).some(w => w.end <= w.start)) return L('Giờ kết thúc của khung giờ riêng phải sau giờ bắt đầu.', 'Your own hours must end after they start.');
    if (!(v.focus_times || []).length && !(v.focus_windows || []).length) return L('Chọn ít nhất một buổi, hoặc điền khung giờ riêng.', 'Pick at least one part of the day, or fill your own hours.');
    if (!(v.focus_minutes >= 10 && v.focus_minutes <= 240)) return L('Mỗi lần ngồi học nhập từ 10 đến 240 phút.', 'A session should be 10 to 240 minutes.');
    if (!(v.daily_minutes >= 10 && v.daily_minutes <= 720)) return L('Thời gian mỗi ngày nhập từ 10 đến 720 phút.', 'Time a day should be 10 to 720 minutes.');
    return '';
  }

  function focusWhenText(v) {
    const parts = (v.focus_times || []).map(k => lbl(FOCUS[k]).toLowerCase());
    (v.focus_windows || []).forEach(w => parts.push(`${w.start}–${w.end}`));
    return parts.join(', ');
  }
  const focusSummary = v => L(`Tập trung tốt nhất ${focusWhenText(v)}, mỗi lần ${v.focus_minutes} phút, mỗi ngày ${dur(v.daily_minutes)}`,
    `Best focus: ${focusWhenText(v)}, ${v.focus_minutes} min per session, ${dur(v.daily_minutes)} a day`);

  /** Điền các giá trị đọc được từ câu gõ tay vào phiếu giờ tập trung đang mở. */
  function fillFocus(form, p) {
    if (p.focus_times || p.focus_windows) {
      const times = p.focus_times || [];
      form.querySelectorAll('[name="focus_times"]').forEach(c => { c.checked = times.includes(c.value); });
      const w = p.focus_windows || [];
      form.querySelector('[name="window_start"]').value = w[0] ? w[0].start : '';
      form.querySelector('[name="window_end"]').value = w[0] ? w[0].end : '';
      form.querySelector('[name="extra_windows"]').value = JSON.stringify(w.slice(1));
    }
    ['focus_minutes', 'daily_minutes'].forEach(name => {
      if (p[name] == null) return;
      const preset = form.querySelector(`[name="${name}"][value="${p[name]}"]`);
      const custom = form.querySelector(`[name="${name}"][value="custom"]`);
      const num = form.querySelector(`[name="${name}_custom"]`);
      (preset || custom).checked = true;
      num.closest('.cf-custom').hidden = !!preset;
      num.disabled = !!preset;
      num.value = preset ? '' : p[name];
    });
  }

  /**
   * Hiểu câu gõ tay về giờ tập trung, VD "chiều với tối, mỗi lần 30p, mỗi ngày 2 tiếng", "14h-16h30".
   * Trả về các trường đọc được (có thể rỗng); trường nào không nhắc tới thì không có trong kết quả.
   */
  function parseFocusText(raw) {
    let text = ' ' + String(raw || '').toLowerCase() + ' ';
    const out = {};
    // Khung giờ: "14h-16h", "14:00 – 16:30", "2h chiều đến 5h", "20h tới 22h"
    const windows = [];
    const RANGE = /(\d{1,2})\s*(?:giờ|h|g|:)\s*(\d{2})?\s*(?:-|–|—|đến|tới|to)\s*(\d{1,2})\s*(?:giờ|h|g|:)?\s*(\d{2})?(\s*(?:chiều|tối|pm))?/g;
    text = text.replace(RANGE, (all, h1, m1, h2, m2, pm) => {
      let a = Number(h1), b = Number(h2);
      if (pm) { if (a < 12) a += 12; if (b < 12) b += 12; } else if (b < a && b + 12 > a && b + 12 <= 24) b += 12;
      const s = a * 60 + Number(m1 || 0);
      let e = b * 60 + Number(m2 || 0);
      if (e >= 1440) e = 1439;
      if (a <= 23 && s < e && windows.length < 4) {
        const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        windows.push({ start: hm(s), end: hm(e) });
      }
      return ' ';
    });
    if (windows.length) out.focus_windows = windows;
    // Buổi trong ngày ("tối đa" không phải buổi tối)
    const times = [];
    if (/sáng|morning/.test(text)) times.push('morning');
    if (/chiều|trưa|afternoon/.test(text)) times.push('afternoon');
    if (/tối(?!\s*đa)|evening/.test(text)) times.push('evening');
    if (/khuya|đêm|night/.test(text)) times.push('night');
    if (times.length) out.focus_times = times;
    // Số phút. Từ khoá "mỗi ngày / day" hay "mỗi lần / buổi / session" đứng trước số (cùng vế câu)
    // quyết định số đó là gì; không có thì xem từ khoá ngay sau số; vẫn không có thì là mỗi lần ngồi học.
    const AMOUNT = /(\d+(?:[.,]\d+)?)\s*(phút|p|min|minutes?|mins?|'|giờ|tiếng|h|hours?|hrs?)(?=[\s,.;!?)/]|$)/g;
    const KIND = /(ngày|day|daily)|(lần|buổi|phiên|session|each)/g;
    const kindIn = (s, last) => {
      let k = null, x;
      KIND.lastIndex = 0;
      while ((x = KIND.exec(s))) { k = x[1] ? 'daily' : 'session'; if (!last) break; }
      return k;
    };
    const amounts = [];
    let m, prevEnd = 0;
    while ((m = AMOUNT.exec(text))) {
      const n = Number(m[1].replace(',', '.'));
      const minutes = Math.round(/giờ|tiếng|^h|hour|hr/.test(m[2]) ? n * 60 : n);
      const end = m.index + m[0].length;
      const before = text.slice(prevEnd, m.index).split(/[,;.]|\svà\s|\sand\s/).pop();
      const rest = text.slice(end);
      const after = rest.slice(0, rest.search(/\d|[,;.]|$/));
      amounts.push({ minutes, kind: kindIn(before, true) || kindIn(after, false) });
      prevEnd = end;
    }
    amounts.forEach(a => {
      const kind = a.kind || (out.focus_minutes == null ? 'session' : 'daily');
      if (kind === 'daily' && out.daily_minutes == null && a.minutes >= 10 && a.minutes <= 720) out.daily_minutes = a.minutes;
      else if (kind === 'session' && out.focus_minutes == null && a.minutes >= 10 && a.minutes <= 240) out.focus_minutes = a.minutes;
    });
    return out;
  }

  // ------------------------------------------------------------ mục tiêu
  // Mục tiêu hay gặp: bấm để điền sẵn rồi sửa tiếp; khác thì tự gõ vào ô bên dưới
  const GOAL_PRESETS = [
    ['Ôn thi', 'Exam prep'], ['Học tiếng Anh', 'Learn English'], ['Tập thể dục', 'Exercise'],
    ['Giảm cân', 'Lose weight'], ['Đọc sách', 'Read more'], ['Học kỹ năng mới', 'New skill']
  ];

  function goalFields(d) {
    const ids = { goal: uid('goal'), cur: uid('cur'), date: uid('date') };
    const times = Array.isArray(d.focus_times) ? d.focus_times.filter(k => FOCUS[k]) : (FOCUS[d.focus_time] ? [d.focus_time] : []);
    return `
      <fieldset class="cf-set"><legend>${L('Chọn nhanh, hoặc tự gõ mục tiêu khác ở ô dưới', 'Quick pick, or type your own below')}</legend>
        <div class="cf-suggest cf-goal-presets">${GOAL_PRESETS.map(g => `<button type="button" class="cf-chip" data-goal="${esc(lbl(g))}">${esc(lbl(g))}</button>`).join('')}</div>
      </fieldset>
      <label class="cf-field" for="${ids.goal}"><span>${L('Mục tiêu', 'Goal')}</span>
        <input id="${ids.goal}" type="text" name="goal" value="${esc(d.goal || '')}" maxlength="200" required autocomplete="off"
          placeholder="${L('Ví dụ: IELTS 6.5, giảm 3 kg, ôn thi Toán đạt 8', 'E.g. IELTS 6.5, lose 3 kg, pass maths with 8/10')}" /></label>
      <label class="cf-field" for="${ids.cur}"><span>${L('Hiện tại bạn đang ở mức nào?', 'Where are you now?')} <em>${L('không bắt buộc', 'optional')}</em></span>
        <input id="${ids.cur}" type="text" name="current" value="${esc(d.current || '')}" maxlength="60" autocomplete="off"
          placeholder="${L('Ví dụ: IELTS 5.5, chạy được 2 km', 'E.g. IELTS 5.5, can run 2 km')}" /></label>
      <fieldset class="cf-set"><legend>${L('Thời hạn', 'Deadline')}</legend>
        <div class="cf-pills">${pills('deadline_days', DEADLINES.map(o => [o.days, lbl(o.label)]), v => Number(v) === 90)}
          <label class="cf-pill cf-pill-date"><input type="radio" name="deadline_days" value="custom" /><span>${L('Chọn ngày', 'Pick a date')}</span></label>
        </div>
        <input type="date" name="deadline_date" class="cf-date" id="${ids.date}" aria-label="${L('Ngày hạn chót', 'Deadline date')}" min="${todayLocal()}" hidden />
      </fieldset>
      <fieldset class="cf-set"><legend>${L('Mỗi ngày dành cho mục tiêu này', 'Time a day for this goal')}</legend>
        ${minutePills('daily_minutes', DAILY, Number(d.daily_minutes || 60), dur, 720)}
      </fieldset>
      <fieldset class="cf-set"><legend>${L('Muốn làm vào buổi nào', 'Best time of day')} <em>${L('không bắt buộc', 'optional')}</em></legend>
        <div class="cf-pills">${pills('focus_times', FOCUS_KEYS.map(k => [k, lbl(FOCUS[k])]), k => times.includes(k), 'checkbox')}</div>
      </fieldset>
      <div class="cf-check" role="status" aria-live="polite"></div>
      <p class="cf-hint">${L('Không có lựa chọn hợp? Cứ nhắn bình thường trong ô chat, ví dụ: "học IELTS 6.5 trong 2 tháng, mỗi tối 45 phút".', 'Nothing fits? Just type in the chat, e.g. "IELTS 6.5 in 2 months, 45 min every evening".')}</p>`;
  }

  function readGoal(f) {
    const pick = f.get('deadline_days');
    let deadline = '';
    if (pick === 'custom') deadline = f.get('deadline_date') || '';
    else if (Number(pick) > 0) deadline = addDaysStr(todayLocal(), Number(pick));
    const label = pick === 'custom' ? (deadline ? fmtDMY(deadline) : '') : (DEADLINES.find(o => String(o.days) === pick) ? lbl(DEADLINES.find(o => String(o.days) === pick).label) : '');
    const daily = Number(f.get('daily_minutes') === 'custom' ? f.get('daily_minutes_custom') : f.get('daily_minutes'));
    const times = f.getAll('focus_times');
    return { goal: String(f.get('goal') || '').trim(), current: String(f.get('current') || '').trim(), deadline, deadlineLabel: label, daily_minutes: daily, focus_times: times };
  }
  const goalSummary = v => [
    L(`Mục tiêu: ${v.goal}`, `Goal: ${v.goal}`),
    v.current ? L(`hiện tại: ${v.current}`, `now: ${v.current}`) : '',
    v.deadline ? L(`hạn ${fmtDMY(v.deadline)}${v.deadlineLabel && !/\d/.test(v.deadlineLabel) ? ` (${v.deadlineLabel})` : ''}`, `due ${v.deadline}`) : L('chưa có hạn', 'no deadline'),
    v.daily_minutes ? L(`mỗi ngày ${dur(v.daily_minutes)}`, `${dur(v.daily_minutes)} a day`) : '',
    (v.focus_times || []).length ? L(`vào ${v.focus_times.map(k => lbl(FOCUS[k]).toLowerCase()).join(', ')}`, `in the ${v.focus_times.map(k => lbl(FOCUS[k]).toLowerCase()).join(', ')}`) : ''
  ].filter(Boolean).join('; ');

  // ------------------------------------------------------------ dựng phiếu
  const LEADS = {
    routine: ['Cho mình biết giờ giấc của bạn. Mình sẽ không xếp việc vào giờ ngủ hay giờ học / làm.', 'Tell me your hours. I won’t put anything on sleep or class/work time.'],
    focus: ['Chọn nhanh vài thói quen tập trung của bạn:', 'A few quick picks about how you focus:'],
    goal: ['Bạn muốn đạt điều gì? Mình kiểm tra xem mục tiêu có vừa sức với thời hạn không rồi mới lập kế hoạch.', 'What do you want to reach? I’ll check it fits the deadline before planning.']
  };
  const SUBMIT = { routine: ['Lưu giờ giấc', 'Save hours'], focus: ['Lưu thói quen', 'Save habits'], goal: ['Lập kế hoạch', 'Make the plan'] };

  /**
   * @param {'routine'|'focus'|'goal'} kind
   * @param {object} opts
   * @param {object} [opts.values]  giá trị điền sẵn (phiếu đã lưu)
   * @param {string|false} [opts.lead] câu dẫn; false = không hiện
   * @param {(values, summary) => Promise|void} opts.onSubmit
   */
  function build(kind, { values = {}, lead, submitLabel, onSubmit } = {}) {
    const form = document.createElement('form');
    form.className = `cf cf-${kind}`;
    form.noValidate = false;
    const leadText = lead === false ? '' : (lead || lbl(LEADS[kind]));
    const d = kind === 'routine' ? { ...ROLE_DEFAULTS[values.role || 'student'], ...stripNulls(values) } : values;
    form.innerHTML = `
      ${leadText ? `<p class="cf-lead">${esc(leadText)}</p>` : ''}
      ${kind === 'routine' ? routineFields(d) : kind === 'focus' ? focusFields(d) : goalFields(d)}
      <p class="cf-error" role="alert" hidden></p>
      <button type="submit" class="cf-submit">${esc(submitLabel || lbl(SUBMIT[kind]))}</button>`;

    const err = form.querySelector('.cf-error');
    const showError = msg => { err.textContent = msg; err.hidden = !msg; };
    const submitBtn = form.querySelector('.cf-submit');

    if (kind === 'routine') {
      const update = () => {
        const v = readRoutine(new FormData(form));
        form.querySelector('.cf-strip-wrap').innerHTML = stripHTML(v);
        const s = stripSummary(v);
        const note = form.querySelector('.cf-note');
        note.textContent = s.text;
        note.classList.toggle('warn', !!s.warn);
        form.querySelector('.cf-days').classList.toggle('muted', !(v.busy_start && v.busy_end));
      };
      form.addEventListener('input', update);
      form.addEventListener('change', update);
      update();
    }

    if (kind === 'focus' || kind === 'goal') {
      // Chọn "Khác" thì hiện ô nhập số phút
      form.addEventListener('change', e => {
        const name = e.target.name;
        // sửa tay khung giờ riêng: bỏ các khung giờ thêm đã đọc từ câu chat
        if (name === 'window_start' || name === 'window_end') { const x = form.querySelector('[name="extra_windows"]'); if (x) x.value = '[]'; }
        if (name !== 'focus_minutes' && name !== 'daily_minutes') return;
        const box = form.querySelector(`[name="${name}_custom"]`).closest('.cf-custom');
        const num = box.querySelector('input');
        box.hidden = e.target.value !== 'custom';
        num.disabled = box.hidden; // ô ẩn không chặn gửi phiếu
        if (!box.hidden) num.focus();
      });
    }

    let goalState = { ok: true, check: null };
    if (kind === 'goal') {
      const dateInput = form.querySelector('.cf-date');
      const goalInput = form.querySelector('[name="goal"]');
      const box = form.querySelector('.cf-check');
      let timer = null, reqId = 0;
      const render = check => {
        goalState = { ok: !check || check.level !== 'impossible', check };
        submitBtn.disabled = !goalState.ok;
        if (!check) { box.innerHTML = ''; box.className = 'cf-check'; return; }
        box.className = `cf-check ${check.level}`;
        box.innerHTML = `<p>${esc(check.message)}</p>${check.suggestions && check.suggestions.length
          ? `<div class="cf-suggest">${check.suggestions.map(sg => `<button type="button" class="cf-chip" data-sg="${esc(sg)}">${esc(sg)}</button>`).join('')}</div>` : ''}`;
        box.querySelectorAll('[data-sg]').forEach(b => b.addEventListener('click', () => {
          goalInput.value = b.dataset.sg;
          goalInput.focus();
          runCheck(0);
        }));
      };
      const runCheck = (delay = 450) => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const v = readGoal(new FormData(form));
          if (v.goal.length < 3) return render(null);
          const id = ++reqId;
          try {
            const r = await apiRequest('/api/goal/check', { method: 'POST', body: JSON.stringify({ goal: v.goal, current: v.current, deadline: v.deadline, language: AppState.language }) });
            if (id === reqId) render(r.check);
          } catch (e) { /* mất mạng: để máy chủ kiểm tra lại khi gửi */ }
        }, delay);
      };
      form.querySelectorAll('[data-goal]').forEach(b => b.addEventListener('click', () => {
        goalInput.value = b.dataset.goal + ' ';
        goalInput.focus();
        goalInput.setSelectionRange(goalInput.value.length, goalInput.value.length);
        runCheck();
      }));
      form.addEventListener('input', () => runCheck());
      form.addEventListener('change', e => {
        if (e.target.name === 'deadline_days') {
          dateInput.hidden = e.target.value !== 'custom';
          if (!dateInput.hidden) dateInput.focus();
        }
        runCheck(0);
      });
      form._goalState = () => goalState;
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      showError('');
      const f = new FormData(form);
      let v, summary;
      if (kind === 'routine') {
        v = readRoutine(f);
        if (!v.wake || !v.sleep) return showError(L('Điền giờ thức dậy và giờ đi ngủ.', 'Fill in your wake-up and bedtime.'));
        if (f.get('busy_start') && f.get('busy_end') && f.get('busy_end') <= f.get('busy_start')) return showError(L('Giờ hết bận phải sau giờ bắt đầu bận.', 'Busy “until” must be after “from”.'));
        if (v.busy_start && !v.busy_days.length) return showError(L('Chọn ít nhất một ngày bận, hoặc xoá giờ bận.', 'Pick at least one busy day, or clear the busy hours.'));
        summary = routineSummary(v);
      } else if (kind === 'focus') {
        v = readFocus(f);
        const bad = focusError(v);
        if (bad) return showError(bad);
        delete v._window_partial;
        summary = focusSummary(v);
      } else {
        v = readGoal(f);
        if (v.goal.length < 3) return showError(L('Viết mục tiêu của bạn, ví dụ "IELTS 6.5".', 'Write your goal, e.g. “IELTS 6.5”.'));
        if (f.get('deadline_days') === 'custom' && !v.deadline) return showError(L('Chọn ngày hạn chót.', 'Pick the deadline date.'));
        if (!(v.daily_minutes >= 10 && v.daily_minutes <= 720)) return showError(L('Thời gian mỗi ngày nhập từ 10 đến 720 phút.', 'Time a day should be 10 to 720 minutes.'));
        if (!goalState.ok) return showError(L('Mục tiêu này không có trong thang điểm. Chọn một gợi ý ở trên hoặc sửa lại.', 'That target isn’t on the scale. Pick a suggestion above or edit it.'));
        summary = goalSummary(v);
      }
      submitBtn.disabled = true;
      try {
        await onSubmit(v, summary);
      } catch (ex) {
        showError(ex.message || String(ex));
        submitBtn.disabled = false;
      }
    });
    return form;
  }

  function stripNulls(o) {
    return Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== null && v !== undefined && v !== ''));
  }

  async function loadIntake() {
    try { return (await apiRequest('/api/user/intake')).intake || {}; } catch (e) { return {}; }
  }

  async function saveIntake(patch) {
    const current = await loadIntake();
    const r = await apiRequest('/api/user/intake', { method: 'PUT', body: JSON.stringify({ intake: { ...current, ...patch } }) });
    if (r.user && AppState.user) AppState.user.psych_profile = r.user.psych_profile;
    return r.intake;
  }

  /**
   * Hiện phiếu trong khung chat trợ lý AI (✨). Điền xong:
   * - routine / focus: lưu vào tài khoản; continueChat = true thì gửi tóm tắt cho AI để AI làm tiếp.
   * - goal: gửi mục tiêu đã kiểm tra cho AI để chia thành việc cụ thể.
   */
  async function showInDrawer(kind, { lead, continueChat = true, values = {} } = {}) {
    const area = document.getElementById('aiChatMessages');
    if (!area) return null;
    const saved = await loadIntake();
    const intake = kind === 'goal'
      ? { daily_minutes: saved.daily_minutes, focus_times: saved.focus_times, focus_time: saved.focus_time, ...values }
      : saved;
    area.querySelectorAll('.chat-msg.has-form').forEach(b => b.remove()); // chỉ một phiếu mở cùng lúc (xoá sau khi chờ mạng)
    const bubble = document.createElement('div');
    bubble.className = 'chat-msg assistant has-form';
    bubble.dataset.form = kind;
    const form = build(kind, {
      values: intake,
      lead,
      onSubmit: async (v, summary) => {
        if (kind === 'goal') {
          // nhớ thời gian mỗi ngày / buổi đã chọn cho lần sau (lỗi mạng thì bỏ qua, vẫn gửi mục tiêu)
          const patch = { daily_minutes: v.daily_minutes };
          if (v.focus_times.length) Object.assign(patch, { focus_times: v.focus_times, focus_time: v.focus_times[0] });
          try { await saveIntake(patch); } catch (e) { /* bỏ qua */ }
          bubble.remove();
          sendAiMessage(`${summary}. ${L('Kiểm tra mục tiêu có vừa sức không, rồi chia thành việc cụ thể và xếp vào giờ trống giúp mình.', 'Check it is realistic, then break it into tasks and place them in my free time.')}`, { intent: 'goal_breakdown' });
          return;
        }
        await saveIntake(v);
        bubble.remove();
        if (continueChat) sendAiMessage(`${summary}.`);
        else appendChatBubble('assistant', L(`Đã lưu: ${summary}. Giờ bạn cứ nhắn việc cần xếp, mình sẽ tránh những giờ này.`, `Saved: ${summary}. Tell me what to schedule and I'll avoid those hours.`));
      }
    });
    bubble.appendChild(form);
    area.appendChild(bubble);
    area.scrollTop = area.scrollHeight;
    form.querySelector('input:not([type="hidden"])')?.focus({ preventScroll: true });
    return bubble;
  }

  return { build, showInDrawer, loadIntake, saveIntake, routineSummary, focusSummary, focusError, readFocus, parseFocusText, fillFocus, parseRoutineText, fillRoutine, parseRole, daysText };
})();
