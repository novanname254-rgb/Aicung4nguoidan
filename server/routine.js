/**
 * Thời gian biểu cố định: thêm / sửa / kéo / xoá khung giờ, cho MỌI TUẦN hoặc CHỈ MỘT TUẦN, và hoàn tác.
 *
 * - Khung giờ thường: lặp theo thứ. end_date (tuỳ chọn) = ngày dừng; bỏ trống thì luôn có sẵn 6 tháng tới.
 * - skip_dates: các ngày khung giờ thường không áp dụng (vì tuần đó đã sửa riêng).
 * - Khung giờ riêng của một tuần: start_date = thứ Hai, end_date = Chủ nhật của tuần đó.
 * Mỗi thao tác tính ra danh sách mới, kiểm tra trùng giờ, rồi mới lưu; nên không bao giờ lưu dở dang.
 */

const crypto = require('node:crypto');
const P = require('./planning');

const FIELDS = ['block_type', 'label', 'start_time', 'end_time', 'days', 'start_date', 'end_date', 'skip_dates'];
const ID_RE = /^[\w.-]{1,120}$/;
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });
const newId = () => 'blk_' + crypto.randomUUID();
const rowsOf = (db, userId) => db.prepare('SELECT * FROM routine_blocks WHERE user_id = ? ORDER BY start_time').all(userId);
const mondayOf = date => P.addDays(date, -((P.DAY_KEYS.indexOf(P.dayKey(date)) + 6) % 7));
const addSkips = (block, dates) => [...new Set([...P.parseDates(block.skip_dates), ...dates])].sort().join(',') || null;
/** Danh sách thứ, bắt đầu từ thứ Hai (cùng dạng với các mẫu có sẵn). */
const dayText = value => { const days = P.parseDays(value); return [...days.filter(d => d !== 'sun'), ...days.filter(d => d === 'sun')].join(','); };
const same = (a, b) => FIELDS.every(k => (a[k] || null) === (b[k] || null));

/** Kiểm tra dữ liệu khung giờ. Trả về [dữ liệu sạch, lỗi]. */
function validate(b, partial) {
  const out = {};
  if (b.block_type !== undefined || !partial) {
    if (!P.BLOCK_TYPES.includes(b.block_type)) return [null, 'Loại khung giờ không hợp lệ.'];
    out.block_type = b.block_type;
  }
  if (b.label !== undefined) out.label = String(b.label || '').trim().slice(0, 80) || null;
  for (const k of ['start_time', 'end_time']) {
    if (b[k] !== undefined || !partial) {
      if (!P.isTime(b[k])) return [null, 'Giờ phải có dạng HH:MM.'];
      out[k] = b[k];
    }
  }
  if (out.start_time && out.end_time && out.start_time === out.end_time) return [null, 'Giờ bắt đầu và kết thúc không được trùng nhau.'];
  if (b.days !== undefined || !partial) {
    out.days = dayText(b.days);
    if (!out.days) return [null, 'Chọn ít nhất một ngày trong tuần.'];
  }
  return [out, null];
}

function clean(b, partial) {
  const [out, problem] = validate(b || {}, partial);
  if (problem) throw fail(400, problem);
  return out;
}

/** Ngày dừng người dùng chọn: undefined = giữ nguyên, rỗng = không thời hạn. */
function cleanUntil(value, today) {
  if (value === undefined) return undefined;
  if (!value) return null;
  if (!P.isRealDate(value) || value < today) throw fail(400, 'Ngày kết thúc phải từ hôm nay trở đi.');
  return value;
}

function weekStart(value) {
  if (!P.isRealDate(value)) throw fail(400, 'Cần chọn tuần áp dụng.');
  return mondayOf(value);
}

const find = (blocks, id) => {
  const block = blocks.find(b => b.id === id);
  if (!block) throw fail(404, 'Không tìm thấy khung giờ.');
  return block;
};

/** Các ngày trong tuần `monday` mà khung giờ đang áp dụng. */
const datesInWeek = (block, monday) => Array.from({ length: 7 }, (_, i) => P.addDays(monday, i)).filter(d => P.occursOn(block, d));

