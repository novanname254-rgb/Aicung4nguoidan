/**
 * AI chủ động trên trang Hôm nay: nối điểm "Thân & tâm" với lịch.
 *
 * - todayInsight: đọc điểm danh hôm nay (public/js/wellbeing.js, cùng cách tính với thẻ Thân & tâm), việc hôm nay
 *   và các mục tiêu còn giờ chưa xếp lịch, rồi đề xuất một hành động cụ thể có thể "Áp dụng ngay":
 *     điểm >= 75 (hoặc mới ghi 1–2 chỉ số tốt): phiên tập trung tới 2 giờ vào khung trống DÀI NHẤT trong ngày;
 *     60–74: phiên tối đa 1 giờ, khung sớm nhất;
 *     45–59: không thêm việc, dời việc ưu tiên thấp sang ngày mai, chèn 20 phút hồi phục;
 *     dưới 45: dời cả việc ưu tiên vừa; mục tiêu sắp tới hạn thì chia nhỏ thành phiên 45 phút;
 *     chưa điểm danh: phiên 1 giờ, kèm lời mời điểm danh để gợi ý sát hơn.
 * - replanAfterDisruption: khi báo gián đoạn, tự đề xuất giờ mới cho các việc bị ảnh hưởng theo ưu tiên, hạn chót
 *   và năng lượng hôm nay (năng lượng thấp thì việc chưa gấp được đẩy sang hôm sau).
 * - applyPlan: thực hiện đề xuất (tạo / dời / xoá việc), kiểm tra trùng giờ từng việc, trả về dữ liệu để hoàn tác.
 *
 * Không gọi mô hình ngôn ngữ: chạy ngay, không tốn lượt AI, và giải thích được vì sao chọn giờ đó.
 */
const crypto = require('node:crypto');
const P = require('./planning');
const Series = require('./series');
const Wellbeing = require('../public/js/wellbeing');

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
const FOCUS_RANGES = { morning: [7 * 60, 12 * 60], afternoon: [13 * 60, 18 * 60], evening: [18 * 60, 22 * 60] };
const DAY_START = 7 * 60;   // không đề xuất trước 7:00
const DAY_END = 22 * 60;    // và không kéo quá 22:00, kể cả khi chưa có thời gian biểu
const GOAL_LEVELS = ['infeasible', 'overdue', 'needs_scheduling', 'behind'];
const MAX_MOVES = 3;
const RESTORATIVE = ['Rest', 'Exercise'];
// Việc giúp hồi sức dù xếp nhóm khác (VD "Đi dạo" ở nhóm Cá nhân): nhận theo tên
const RESTORATIVE_TITLE = /đi dạo|đi bộ|thiền|yoga|giãn cơ|nghỉ ngơi|ngủ trưa|thư giãn|walk|meditat|stretch|nap/i;
const isRestorative = t => RESTORATIVE.includes(t.category) || RESTORATIVE_TITLE.test(t.title || '');

const roundUp15 = m => Math.ceil(m / 15) * 15;
const fmtH = minutes => `${Math.round(minutes / 6) / 10}`.replace('.', ',');

/** Chế độ làm việc theo điểm Thân & tâm. */
function energyMode(r) {
  if (r.level === 'overload') return { mode: 'rest', session: 0, lighten: ['low', 'medium'] };
  if (r.level === 'rest') return { mode: 'light', session: 0, lighten: ['low'] };
  if (r.level === 'watch') return { mode: 'normal', session: 60, lighten: [] };
  if (r.level === 'none') return { mode: 'unknown', session: 60, lighten: [] };
  return { mode: 'deep', session: 120, lighten: [] }; // good / partial
}

async function wellbeingToday(db, userId, today) {
  const h = (await db.prepare('SELECT * FROM health_checkins WHERE user_id = ? AND checkin_date = ?').get(userId, today)) || {};
  const m = (await db.prepare('SELECT * FROM mood_checkins WHERE user_id = ? AND checkin_date = ?').get(userId, today)) || {};
  const sleep = Number(h.sleep_duration) || null;
  const r = Wellbeing.assess({ sleep, energy: h.energy_level, stress: m.stress_level, mood: m.mood });
  return { r, sleep, energy: Number(h.energy_level) || null, stress: Number(m.stress_level) || null, mood: m.mood || null };
}

