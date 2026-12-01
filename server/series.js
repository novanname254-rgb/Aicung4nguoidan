/**
 * Công việc lặp lại (chuỗi) và hoàn tác công việc.
 * Một chuỗi = nhiều dòng trong bảng tasks có cùng series_id. Lịch AI, công việc tự tạo và trợ lý AI đều dùng chung:
 * có hạn thì lặp đến hạn, không có hạn thì lặp P.HORIZON_DAYS ngày (6 tháng).
 * Quá nhiều dữ liệu thì rút ngắn lại (MAX_COPIES mỗi lần, MAX_FUTURE việc sắp tới mỗi người).
 */

const crypto = require('node:crypto');
const P = require('./planning');

const FREQS = ['daily', 'weekly', 'monthly'];
const MAX_COPIES = 800;
const MAX_FUTURE = 2500;

/** Còn được tạo thêm bao nhiêu việc lặp lại. */
async function copyBudget(db, userId, today) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE user_id = ? AND date >= ?').get(userId, today);
  return Math.max(0, Math.min(MAX_COPIES, MAX_FUTURE - Number((row && row.n) || 0)));
}

/** Cùng ngày trong tháng sau; tháng không có ngày đó (31, 29/2) thì lấy ngày cuối tháng. */
function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return `${last.toISOString().slice(0, 8)}${String(Math.min(d, last.getUTCDate())).padStart(2, '0')}`;
}

/** Các ngày lặp sau `date` (không gồm `date`) đến hết `until`. */
function repeatDates(date, freq, until) {
  const out = [];
  if (!FREQS.includes(freq)) return out;
  for (let i = 1; i <= P.HORIZON_DAYS; i++) {
    const next = freq === 'monthly' ? addMonths(date, i) : P.addDays(date, freq === 'weekly' ? 7 * i : i);
    if (next > until) break;
    out.push(next);
  }
  return out;
}