/** Lưu phần khác nhau giữa before và after. Trả về dữ liệu hoàn tác { restore, remove }. */
async function save(db, userId, before, after, check, tz) {
  for (const id of check) {
    const block = after.find(b => b.id === id);
    const clash = P.findBlockConflict(after, block, id, tz);
    if (clash) {
      const on = clash.date ? ` ngày ${clash.date.slice(8, 10)}/${clash.date.slice(5, 7)}` : '';
      throw fail(409, `Khung giờ này trùng với "${clash.title}" (${clash.start}–${clash.end})${on}. Hãy chọn giờ còn trống.`, { conflict: clash });
    }
  }
  const now = new Date().toISOString();
  const undo = { restore: [], remove: [] };
  for (const old of before) {
    const next = after.find(b => b.id === old.id);
    if (!next) {
      await db.prepare('DELETE FROM routine_blocks WHERE id = ? AND user_id = ?').run(old.id, userId);
      undo.restore.push(old);
    } else if (!same(old, next)) {
      await write(db, userId, next, now, true);
      undo.restore.push(old);
    }
  }
  for (const b of after) {
    if (before.some(o => o.id === b.id)) continue;
    await write(db, userId, b, now, false);
    undo.remove.push(b.id);
  }
  return undo;
}

async function write(db, userId, b, now, exists) {
  const values = FIELDS.map(k => b[k] || null);
  if (exists) {
    await db.prepare(`UPDATE routine_blocks SET ${FIELDS.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`).run(...values, now, b.id, userId);
  } else {
    await db.prepare(`INSERT INTO routine_blocks (id, user_id, ${FIELDS.join(', ')}, created_at, updated_at) VALUES (?, ?, ${FIELDS.map(() => '?').join(', ')}, ?, ?)`)
      .run(b.id, userId, ...values, b.created_at || now, now);
  }
}

/** Thêm khung giờ. body.scope = 'week' + body.week_start: chỉ tuần đó. */
async function add(db, userId, body, tz) {
  const before = await rowsOf(db, userId);
  const block = { id: newId(), ...clean(body, false) };
  block.label = block.label || P.BLOCK_LABELS[block.block_type];
  if (body.scope === 'week') {
    block.start_date = weekStart(body.week_start);
    block.end_date = P.addDays(block.start_date, 6);
  } else block.end_date = cleanUntil(body.until, P.localNow(tz).date) || null;
  const undo = await save(db, userId, before, [...before, block], [block.id], tz);
  return { undo, block };
}

async function update(db, userId, id, body, tz) {
  const before = await rowsOf(db, userId);
  const current = find(before, id);
  const fields = clean(body, true);
  const until = cleanUntil(body.until, P.localNow(tz).date);
  if (!Object.keys(fields).length && until === undefined) throw fail(400, 'Không có gì để cập nhật.');
  if (body.scope === 'week' && !P.isWeekOnly(current)) {
    const monday = weekStart(body.week_start);
    const dates = datesInWeek(current, monday);
    if (!dates.length) throw fail(400, 'Khung giờ này không áp dụng trong tuần đang xem.');
    const copy = { ...current, ...fields, id: newId(), created_at: null, start_date: monday, end_date: P.addDays(monday, 6), skip_dates: null };
    const after = [...before.map(b => (b.id === id ? { ...b, skip_dates: addSkips(b, dates) } : b)), copy];
    return { undo: await save(db, userId, before, after, [copy.id], tz), block: copy };
  }
  const next = { ...current, ...fields };
  if (until !== undefined && !P.isWeekOnly(current)) next.end_date = until;
  const after = before.map(b => (b.id === id ? next : b));
  return { undo: await save(db, userId, before, after, [id], tz), block: next };
}

/** Kéo một lần xuất hiện (from_date) sang to_date / giờ khác trong cùng tuần. */
async function move(db, userId, id, body, tz) {
  const before = await rowsOf(db, userId);
  const current = find(before, id);
  const times = clean({ start_time: body.start_time, end_time: body.end_time }, true);
  if (!times.start_time || !times.end_time) throw fail(400, 'Giờ phải có dạng HH:MM.');
  const { from_date: from, to_date: to } = body;
  if (!P.isRealDate(from) || !P.isRealDate(to) || mondayOf(from) !== mondayOf(to)) throw fail(400, 'Chỉ kéo được trong cùng một tuần.');
  if (!P.occursOn(current, from)) throw fail(409, 'Khung giờ vừa thay đổi. Hãy tải lại rồi thử lại.');
  const fromDay = P.dayKey(from);
  const toDay = P.dayKey(to);

  if (body.scope === 'week' && !P.isWeekOnly(current)) {
    const monday = mondayOf(from);
    const copy = { ...current, ...times, id: newId(), created_at: null, days: toDay, start_date: monday, end_date: P.addDays(monday, 6), skip_dates: null };
    const after = [...before.map(b => (b.id === id ? { ...b, skip_dates: addSkips(b, [from]) } : b)), copy];
    return { undo: await save(db, userId, before, after, [copy.id], tz) };
  }

  // Mọi tuần: chỉ đổi thứ được kéo. Các tuần đã sửa riêng thứ đó vẫn giữ nguyên (ngày bỏ qua dời theo thứ mới).
  const skips = P.parseDates(current.skip_dates);
  const moved = skips.filter(d => P.dayKey(d) === fromDay).map(d => P.addDays(d, P.daysBetween(from, to))).join(',') || null;
  const days = P.parseDays(current.days);
  if (days.length === 1) {
    const after = before.map(b => (b.id === id ? { ...b, ...times, days: toDay, skip_dates: moved } : b));
    return { undo: await save(db, userId, before, after, [id], tz) };
  }
  const part = { ...current, ...times, id: newId(), created_at: null, days: toDay, skip_dates: moved };
  const rest = { ...current, days: dayText(days.filter(d => d !== fromDay)), skip_dates: skips.filter(d => P.dayKey(d) !== fromDay).join(',') || null };
  return { undo: await save(db, userId, before, [...before.map(b => (b.id === id ? rest : b)), part], [part.id], tz) };
}

