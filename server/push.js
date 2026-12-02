/**
 * Nhắc việc bằng Web Push: điện thoại / máy tính vẫn nhận thông báo khi đã tắt app.
 *
 * Cần biến môi trường:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  (tạo một lần: npx web-push generate-vapid-keys)
 *   VAPID_SUBJECT                        (mailto:… hoặc https://…, mặc định là địa chỉ trang)
 *   CRON_SECRET                          (khoá bảo vệ /api/push/tick)
 * Một dịch vụ hẹn giờ bên ngoài (VD cron-job.org) gọi GET /api/push/tick khoảng 5 phút một lần,
 * kèm header "Authorization: Bearer <CRON_SECRET>". Mỗi lần gọi, máy chủ gửi (theo múi giờ của thiết bị, trừ giờ yên tĩnh):
 * - Công việc chưa xong: nhắc lại từ lúc bắt đầu đến khi xong hoặc hết giờ, các lần cách nhau giãn dần (R.NUDGE_GAPS);
 *   hết giờ mà vẫn chưa xong thì hỏi han nhẹ nhàng thêm vài lần trong 1 giờ (R.MAX_MISSED, R.MISSED_GAPS).
 * - Uống nước, lời chúc / câu đùa / động lực, nghỉ mắt, điểm danh, cảm xúc, hạn chót, mục tiêu: xem server/reminders.js.
 */
const crypto = require('node:crypto');
const P = require('./planning');
const R = require('./reminders');

let webpush = null;

// Dán khoá vào Vercel rất dễ dính dấu xuống dòng / dấu cách / dấu nháy / "=" ở cuối. Trình duyệt bỏ qua các ký tự
// này (vẫn đăng ký được) nhưng web-push thì từ chối khoá, nên mọi thông báo đều hỏng. Vì vậy làm sạch trước khi dùng.
const envText = name => String(process.env[name] || '').trim().replace(/^["']+|["']+$/g, '').trim();
const vapidKey = name => envText(name).replace(/\s+/g, '').replace(/=+$/, '');
const publicKey = () => vapidKey('VAPID_PUBLIC_KEY') || null;
const cronSecret = () => envText('CRON_SECRET');

function lib() {
  if (!webpush) {
    const wp = require('web-push');
    wp.setVapidDetails(envText('VAPID_SUBJECT') || 'https://aicung4nguoidan.vercel.app', publicKey(), vapidKey('VAPID_PRIVATE_KEY'));
    webpush = wp; // chỉ giữ lại khi khoá hợp lệ
  }
  return webpush;
}

/** Có đủ khoá VÀ khoá dùng được (không chỉ kiểm tra "có biến môi trường"). */
function isPushConfigured() {
  if (!publicKey() || !vapidKey('VAPID_PRIVATE_KEY')) return false;
  try {
    lib();
    return true;
  } catch (err) {
    console.error('[LifeCare Push] VAPID key không hợp lệ:', err.message);
    return false;
  }
}

const AFTER_END = 60;        // phút: còn nhắc "xong chưa?" sau giờ kết thúc (giống lúc đang mở app)
const MAX_WATER = 20;        // chặn trên cho một ngày
const JITTER_MS = 90 * 1000; // dịch vụ hẹn giờ có thể gọi sớm hơn một chút
const hm = s => { const [h, m] = String(s || '').split(':').map(Number); return h * 60 + m; };
const subId = endpoint => 'push_' + crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 24);

function cleanSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const endpoint = typeof sub.endpoint === 'string' && /^https:\/\//.test(sub.endpoint) ? sub.endpoint.slice(0, 1000) : null;
  const p256dh = sub.keys && typeof sub.keys.p256dh === 'string' ? sub.keys.p256dh.slice(0, 200) : null;
  const auth = sub.keys && typeof sub.keys.auth === 'string' ? sub.keys.auth.slice(0, 100) : null;
  return endpoint && p256dh && auth ? { endpoint, p256dh, auth } : null;
}

