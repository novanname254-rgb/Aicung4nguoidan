/**
 * Nhắc việc bằng Web Push: điện thoại / máy tính vẫn nhận thông báo khi đã tắt app.
 *
 * Cần biến môi trường:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  (tạo một lần: npx web-push generate-vapid-keys)
 *   VAPID_SUBJECT                        (mailto:… hoặc https://…, mặc định là địa chỉ trang)
 *   CRON_SECRET                          (khoá bảo vệ /api/push/tick)
 * Một dịch vụ hẹn giờ bên ngoài (VD cron-job.org) gọi GET /api/push/tick khoảng 5 phút một lần,
 * kèm header "Authorization: Bearer <CRON_SECRET>". Mỗi lần gọi, máy chủ tìm việc vừa đến giờ / vừa hết giờ
 * theo múi giờ của từng thiết bị và gửi thông báo; mỗi việc chỉ nhắc một lần cho mỗi loại (bắt đầu / hết giờ).
 */
const crypto = require('node:crypto');
const P = require('./planning');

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

const START_WINDOW = 10; // phút: nhắc "đến giờ" trong 10 phút đầu (cron 5 phút/lần không bị lỡ)
const END_WINDOW = 15;   // phút: nhắc "đã hết giờ, xong chưa?" trong 15 phút sau giờ kết thúc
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

function inQuiet(settings, nowMin) {
  if (!settings || !settings.quiet_hours_start || !settings.quiet_hours_end) return false;
  const a = hm(settings.quiet_hours_start), b = hm(settings.quiet_hours_end);
  return a <= b ? nowMin >= a && nowMin < b : nowMin >= a || nowMin < b;
}

/** Gửi tới một thiết bị. Trả về { ok, gone, code }: gone = thiết bị đã huỷ đăng ký (đã xoá khỏi danh sách). */
async function sendTo(db, sub, payload) {
  try {
    await lib().sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 1800, urgency: 'high' });
    return { ok: true };
  } catch (err) {
    // Thiết bị đã huỷ đăng ký / hết hạn: xoá
    const gone = err.statusCode === 404 || err.statusCode === 410;
    if (gone) await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
    else console.warn('[LifeCare Push] Gửi lỗi:', err.statusCode || '', err.message, String(err.body || '').slice(0, 200));
    return { ok: false, gone, code: err.statusCode || 'network' };
  }
}

/** Gửi thông báo nhắc việc tới hạn. Trả về { sent, failed, devices } để xem được trong nhật ký của dịch vụ hẹn giờ. */
async function tick(db) {
  if (!isPushConfigured()) return { sent: 0, failed: 0, reason: 'VAPID keys missing or invalid' };
  const subs = await db.prepare('SELECT * FROM push_subscriptions').all();
  const byUser = new Map();
  subs.forEach(s => { if (!byUser.has(s.user_id)) byUser.set(s.user_id, []); byUser.get(s.user_id).push(s); });
  let sent = 0, failed = 0;
  const nowIso = new Date().toISOString();
  for (const [userId, list] of byUser) {
    const settings = await db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
    if (settings && Number(settings.remind_tasks) === 0) continue;
    const now = P.localNow(list[0].tz || undefined);
    const nowMin = hm(now.time);
    if (inQuiet(settings, nowMin)) continue;
    const tasks = await db.prepare("SELECT id, title, start_time, end_time, duration_minutes, status FROM tasks WHERE user_id = ? AND date = ? AND start_time IS NOT NULL AND start_time != ''")
      .all(userId, now.date);
    for (const t of tasks) {
      if (t.status === 'completed') continue;
      const start = hm(t.start_time);
      const end = t.end_time ? hm(t.end_time) : start + (t.duration_minutes || 30);
      let kind = null;
      if (nowMin >= start && nowMin < start + START_WINDOW) kind = 'start';
      else if ((!settings || Number(settings.remind_overdue) !== 0) && nowMin >= end && nowMin < end + END_WINDOW) kind = 'end';
      if (!kind) continue;
      const logId = `${t.id}|${now.date}|${kind}`;
      if (await db.prepare('SELECT 1 AS x FROM push_sent WHERE id = ?').get(logId)) continue;
      await db.prepare('INSERT INTO push_sent (id, user_id, sent_at) VALUES (?, ?, ?)').run(logId, userId, nowIso);
      let delivered = false, retry = false;
      for (const sub of list) {
        const en = sub.language === 'en';
        const time = `${t.start_time}${t.end_time ? '–' + t.end_time : ''}`;
        const payload = kind === 'start'
          ? { title: en ? "⏰ It's time" : '⏰ Đến giờ thực hiện', body: `${t.title} (${time})`, tag: `task-${t.id}`, url: '/' }
          : { title: en ? '⏰ Time is up — done yet?' : '⏰ Đã qua giờ, bạn làm xong chưa?', body: `${t.title} (${time})`, tag: `task-${t.id}`, url: '/' };
        const r = await sendTo(db, sub, payload);
        if (r.ok) { sent++; delivered = true; }
        else { failed++; if (!r.gone) retry = true; }
      }
      // Chưa tới được thiết bị nào: bỏ đánh dấu "đã nhắc" để lần hẹn giờ sau thử lại (vẫn trong khung giờ nhắc)
      if (!delivered && retry) await db.prepare('DELETE FROM push_sent WHERE id = ?').run(logId);
    }
  }
  // Dọn nhật ký đã gửi cũ hơn 3 ngày
  await db.prepare('DELETE FROM push_sent WHERE sent_at < ?').run(new Date(Date.now() - 3 * 86400000).toISOString());
  return { sent, failed, devices: subs.length };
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

module.exports = { isPushConfigured, publicKey, cronSecret, subscribe, unsubscribe, isSubscribed, countSubscriptions, tick, sendTest };