function psychOf(user) {
  try { return JSON.parse(user.psych_profile || '{}') || {}; } catch (e) { return {}; }
}

/** Khoảng trống dùng được (đã cắt về 7:00–22:00, bắt đầu tròn 15 phút), từ hôm nay tới `days` ngày sau. */
async function usableSlots(db, user, tz, from, days, { minMinutes = 30, extraTasks = [] } = {}) {
  const fallbackBlocks = P.intakeBlocks(P.readIntake(user));
  const slots = await P.findFreeSlots(db, user.id, from, P.addDays(from, days), { minMinutes, tz, extraTasks, fallbackBlocks });
  return slots.map(s => {
    const start = Math.max(roundUp15(P.toMin(s.start)), DAY_START);
    const end = Math.min(s.end === '24:00' ? 1440 : P.toMin(s.end), DAY_END);
    return { date: s.date, start, end, minutes: end - start };
  }).filter(s => s.minutes >= minMinutes);
}

/** Chọn khoảng trống: hôm nay trước, trong khung giờ tập trung tốt nhất trước (chế độ "deep"). */
function pickSlot(slots, { today, focus, preferFocus, minMinutes, notToday = false }) {
  const [fa, fb] = FOCUS_RANGES[focus] || FOCUS_RANGES.morning;
  const ok = slots.filter(s => s.minutes >= minMinutes && !(notToday && s.date === today));
  const inFocus = s => {
    const a = Math.max(s.start, fa), b = Math.min(s.end, fb);
    return b - a >= minMinutes ? { ...s, start: a, end: b, minutes: b - a } : null;
  };
  const days = [...new Set(ok.map(s => s.date))];
  for (const d of days) {
    const daySlots = ok.filter(s => s.date === d);
    if (preferFocus) { const f = daySlots.map(inFocus).find(Boolean); if (f) return { ...f, inFocus: true }; }
    if (daySlots.length) return { ...daySlots[0], inFocus: !!inFocus(daySlots[0]) };
  }
  return null;
}

const dayWord = (date, today, T) => (date === today ? T('hôm nay', 'today') : date === P.addDays(today, 1) ? T('ngày mai', 'tomorrow') : date.split('-').reverse().slice(0, 2).join('/'));
/** ['a','b','c'] → 'a, b và c' */
const listJoin = (xs, last) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')}${last}${xs[xs.length - 1]}`);
const dmy = date => date.split('-').reverse().join('/');
const RECOVERY_MIN = 20;       // khung hồi phục chèn vào khi năng lượng thấp
const SPLIT_SESSION_MIN = 45;  // năng lượng thấp mà mục tiêu gấp: chia nhỏ thành phiên 45 phút

/** Mức rủi ro của mục tiêu: high (cao) | medium (vừa) | low (thấp). */
function goalRisk(g, today) {
  const lvl = g.progress.feasibility.level;
  if (['infeasible', 'overdue', 'impossible'].includes(lvl)) return 'high';
  if (g.deadline && g.unscheduled > 0 && P.daysBetween(today, g.deadline) <= 3) return 'high';
  if (['needs_scheduling', 'behind'].includes(lvl)) return 'medium';
  return 'low';
}

/** "ngay sau "Ăn trưa" và trước "Họp nhóm"": việc kề trước / kề sau khung giờ trong cùng ngày. */
function slotContext(dayTasks, start, end, T) {
  const timed = dayTasks.filter(t => t.start_time && t.end_time);
  const prev = timed.filter(t => P.toMin(t.end_time) <= start && start - P.toMin(t.end_time) <= 60).sort((a, b) => b.end_time.localeCompare(a.end_time))[0];
  const next = timed.filter(t => P.toMin(t.start_time) >= end && P.toMin(t.start_time) - end <= 90).sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
  const bits = [];
  if (prev) bits.push(T(`ngay sau "${prev.title}"`, `right after "${prev.title}"`));
  if (next) bits.push(T(`trước "${next.title}"`, `before "${next.title}"`));
  return bits.join(T(' và ', ' and '));
}