async function subscribe(db, userId, { subscription, tz, language }) {
  const s = cleanSubscription(subscription);
  if (!s) return false;
  const now = new Date().toISOString();
  const id = subId(s.endpoint);
  // Cùng thiết bị đăng nhập tài khoản khác: chuyển đăng ký sang tài khoản mới
  await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
  await db.prepare(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, tz, language, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, userId, s.endpoint, s.p256dh, s.auth, P.validTimezone(tz) || null, language === 'en' ? 'en' : 'vi', now, now);
  return true;
}

async function unsubscribe(db, userId, endpoint) {
  if (endpoint) await db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?').run(subId(endpoint), userId);
  else await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
}

/** Thiết bị này có đang được đăng ký cho ĐÚNG tài khoản này trên máy chủ không. */
const isSubscribed = async (db, userId, endpoint) =>
  Boolean(await db.prepare('SELECT 1 AS x FROM push_subscriptions WHERE id = ? AND user_id = ?').get(subId(endpoint), userId));

const countSubscriptions = async (db, userId) =>
  (await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(userId)).n;

/** Gửi tới một thiết bị. Trả về { ok, gone, code }: gone = thiết bị đã huỷ đăng ký (đã xoá khỏi danh sách). */
async function sendTo(db, sub, payload, { urgency = 'high', ttl = 1800 } = {}) {
  try {
    await lib().sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      TTL: ttl, urgency,
      // Máy đang mất mạng: lời nhắc mới thay lời nhắc cũ cùng loại, không dồn thành nhiều thông báo
      topic: crypto.createHash('sha256').update(String(payload.tag || 'lifecare')).digest('base64url').slice(0, 32)
    });
    return { ok: true };
  } catch (err) {
    // Thiết bị đã huỷ đăng ký / hết hạn: xoá
    const gone = err.statusCode === 404 || err.statusCode === 410;
    if (gone) await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
    else console.warn('[LifeCare Push] Gửi lỗi:', err.statusCode || '', err.message, String(err.body || '').slice(0, 200));
    return { ok: false, gone, code: err.statusCode || 'network' };
  }
}

/**
 * Gửi một lời nhắc tới mọi thiết bị của người dùng nếu đã tới lượt, rồi ghi lại lần gửi.
 * every: số phút giữa hai lần (0 = chỉ một lần), hoặc hàm (số lần đã gửi) => số phút; max: số lần tối đa cho khoá này.
 * load (tuỳ chọn): chỉ chạy khi đã tới lượt, trả về hàm nội dung hoặc null (không cần nhắc);
 * once: kết quả null cũng được ghi lại để hôm đó không kiểm tra nữa.
 * Không tới được thiết bị nào vì lỗi tạm thời thì trả lại trạng thái cũ để lần hẹn giờ sau thử lại.
 */
async function remind(db, userId, list, { key, every = 0, max = 1, urgency, ttl, build, load, once = false }, stats) {
  const prev = await db.prepare('SELECT sent_at, times FROM push_sent WHERE id = ?').get(key);
  const times = prev ? Number(prev.times) || 1 : 0;
  if (times >= max) return;
  const gap = typeof every === 'function' ? every(times) : every;
  if (prev && Date.now() - Date.parse(prev.sent_at) < gap * 60000 - JITTER_MS) return;
  const message = load ? await load() : null;
  if (load && !message && !once) return;
  const nowIso = new Date().toISOString();
  if (prev) await db.prepare('UPDATE push_sent SET sent_at = ?, times = ? WHERE id = ?').run(nowIso, times + 1, key);
  else await db.prepare('INSERT INTO push_sent (id, user_id, sent_at, times) VALUES (?, ?, ?, 1)').run(key, userId, nowIso);
  if (load && !message) return;
  let delivered = false, retry = false;
  for (const sub of list) {
    const r = await sendTo(db, sub, { url: '/', ...build(sub.language === 'en', times, message) }, { urgency, ttl });
    if (r.ok) { stats.sent++; delivered = true; }
    else { stats.failed++; if (!r.gone) retry = true; }
  }
  if (!delivered && retry) {
    if (prev) await db.prepare('UPDATE push_sent SET sent_at = ?, times = ? WHERE id = ?').run(prev.sent_at, times, key);
    else await db.prepare('DELETE FROM push_sent WHERE id = ?').run(key);
  }
}