async function insertTask(db, t) {
  await db.prepare(`
    INSERT INTO tasks (id, user_id, title, description, category, priority, date, start_time, end_time, status, is_event, reminder_time, recurring, goal_id, duration_minutes, deadline, series_id, repeat_until, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(t.id, t.user_id, t.title, t.description || '', t.category, t.priority || 'medium', t.date, t.start_time || null, t.end_time || null,
    t.status || 'pending', t.is_event ? 1 : 0, t.reminder_time || null, t.recurring || 'none', t.goal_id || null, t.duration_minutes || null,
    t.deadline || null, t.series_id || null, t.repeat_until || null, t.created_at, t.updated_at);
}

/**
 * Biến một công việc đã lưu thành buổi đầu của chuỗi lặp và tạo các buổi sau.
 * until: ngày dừng người dùng chọn; bỏ trống thì theo hạn chót của việc, không có hạn thì 6 tháng.
 * Buổi nào trùng giờ thì bỏ qua. Trả về { created, skipped, repeatedUntil, shortened }.
 */
async function startSeries(db, userId, task, freq, { until = null, tz, checkBlocks = false } = {}) {
  if (!FREQS.includes(freq)) return { created: 0, skipped: 0, repeatedUntil: null, shortened: false };
  const today = P.localNow(tz).date;
  const wanted = P.isRealDate(until) ? until : (P.isRealDate(task.deadline) && task.deadline >= task.date ? task.deadline : null);
  const end = P.repeatEnd(task.date > P.horizonEnd(today) ? task.date : today, wanted) /* cùng ngày cuối với khung giờ và lịch AI */;
  const all = repeatDates(task.date, freq, end);
  const dates = all.slice(0, await copyBudget(db, userId, today));
  const shortened = dates.length < all.length;
  const lastDate = shortened ? (dates[dates.length - 1] || task.date) : end;
  const now = new Date().toISOString();
  const seriesId = 'ser_' + crypto.randomUUID();
  await db.prepare('UPDATE tasks SET series_id = ?, recurring = ?, repeat_until = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(seriesId, freq, lastDate, now, task.id, userId);
  let created = 0, skipped = 0;
  for (const date of dates) {
    if (task.start_time && task.end_time &&
      await P.findConflict(db, userId, { date, start_time: task.start_time, end_time: task.end_time, checkBlocks })) { skipped++; continue; }
    await insertTask(db, { ...task, id: 'task_' + crypto.randomUUID(), user_id: userId, date, status: 'pending',
      recurring: freq, series_id: seriesId, repeat_until: lastDate, created_at: now, updated_at: now });
    created++;
  }
  return { created, skipped, repeatedUntil: lastDate, shortened };
}

/** Các buổi chưa xong nằm sau ngày `task.date` trong cùng chuỗi. */
async function laterInSeries(db, userId, task) {
  if (!task.series_id) return [];
  return db.prepare("SELECT * FROM tasks WHERE user_id = ? AND series_id = ? AND date > ? AND id != ? AND status != 'completed'")
    .all(userId, task.series_id, task.date, task.id);
}

/** Xoá các công việc kèm nhật ký tiến độ của chúng. Trả về dữ liệu để hoàn tác: { tasks, logs }. */
async function deleteTasks(db, userId, ids) {
  const undo = { tasks: [], logs: [] };
  for (const id of ids) {
    const task = await db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId);
    if (!task) continue;
    undo.logs.push(...await db.prepare("SELECT * FROM progress_logs WHERE user_id = ? AND task_id = ? AND kind = 'task_done'").all(userId, id));
    undo.tasks.push(task);
    await db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(id, userId);
    await db.prepare("DELETE FROM progress_logs WHERE user_id = ? AND task_id = ? AND kind = 'task_done'").run(userId, id);
  }
  return undo;
}

const ID_RE = /^[\w.-]{1,120}$/;
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);

/**
 * Hoàn tác: việc đã xoá được thêm lại nguyên vẹn; việc còn đó chỉ được trả lại ngày, giờ, thời lượng (sau khi kéo thả).
 * Dữ liệu do trình duyệt gửi lại nên được kiểm tra từng trường, và không bao giờ đụng tới dòng của người khác.
 */
async function restoreTasks(db, userId, body) {
  const tasks = (Array.isArray(body.tasks) ? body.tasks : []).slice(0, MAX_COPIES + 200);
  const logs = (Array.isArray(body.logs) ? body.logs : []).slice(0, MAX_COPIES + 200);
  const now = new Date().toISOString();
  const back = new Set();
  let restored = 0;
  for (const t of tasks) {
    if (!t || !ID_RE.test(t.id || '') || !P.isRealDate(t.date) || typeof t.title !== 'string' || !t.title.trim() || typeof t.category !== 'string') continue;
    const start = P.isTime(t.start_time) ? t.start_time : null;
    const end = P.isTime(t.end_time) || t.end_time === '24:00' ? t.end_time : null;
    const minutes = Number.isInteger(Number(t.duration_minutes)) && Number(t.duration_minutes) > 0 && Number(t.duration_minutes) <= 1440 ? Number(t.duration_minutes) : null;
    const existing = await db.prepare('SELECT user_id FROM tasks WHERE id = ?').get(t.id);
    if (existing) {
      if (existing.user_id !== userId) continue;
      await db.prepare('UPDATE tasks SET date = ?, start_time = ?, end_time = ?, duration_minutes = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(t.date, start, end, minutes, now, t.id, userId);
    } else {
      const goal = t.goal_id && await db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(String(t.goal_id), userId);
      await insertTask(db, {
        id: t.id, user_id: userId, title: t.title.slice(0, 500), description: text(t.description, 5000), category: t.category.slice(0, 40),
        priority: ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium',
        date: t.date, start_time: start, end_time: end,
        status: text(t.status, 20) || 'pending', is_event: Number(t.is_event) === 1,
        reminder_time: text(t.reminder_time, 20), recurring: FREQS.includes(t.recurring) ? t.recurring : 'none',
        goal_id: goal ? goal.id : null, duration_minutes: minutes, deadline: P.isRealDate(t.deadline) ? t.deadline : null,
        series_id: ID_RE.test(t.series_id || '') ? t.series_id : null, repeat_until: P.isRealDate(t.repeat_until) ? t.repeat_until : null,
        created_at: text(t.created_at, 40) || now, updated_at: now
      });
      back.add(t.id);
    }
    restored++;
  }
  for (const l of logs) {
    const minutes = Number(l && l.minutes);
    if (!l || !ID_RE.test(l.id || '') || !back.has(l.task_id) || !P.isRealDate(l.log_date) || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) continue;
    if (await db.prepare('SELECT id FROM progress_logs WHERE id = ?').get(l.id)) continue;
    const goal = l.goal_id && await db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(String(l.goal_id), userId);
    await db.prepare(`INSERT INTO progress_logs (id, user_id, goal_id, task_id, log_date, minutes, kind, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'task_done', ?, ?)`).run(l.id, userId, goal ? goal.id : null, l.task_id, l.log_date, minutes, text(l.note, 500), text(l.created_at, 40) || now);
  }
  return restored;
}

module.exports = { FREQS, copyBudget, repeatDates, insertTask, startSeries, laterInSeries, deleteTasks, restoreTasks };