/**
 * Thẻ "Trợ lý AI gợi ý hôm nay". Đối chiếu 3 lớp dữ liệu:
 *  - sức khoẻ: điểm Thân & tâm, giờ ngủ, căng thẳng, năng lượng hôm nay;
 *  - tiến độ mục tiêu: số giờ còn thiếu lịch (còn lại − đã xếp), hạn chót, ưu tiên;
 *  - quỹ thời gian: các khoảng trống hôm nay / ngày mai.
 * Trả về { tags, badge, title, analysis, options: [{ proposal, apply_label, creates, moves }], secondary, goal, ... }.
 * secondary: 'other_slot' (Xem khung giờ khác) | 'keep' (Giữ nguyên lịch) | 'skip' (Bỏ qua) | null.
 */
async function todayInsight(db, user, tz, lang = 'vi') {
  const T = (vi, en) => (lang === 'en' ? en : vi);
  const now = P.localNow(tz);
  const today = now.date;
  const nowMin = P.toMin(now.time);
  const w = await wellbeingToday(db, user.id, today);
  const em = energyMode(w.r);
  const psych = psychOf(user);
  const score = w.r.score;

  const tasks = await db.prepare('SELECT * FROM tasks WHERE user_id = ? AND date >= ? AND date <= ?').all(user.id, today, P.addDays(today, 2));
  const tasksOn = d => tasks.filter(t => t.date === d);
  const endOf = t => (t.end_time ? P.toMin(t.end_time) : t.start_time ? P.toMin(t.start_time) + (t.duration_minutes || 30) : 1440);
  const upcoming = tasksOn(today).filter(t => t.status !== 'completed' && endOf(t) > nowMin);

  // Mục tiêu còn giờ chưa có lịch, gấp nhất trước
  const RISK_ORDER = { high: 0, medium: 1, low: 2 };
  const goals = (await P.goalsWithProgress(db, user.id, tz, { includeDone: false, lang }))
    .filter(g => g.status === 'active')
    .map(g => ({ ...g, unscheduled: Math.max(0, g.progress.remaining_minutes - g.progress.scheduled_minutes_ahead) }))
    .filter(g => g.unscheduled >= 30 && g.progress.feasibility.level !== 'impossible')
    .map(g => ({ ...g, risk: goalRisk(g, today) }))
    .sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  const goal = goals[0] || null;

  // Tầng 1: thẻ ngữ cảnh
  const riskName = { high: T('Cao', 'High'), medium: T('Vừa', 'Medium'), low: T('Thấp', 'Low') };
  const tags = [score === null
    ? { text: T('Thân & tâm: chưa điểm danh', 'Body & mind: not checked in'), tone: 'neutral' }
    : { text: T(`Thân & tâm: ${score}/100`, `Body & mind: ${score}/100`), tone: score >= 75 ? 'good' : score >= 60 ? 'neutral' : 'bad' }];
  if (goal) tags.push({ text: T(`Rủi ro mục tiêu: ${riskName[goal.risk]}`, `Goal risk: ${riskName[goal.risk]}`), tone: goal.risk === 'high' ? 'bad' : goal.risk === 'medium' ? 'warn' : 'good' });

  // Mô tả trạng thái ngắn: "ngủ 7,5 giờ, căng thẳng thấp"
  const bits = [];
  if (w.sleep) bits.push(T(`ngủ ${String(w.sleep).replace('.', ',')} giờ`, `${w.sleep} h sleep`));
  if (w.stress) bits.push(w.stress <= 2 ? T('căng thẳng thấp', 'low stress') : w.stress >= 4 ? T('căng thẳng cao', 'high stress') : T(`căng thẳng ${w.stress}/5`, `stress ${w.stress}/5`));
  if (w.energy && !bits.length) bits.push(T(`năng lượng ${w.energy}/5`, `energy ${w.energy}/5`));
  const stateText = bits.length ? ` (${bits.join(', ')})` : '';
  const goalLine = goal ? T(
    `mục tiêu "${goal.title}" vẫn còn ${fmtH(goal.unscheduled)} giờ chưa được xếp lịch${goal.deadline ? ` trước hạn ${dmy(goal.deadline)}` : ''}.`,
    `the goal "${goal.title}" still has ${fmtH(goal.unscheduled)} h not scheduled${goal.deadline ? ` before ${goal.deadline}` : ''}.`) : '';

  const insight = {
    mode: em.mode, score, level: w.r.level, energy: w.energy, stress: w.stress, sleep: w.sleep, needs_checkin: w.r.level === 'none',
    tags, goal: goal && { id: goal.id, title: goal.title, unscheduled_minutes: goal.unscheduled, deadline: goal.deadline, risk: goal.risk },
    options: [], secondary: null
  };
  const riskBadge = goal ? { high: T('Mục tiêu cần gấp', 'Goal is urgent'), medium: T('Mục tiêu thiếu giờ', 'Goal needs time'), low: T('Mục tiêu còn thời gian', 'Goal on track') }[goal.risk] : '';
  const join = (...xs) => xs.filter(Boolean).join(' • ');

  // ================= Kịch bản B: năng lượng thấp → giảm tải + khung hồi phục
  if (em.lighten.length) {
    const reasonWord = { sleep: T('ngủ ít', 'little sleep'), stress: T('mức căng thẳng cao', 'high stress'), energy: T('năng lượng thấp', 'low energy'), mood: T('tâm trạng nặng nề', 'a heavy mood') };
    const reasons = w.r.signals.map(k => reasonWord[k]).filter(Boolean);
    insight.badge = em.mode === 'rest' ? T('Cảnh báo quá tải • Ưu tiên hồi phục', 'Overload warning • Recovery first') : T('Năng lượng thấp • Ưu tiên hồi phục', 'Low energy • Recovery first');
    insight.title = em.mode === 'rest' ? T('Hôm nay nên giảm tải', 'Lighten today') : T('Hôm nay làm nhẹ nhàng thôi', 'Take it easy today');
    insight.analysis = T(
      `Điểm Thân & tâm hôm nay chỉ đạt ${score}/100${reasons.length ? ` do ${listJoin(reasons, ' và ')}` : ''}. ` +
      (upcoming.length ? 'Nếu giữ nguyên lịch làm việc nặng hiện tại, hiệu suất sẽ giảm và dễ trễ kế hoạch dài hạn.' : 'Bạn không còn việc nào hôm nay, hãy dành thời gian hồi phục.'),
      `Today’s body & mind score is only ${score}/100${reasons.length ? ` because of ${listJoin(reasons, ' and ')}` : ''}. ` +
      (upcoming.length ? 'Keeping today’s heavy schedule will lower your output and risk your long-term plan.' : 'Nothing left today; use the time to recover.'));
    if (goal && goal.risk === 'high') insight.analysis += ' ' + T(`Trong khi đó, ${goalLine}`, `Meanwhile, ${goalLine}`);

    // Dời việc chưa gấp (giữ việc nghỉ ngơi / vận động nhẹ vì chúng giúp hồi sức)
    const movable = upcoming.filter(t => em.lighten.includes(t.priority) && !t.is_event && !isRestorative(t) && !(t.deadline && t.deadline <= today))
      .sort((a, b) => PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority]).slice(0, MAX_MOVES);
    const moves = await planMoves(db, user, tz, movable, { from: P.addDays(today, 1), today, T, why: t => T(`Ưu tiên ${t.priority === 'low' ? 'thấp' : 'vừa'}, chưa gấp: để dành sức cho việc quan trọng.`, `${t.priority === 'low' ? 'Low' : 'Medium'} priority, not urgent: saves energy for what matters.`) });

    // Chèn khung hồi phục 20 phút vào khoảng trống sớm nhất hôm nay (khi vẫn còn việc)
    const creates = [];
    const todaySlots = await usableSlots(db, user, tz, today, 0, { minMinutes: RECOVERY_MIN });
    if (upcoming.length && !upcoming.some(t => t.category === 'Rest' && t.start_time && P.toMin(t.start_time) - nowMin <= 120)) {
      const slot = todaySlots[0];
      if (slot) creates.push({ title: T('Nghỉ ngơi, giãn cơ', 'Rest and stretch'), category: 'Rest', priority: 'medium', date: today, start_time: P.toHM(slot.start), end_time: P.toHM(slot.start + RECOVERY_MIN) });
    }
    // Mục tiêu gấp mà năng lượng thấp: chia nhỏ thành một phiên 45 phút thay vì 2 giờ
    let split = null;
    if (goal && goal.risk === 'high') {
      const extra = creates.map(c => ({ date: c.date, start_time: c.start_time, end_time: c.end_time }));
      const slots = await usableSlots(db, user, tz, today, 1, { minMinutes: SPLIT_SESSION_MIN, extraTasks: extra });
      const slot = slots.find(x => x.date === today && x.start >= (creates[0] ? P.toMin(creates[0].end_time) : 0)) || slots[0];
      if (slot) {
        split = { goal_id: goal.id, title: goal.title, category: 'Study', priority: goal.priority || 'medium', date: slot.date, start_time: P.toHM(slot.start), end_time: P.toHM(slot.start + SPLIT_SESSION_MIN) };
        creates.push(split);
      }
    }

    const parts = [];
    if (moves.length) parts.push(T(`dời ${moves.length} tác vụ ưu tiên ${em.lighten.length > 1 ? 'thấp/vừa' : 'thấp'} sang ngày mai`, `move ${moves.length} ${em.lighten.length > 1 ? 'low/medium' : 'low'}-priority task(s) to tomorrow`));
    const rest = creates.find(c => c.category === 'Rest');
    if (rest) parts.push(T(`chèn ${RECOVERY_MIN} phút nghỉ ngơi/giãn cơ lúc ${rest.start_time}`, `add ${RECOVERY_MIN} minutes of rest/stretching at ${rest.start_time}`));
    if (split) parts.push(T(`chia "${goal.title}" thành phiên ${SPLIT_SESSION_MIN} phút (${dayWord(split.date, today, T)} ${split.start_time}–${split.end_time}) thay vì 2 giờ liền vì hạn đã gần`, `split "${goal.title}" into a ${SPLIT_SESSION_MIN}-minute session (${dayWord(split.date, today, T)} ${split.start_time}–${split.end_time}) instead of 2 hours, since the deadline is close`));
    if (parts.length) {
      insight.options = [{
        proposal: T(`AI gợi ý ${parts.join(', ')}.`, `AI suggests you ${parts.join(', ')}.`),
        apply_label: T('Tối ưu lịch nhẹ hơn', 'Lighten my schedule'),
        creates, moves
      }];
      insight.secondary = 'keep';
    } else {
      insight.proposal = upcoming.length
        ? T('Không còn việc chưa gấp để dời. Làm việc quan trọng nhất trước và nghỉ giữa các việc.', 'Nothing non-urgent left to move. Do the most important task first and rest in between.')
        : T('Nghỉ sớm, ngủ đủ để mai lấy lại sức.', 'Wind down early and sleep well to recharge.');
    }
    return insight;
  }

  // ================= Kịch bản A: đủ sức (hoặc chưa điểm danh) → xếp phiên tập trung cho mục tiêu thiếu giờ
  const energyBadge = em.mode === 'deep' ? T(`Năng lượng tốt (${score}đ)`, `Good energy (${score})`)
    : em.mode === 'normal' ? T(`Năng lượng vừa (${score}đ)`, `Moderate energy (${score})`)
      : T('Chưa điểm danh', 'Not checked in');
  insight.badge = join(energyBadge, riskBadge);
  const opening = em.mode === 'deep'
    ? T(`Chỉ số Thân & tâm của bạn đang ở mức ${score}/100${stateText}, rất lý tưởng cho công việc đòi hỏi tập trung sâu.`, `Your body & mind score is ${score}/100${stateText}: ideal for deep, focused work.`)
    : em.mode === 'normal'
      ? T(`Chỉ số Thân & tâm của bạn ở mức ${score}/100${stateText}, đủ sức cho các phiên làm việc ngắn khoảng 1 giờ.`, `Your body & mind score is ${score}/100${stateText}: fine for short sessions of about an hour.`)
      : T('Bạn chưa điểm danh hôm nay nên AI tạm tính phiên 1 giờ. Điểm danh 30 giây để gợi ý sát sức hơn.', 'You haven’t checked in today, so AI assumes 1-hour sessions. A 30-second check-in makes this fit you better.');

  if (!goal) {
    const focusTask = upcoming.filter(t => t.priority === 'high').sort((a, b) => (a.start_time || '99').localeCompare(b.start_time || '99'))[0];
    insight.title = focusTask ? T(`Tập trung vào "${focusTask.title}"`, `Focus on "${focusTask.title}"`) : T('Lịch hôm nay đang ổn', 'Today looks good');
    insight.analysis = `${opening} ` + T('Các mục tiêu đã đủ lịch trước hạn.', 'Your goals are fully scheduled before their deadlines.');
    insight.proposal = focusTask
      ? T(`Việc quan trọng nhất còn lại: "${focusTask.title}"${focusTask.start_time ? ` lúc ${focusTask.start_time}` : ''}. Làm việc này trước khi năng lượng còn tốt.`, `Most important task left: "${focusTask.title}"${focusTask.start_time ? ` at ${focusTask.start_time}` : ''}. Do it while your energy is good.`)
      : upcoming.length ? T(`Còn ${upcoming.length} việc hôm nay, cứ theo lịch là ổn.`, `${upcoming.length} task(s) left today; just follow the plan.`)
        : T('Bạn đã xong việc hôm nay. Có thể nghỉ ngơi hoặc thêm việc mới.', 'You’re done for today. Rest or add something new.');
    return insight;
  }

  insight.title = T(`Xếp lịch cho "${goal.title}"`, `Schedule "${goal.title}"`);
  insight.analysis = `${opening} ` + T(`Tuy nhiên, ${goalLine}`, `However, ${goalLine}`);
  const want = Math.min(em.session, roundUp15(goal.unscheduled));
  const slots = (await usableSlots(db, user, tz, today, 1, { minMinutes: Math.min(want, 60) }));
  // Năng lượng cao: khung trống dài nhất trong ngày trước (deep work); còn lại: khung sớm nhất trước
  const ordered = [...slots].sort((a, b) => (a.date === b.date ? (em.mode === 'deep' ? b.minutes - a.minutes || a.start - b.start : a.start - b.start) : a.date.localeCompare(b.date)));
  const maxFocus = Number(psych.max_focus_minutes) || 60;
  for (const slot of ordered.slice(0, 3)) {
    const minutes = Math.min(want, slot.minutes);
    const start = P.toHM(slot.start), end = P.toHM(slot.start + minutes);
    const ctx = slotContext(tasksOn(slot.date), slot.start, slot.start + minutes, T);
    const day = dayWord(slot.date, today, T);
    insight.options.push({
      proposal: T(
        `AI đề xuất xếp ${fmtH(minutes)} giờ làm việc tập trung cho "${goal.title}" vào khung ${start}–${end} ${day}${ctx ? ` (${ctx})` : ''}.${minutes > maxFocus ? ' Nhớ nghỉ 5–10 phút giữa chừng.' : ''}`,
        `AI suggests ${fmtH(minutes)} h of focused work on "${goal.title}" at ${start}–${end} ${day}${ctx ? ` (${ctx})` : ''}.${minutes > maxFocus ? ' Take a 5–10 minute break halfway.' : ''}`),
      apply_label: T(`Áp dụng vào lịch (${slot.date === today ? '' : `${day} `}${start}–${end})`, `Add to schedule (${slot.date === today ? '' : `${day} `}${start}–${end})`),
      creates: [{ goal_id: goal.id, title: goal.title, category: 'Study', priority: goal.priority || 'medium', date: slot.date, start_time: start, end_time: end }],
      moves: []
    });
  }
  if (insight.options.length) insight.secondary = insight.options.length > 1 ? 'other_slot' : 'skip';
  else insight.proposal = T('Hôm nay và ngày mai không còn khoảng trống đủ dài. Có thể dời bớt việc ưu tiên thấp hoặc lùi hạn chót.', 'No long enough gap today or tomorrow. Consider moving low-priority tasks or the deadline.');
  return insight;
}