/**
 * Ghi lại lần dịch vụ hẹn giờ vừa gọi, để Cài đặt báo được khi nó ngừng hoặc gọi quá thưa. Ghi cả trong giờ yên tĩnh.
 * Một dòng push_sent cho mỗi người có thiết bị đăng ký: sent_at = lần gọi này, times = số phút từ lần gọi trước (0 = lần đầu).
 */
const tickKey = userId => `tick|${userId}`;
async function recordTick(db, userId) {
  const prev = await db.prepare('SELECT sent_at FROM push_sent WHERE id = ?').get(tickKey(userId));
  const now = new Date();
  if (prev) {
    const gap = Math.max(1, Math.round((now.getTime() - Date.parse(prev.sent_at)) / 60000));
    await db.prepare('UPDATE push_sent SET sent_at = ?, times = ? WHERE id = ?').run(now.toISOString(), gap, tickKey(userId));
  } else await db.prepare('INSERT INTO push_sent (id, user_id, sent_at, times) VALUES (?, ?, ?, 0)').run(tickKey(userId), userId, now.toISOString());
}

/** { ageMinutes, gapMinutes } của lần gọi gần nhất (gap = null nếu mới có một lần); null nếu chưa có lần nào. */
async function lastTick(db, userId) {
  const row = await db.prepare('SELECT sent_at, times FROM push_sent WHERE id = ?').get(tickKey(userId));
  if (!row) return null;
  // Tính tuổi ở máy chủ: đồng hồ của điện thoại có thể sai
  return { ageMinutes: Math.max(0, Math.floor((Date.now() - Date.parse(row.sent_at)) / 60000)), gapMinutes: Number(row.times) || null };
}