async function remove(db, userId, id, { scope, week_start: week } = {}, tz) {
  const before = await rowsOf(db, userId);
  const current = find(before, id);
  if (scope === 'week' && !P.isWeekOnly(current)) {
    const dates = datesInWeek(current, weekStart(week));
    if (!dates.length) throw fail(400, 'Khung giờ này không áp dụng trong tuần đang xem.');
    return { undo: await save(db, userId, before, before.map(b => (b.id === id ? { ...b, skip_dates: addSkips(b, dates) } : b)), [], tz) };
  }
  return { undo: await save(db, userId, before, before.filter(b => b.id !== id), [], tz) };
}

/** Áp dụng mẫu có sẵn, hoặc mẫu "Khác" (body.custom: giờ dậy, giờ ngủ, giờ bận tự điền). */
async function applyTemplate(db, userId, body, tz) {
  let template = Object.hasOwn(P.ROUTINE_TEMPLATES, body.template) ? P.ROUTINE_TEMPLATES[body.template] : null;
  if (body.template === 'other') {
    const [custom, problem] = P.customTemplate(body.custom);
    if (problem) throw fail(400, problem);
    template = custom;
  }
  if (!template) throw fail(400, 'Mẫu không tồn tại.');
  const onlyDays = body.days ? P.parseDays(body.days) : null;
  const before = await rowsOf(db, userId);
  const created = template
    .map(b => ({ ...b, days: (onlyDays ? b.days.filter(d => onlyDays.includes(d)) : b.days).join(',') }))
    .filter(b => b.days)
    .map(b => ({ id: newId(), ...b }));
  if (!created.length) throw fail(400, 'Mẫu này không có khung giờ nào trong các ngày đã chọn.');
  // Không thay thế: chỉ thêm những khung giờ còn chỗ trống, không đè lên khung giờ đang có
  const after = body.replace ? [] : [...before];
  let added = 0;
  for (const b of created) {
    if (!body.replace && P.findBlockConflict(after, b, null, tz)) continue;
    after.push(b);
    added++;
  }
  return { undo: await save(db, userId, before, after, [], tz), created: added, skipped: created.length - added };
}

/** Hoàn tác thao tác vừa làm bằng dữ liệu { restore, remove } mà thao tác đó trả về. */
async function undo(db, userId, body) {
  const restore = (Array.isArray(body.restore) ? body.restore : []).slice(0, 200);
  const removeIds = (Array.isArray(body.remove) ? body.remove : []).filter(id => typeof id === 'string').slice(0, 200);
  const rows = restore.map(raw => {
    if (!raw || !ID_RE.test(raw.id || '')) throw fail(400, 'Dữ liệu hoàn tác không hợp lệ.');
    return {
      id: raw.id, ...clean(raw, false),
      start_date: P.isRealDate(raw.start_date) ? raw.start_date : null,
      end_date: P.isRealDate(raw.end_date) ? raw.end_date : null,
      skip_dates: P.parseDates(raw.skip_dates).join(',') || null,
      created_at: typeof raw.created_at === 'string' ? raw.created_at.slice(0, 40) : null
    };
  });
  const owners = new Map();
  for (const r of rows) {
    const existing = await db.prepare('SELECT user_id FROM routine_blocks WHERE id = ?').get(r.id);
    if (existing && existing.user_id !== userId) throw fail(404, 'Không tìm thấy khung giờ.');
    owners.set(r.id, !!existing);
  }
  const now = new Date().toISOString();
  for (const id of removeIds) await db.prepare('DELETE FROM routine_blocks WHERE id = ? AND user_id = ?').run(id, userId);
  for (const r of rows) await write(db, userId, r, now, owners.get(r.id) && !removeIds.includes(r.id));
}

module.exports = { rowsOf, add, update, move, remove, applyTemplate, undo };