/**
 * Tìm giờ mới cho từng việc (việc quan trọng trước), không đè lên nhau. from: ngày bắt đầu tìm.
 * Việc không có giờ: chỉ đổi ngày. Trả về [{ task_id, title, priority, from: {...}, to: {...}, why }].
 */
async function planMoves(db, user, tz, tasks, { from, today, T, why, notTodayFor = () => false, afterMin = null, days = 7 }) {
  const placed = [];
  const moves = [];
  const sorted = [...tasks].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
  for (const t of sorted) {
    const fromInfo = { date: t.date, start_time: t.start_time, end_time: t.end_time };
    if (!t.start_time) {
      const date = from > t.date ? from : P.addDays(t.date, 1);
      moves.push({ task_id: t.id, title: t.title, priority: t.priority, from: fromInfo, to: { date, start_time: null, end_time: null }, why: why(t) });
      continue;
    }
    const minutes = Math.max(15, P.taskMinutes(t) || 30);
    const until = t.deadline && t.deadline >= from ? Math.min(days, Math.max(0, P.daysBetween(from, t.deadline))) : days;
    let slots = await usableSlots(db, user, tz, from, until, { minMinutes: minutes, extraTasks: placed });
    if (afterMin !== null) slots = slots.map(s => (s.date === from && s.start < afterMin ? { ...s, start: roundUp15(afterMin), minutes: s.end - roundUp15(afterMin) } : s)).filter(s => s.minutes >= minutes);
    // Ngày sớm nhất còn chỗ; trong ngày đó giữ giờ cũ nếu còn trống (đỡ phải nhớ giờ mới)
    const first = pickSlot(slots, { today, focus: 'morning', preferFocus: false, minMinutes: minutes, notToday: notTodayFor(t) });
    if (!first) continue;
    const oldStart = P.toMin(t.start_time);
    const same = slots.find(s => s.date === first.date && s.start <= oldStart && s.end >= oldStart + minutes);
    const slot = same ? { ...same, start: oldStart } : first;
    const to = { date: slot.date, start_time: P.toHM(slot.start), end_time: P.toHM(slot.start + minutes) };
    placed.push({ date: to.date, start_time: to.start_time, end_time: to.end_time });
    moves.push({ task_id: t.id, title: t.title, priority: t.priority, from: fromInfo, to, why: why(t, to) });
  }
  return moves;
}