/** Mọi lời nhắc của một người: công việc (lặp lại đến khi xong), uống nước, lời chúc và R.extraReminders. */
async function tickUser(db, userId, list, stats) {
  const settings = await db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  const now = P.localNow(list[0].tz || undefined);
  const nowMin = hm(now.time);
  if (R.inQuiet(settings, nowMin)) return; // giờ yên tĩnh: không gửi bất kỳ lời nhắc nào
  const ttl = R.pushTtl(settings, nowMin);

  if (!(settings && R.isOff(settings.remind_tasks))) {
    const muted = R.mutedTasks(settings);
    const tasks = await db.prepare("SELECT id, title, start_time, end_time, duration_minutes, status FROM tasks WHERE user_id = ? AND date = ? AND start_time IS NOT NULL AND start_time != ''")
      .all(userId, now.date);
    for (const t of tasks) {
      if (t.status === 'completed' || muted.has(t.id)) continue;
      const start = hm(t.start_time);
      const end = t.end_time ? hm(t.end_time) : start + (t.duration_minutes || 30);
      if (nowMin < start || nowMin > end + AFTER_END) continue;
      const ended = nowMin >= end;
      const task = { title: t.title, start: t.start_time, end: t.end_time || P.toHM(Math.min(end, 1439)) };
      await remind(db, userId, list, {
        key: `${t.id}|${now.date}|${ended ? 'end' : 'start'}`, urgency: 'high', ttl,
        // Trong giờ làm: nhắc đến khi xong hoặc hết giờ, giãn dần. Hết giờ mà chưa xong: hỏi han vài lần, thưa hơn.
        every: times => R.taskGap(ended, times),
        max: ended ? R.MAX_MISSED : Infinity,
        build: (en, times) => ({ ...R.taskMessage({ task, ended, times })(en), tag: `task-${t.id}` })
      }, stats);
    }
  }

  const user = await db.prepare('SELECT id, psych_profile FROM users WHERE id = ?').get(userId);
  for (const x of R.extraReminders(db, user, settings, { date: now.date, nowMin, tz: list[0].tz || undefined })) {
    await remind(db, userId, list, {
      key: R.extraKey(x.id, userId, now.date), every: x.every, max: x.max, once: x.once, load: x.load, urgency: 'normal', ttl,
      build: (en, times, message) => ({ ...message(en), tag: `extra-${x.id}`, url: `/?view=${x.view}` })
    }, stats);
  }

  const slot = R.cheerSlot(settings, user, nowMin);
  const ml = await R.waterToday(db, userId, now.date);
  const water = R.waterNeeded(settings, user, nowMin, ml);
  if (!slot && !water) return;
  const gentle = await R.isHardDay(db, userId, now.date);
  if (water) {
    const message = R.waterMessage({ userId, date: now.date, nowMin, ml, gentle });
    await remind(db, userId, list, {
      key: `water|${userId}|${now.date}`, every: R.planFor(settings).water_minutes, max: MAX_WATER, urgency: 'normal', ttl,
      build: en => ({ ...message(en), tag: 'water' })
    }, stats);
  }
  if (slot) {
    const message = R.cheerMessage({ userId, date: now.date, slot, gentle });
    await remind(db, userId, list, {
      key: `cheer|${userId}|${now.date}|${slot}`, urgency: 'normal', ttl,
      build: en => ({ ...message(en), tag: 'cheer', slot })
    }, stats);
  }
}

/** Gửi mọi lời nhắc tới lượt. Trả về { sent, failed, devices } để xem được trong nhật ký của dịch vụ hẹn giờ. */
async function tick(db) {
  if (!isPushConfigured()) return { sent: 0, failed: 0, reason: 'VAPID keys missing or invalid' };
  const subs = await db.prepare('SELECT * FROM push_subscriptions').all();
  const byUser = new Map();
  subs.forEach(s => { if (!byUser.has(s.user_id)) byUser.set(s.user_id, []); byUser.get(s.user_id).push(s); });
  const stats = { sent: 0, failed: 0 };
  for (const [userId, list] of byUser) {
    try {
      await recordTick(db, userId);
      await tickUser(db, userId, list, stats);
    } catch (err) { // lỗi của một người không được chặn lời nhắc của người khác
      stats.errors = (stats.errors || 0) + 1;
      console.error('[LifeCare Push] Lỗi khi nhắc một người dùng:', err.message);
    }
  }
  // Dọn nhật ký đã gửi cũ hơn 3 ngày
  await db.prepare('DELETE FROM push_sent WHERE sent_at < ?').run(new Date(Date.now() - 3 * 86400000).toISOString());
  return { ...stats, devices: subs.length };
}

/** Gửi thử một thông báo tới các thiết bị của người dùng (nút "Gửi thử" trong Cài đặt). */
async function sendTest(db, userId, language) {
  const list = await db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
  let sent = 0, code = null;
  for (const sub of list) {
    const r = await sendTo(db, sub, {
      title: language === 'en' ? 'LifeCare reminders are on' : 'Đã bật nhắc việc LifeCare',
      body: language === 'en' ? 'You will be reminded even when the app is closed.' : 'Bạn sẽ được nhắc cả khi đã tắt app.',
      tag: 'lifecare-test', url: '/'
    });
    if (r.ok) sent++; else code = r.code;
  }
  return { sent, devices: list.length, code };
}

module.exports = { isPushConfigured, publicKey, cronSecret, subscribe, unsubscribe, isSubscribed, countSubscriptions, lastTick, tick, sendTest };