/** Đề xuất xếp lại sau khi báo gián đoạn, theo ưu tiên, hạn chót và năng lượng hôm nay. */
async function replanAfterDisruption(db, user, tz, disruption, affected, lang = 'vi') {
  const T = (vi, en) => (lang === 'en' ? en : vi);
  const today = P.localNow(tz).date;
  const nowMin = P.toMin(P.localNow(tz).time);
  const w = await wellbeingToday(db, user.id, today);
  const em = energyMode(w.r);
  const low = ['light', 'rest'].includes(em.mode);
  const from = disruption.date < today ? today : disruption.date;
  const afterMin = disruption.date === today || from === disruption.date
    ? Math.max(disruption.end_time ? P.toMin(disruption.end_time) : 0, from === today ? nowMin : 0)
    : null;
  const energyText = w.energy ? T(`năng lượng ${w.energy}/5`, `energy ${w.energy}/5`) : w.r.score !== null ? T(`điểm Thân & tâm ${w.r.score}`, `body & mind score ${w.r.score}`) : '';
  // Năng lượng thấp: chỉ việc ưu tiên cao (hoặc sắp tới hạn) còn được xếp lại trong ngày, việc khác sang hôm sau
  const notTodayFor = t => low && t.priority !== 'high' && !(t.deadline && t.deadline <= from);
  const why = (t, to) => {
    if (to && to.date === from && from === disruption.date) return t.priority === 'high'
      ? T('Ưu tiên cao: xếp vào khoảng trống sớm nhất sau gián đoạn.', 'High priority: placed in the first free slot after the disruption.')
      : T('Xếp vào khoảng trống còn lại trong ngày.', 'Placed in the remaining free time today.');
    if (notTodayFor(t)) return T(`${energyText ? `Hôm nay ${energyText}, ` : ''}việc chưa gấp nên dời sang hôm sau cho nhẹ.`, `${energyText ? `Today ${energyText}; ` : ''}not urgent, so moved to a later day.`);
    return t.priority === 'high' ? T('Ưu tiên cao: khoảng trống sớm nhất còn đủ thời lượng.', 'High priority: earliest gap long enough.')
      : T('Khoảng trống gần nhất còn đủ thời lượng.', 'Nearest gap long enough.');
  };
  const moves = await planMoves(db, user, tz, affected.filter(t => t.status !== 'completed'), { from, today, T, why, notTodayFor, afterMin });
  const missing = affected.filter(t => !moves.some(m => m.task_id === t.id)).map(t => ({ id: t.id, title: t.title }));
  const summary = !affected.length ? '' : low
    ? T(`Hôm nay bạn đang mệt${energyText ? ` (${energyText})` : ''}: AI giữ việc quan trọng, dời việc chưa gấp sang hôm sau.`, `You’re low on energy today${energyText ? ` (${energyText})` : ''}: AI keeps what matters and moves non-urgent tasks to later days.`)
    : T(`AI xếp lại theo mức ưu tiên và hạn chót${energyText ? `, với ${energyText}` : ''}.`, `AI re-planned by priority and deadline${energyText ? `, with ${energyText}` : ''}.`);
  return { mode: em.mode, score: w.r.score, summary, moves, missing };
}

/**
 * Thực hiện đề xuất: { creates: [...], moves: [{ task_id, to: { date, start_time, end_time } }], deletes: [id] }.
 * Mỗi mục kiểm tra trùng giờ riêng; mục lỗi bị bỏ qua và báo lại. Trả về { created, moved, skipped, undo }.
 */
async function applyPlan(db, user, body, tz) {
  const out = { created: [], moved: [], deleted: 0, skipped: [], undo: { moves: [], deletes: [] } };
  const now = new Date().toISOString();
  const okTime = (s, e) => P.isTime(s) && P.isTime(e) && e > s;

  for (const id of (Array.isArray(body.deletes) ? body.deletes : []).slice(0, 10)) {
    const r = await db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(String(id), user.id);
    out.deleted += r.changes || 0;
  }
  for (const m of (Array.isArray(body.moves) ? body.moves : []).slice(0, 10)) {
    const t = await db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(String(m.task_id), user.id);
    const to = m.to || {};
    if (!t || !P.isRealDate(to.date) || (to.start_time && !okTime(to.start_time, to.end_time))) { out.skipped.push({ id: m.task_id, reason: 'invalid' }); continue; }
    if (to.start_time) {
      const conflict = await P.findConflict(db, user.id, { date: to.date, start_time: to.start_time, end_time: to.end_time, excludeId: t.id });
      if (conflict) { out.skipped.push({ id: t.id, title: t.title, reason: 'conflict' }); continue; }
    }
    await db.prepare('UPDATE tasks SET date = ?, start_time = ?, end_time = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(to.date, to.start_time || null, to.start_time ? to.end_time : null, now, t.id, user.id);
    out.moved.push({ id: t.id, title: t.title, to });
    out.undo.moves.push({ task_id: t.id, to: { date: t.date, start_time: t.start_time, end_time: t.end_time } });
  }
  for (const c of (Array.isArray(body.creates) ? body.creates : []).slice(0, 5)) {
    const title = String(c.title || '').trim().slice(0, 200);
    if (!title || !P.isRealDate(c.date) || !okTime(c.start_time, c.end_time)) { out.skipped.push({ title, reason: 'invalid' }); continue; }
    const conflict = await P.findConflict(db, user.id, { date: c.date, start_time: c.start_time, end_time: c.end_time });
    if (conflict) { out.skipped.push({ title, reason: 'conflict' }); continue; }
    const goal_id = c.goal_id && (await db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(c.goal_id, user.id)) ? c.goal_id : null;
    const id = 'task_' + crypto.randomUUID();
    await Series.insertTask(db, {
      id, user_id: user.id, title, description: '', category: ['Study', 'Work', 'Exercise', 'Personal', 'Rest', 'Other'].includes(c.category) ? c.category : 'Study',
      priority: ['high', 'medium', 'low'].includes(c.priority) ? c.priority : 'medium', date: c.date, start_time: c.start_time, end_time: c.end_time,
      goal_id, duration_minutes: P.toMin(c.end_time) - P.toMin(c.start_time), created_at: now, updated_at: now
    });
    out.created.push({ id, title, date: c.date, start_time: c.start_time, end_time: c.end_time });
    out.undo.deletes.push(id);
  }
  return out;
}

module.exports = { todayInsight, replanAfterDisruption, applyPlan, energyMode };
