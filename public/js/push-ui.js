/**
 * Cài đặt → "Nhắc cả khi đã tắt app" (Web Push).
 * Đăng ký thiết bị này với máy chủ; máy chủ gửi thông báo khi việc đến giờ / hết giờ, kể cả khi app đã đóng.
 * iPhone / iPad: chỉ dùng được khi đã "Thêm vào Màn hình chính" (iOS 16.4 trở lên).
 */
const PushUI = (() => {
  let active = false; // máy chủ đang nhắc được thiết bị này
  const $ = id => document.getElementById(id);
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

  function b64ToUint8(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }

  /** Đăng ký cũ tạo bằng khoá khác khoá hiện tại của máy chủ thì không gửi được nữa. */
  function sameKey(sub, b64) {
    const key = sub.options && sub.options.applicationServerKey;
    if (!key) return true; // trình duyệt không cho xem khoá: coi như khớp
    const a = new Uint8Array(key), b = b64ToUint8(b64);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  async function currentSub() {
    if (!supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  function render(state, text) {
    active = state === 'on';
    const st = $('pushStatusText'), on = $('btnPushEnable'), off = $('btnPushDisable'), test = $('btnPushTest');
    if (!st) return;
    st.textContent = text;
    on.hidden = state !== 'off';
    off.hidden = state !== 'on';
    test.hidden = state !== 'on';
  }

  /** Dịch vụ hẹn giờ có đang gọi máy chủ đều không (không gọi thì không có lời nhắc nào khi đã tắt app). */
  function renderTick(tick) {
    const el = $('pushTickText');
    if (!el) return;
    el.hidden = tick === undefined;
    if (tick === undefined) return;
    const repeat = 5; // lần nhắc lại sớm nhất của một việc chưa xong (NUDGE_GAPS ở server/reminders.js)
    const ago = !tick ? '' : tick.ageMinutes < 1 ? L('vừa xong', 'just now') : L(`${tick.ageMinutes} phút trước`, `${tick.ageMinutes} min ago`);
    // Bộ hẹn giờ 5 phút/lần có thể trễ một chút: chỉ báo khi lỡ hẳn vài lần
    const stopped = tick && tick.ageMinutes > Math.max(12, Math.min(tick.gapMinutes || 0, 60) * 2);
    const slow = tick && !stopped && tick.gapMinutes > repeat + 2;
    el.classList.toggle('warn', !tick || !!stopped || !!slow);
    if (!tick) {
      el.textContent = L('⚠️ Chưa ghi nhận lần kiểm tra nhắc việc nào. Nếu vừa bật hoặc vừa cập nhật app, đợi khoảng 10 phút rồi mở lại trang này. Nếu vẫn vậy, dịch vụ hẹn giờ chưa chạy nên sẽ không có lời nhắc khi đã tắt app.',
        '⚠️ No reminder check recorded yet. If you just turned this on or updated the app, wait about 10 minutes and reopen this page. If it stays like this, the scheduler is not running, so there are no reminders when the app is closed.');
    } else if (stopped) {
      el.textContent = L(`⚠️ Máy chủ kiểm tra nhắc việc lần cuối: ${ago}. Dịch vụ hẹn giờ có vẻ đã ngừng nên sẽ không có lời nhắc khi đã tắt app.`,
        `⚠️ Last reminder check by the server: ${ago}. The scheduler seems to have stopped, so there are no reminders when the app is closed.`);
    } else if (slow) {
      el.textContent = L(`⚠️ Máy chủ kiểm tra nhắc việc lần cuối: ${ago}. Hai lần gần nhất cách nhau ${tick.gapMinutes} phút nên khi tắt app, lời nhắc có thể trễ hơn lịch (sớm nhất ${repeat} phút một lần).`,
        `⚠️ Last reminder check by the server: ${ago}. The last two checks were ${tick.gapMinutes} minutes apart, so reminders may arrive later than scheduled when the app is closed (at most every ${repeat} minutes).`);
    } else {
      el.textContent = L(`✅ Máy chủ kiểm tra nhắc việc lần cuối: ${ago}.`, `✅ Last reminder check by the server: ${ago}.`);
    }
  }

  async function refresh() {
    if (!$('pushStatusText')) return;
    renderTick(undefined); // chỉ hiện khi thiết bị này đang bật
    if (!supported()) {
      return render('na', ios() && !standalone()
        ? L('iPhone: bấm Chia sẻ → "Thêm vào Màn hình chính", mở LifeCare từ đó rồi bật lại ở đây.', 'iPhone: tap Share → “Add to Home Screen”, open LifeCare from there, then turn this on.')
        : L('Trình duyệt này không hỗ trợ nhắc khi đã tắt app.', 'This browser does not support reminders when the app is closed.'));
    }
    if (AppState.user && AppState.user.is_guest) return render('na', L('Tạo tài khoản để bật nhắc việc khi đã tắt app.', 'Create an account to get reminders when the app is closed.'));
    let status;
    try { status = await apiRequest('/api/push/status'); } catch (e) { return render('na', L('Không kiểm tra được.', 'Could not check.')); }
    if (!status.configured) return render('na', L('Máy chủ chưa bật tính năng này (VAPID key thiếu hoặc sai).', 'Not enabled on the server yet (VAPID key missing or invalid).'));
    const sub = await currentSub();
    // "Đang bật" chỉ khi máy chủ cũng đang giữ đăng ký của thiết bị này cho đúng tài khoản này
    let registered = false;
    if (sub && Notification.permission === 'granted' && sameKey(sub, status.publicKey)) {
      try {
        registered = (await apiRequest('/api/push/check', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) })).registered;
      } catch (e) { return render('na', L('Không kiểm tra được.', 'Could not check.')); }
    }
    if (registered) renderTick(status.lastTick || null);
    if (registered) return render('on', L('Đang bật trên thiết bị này. Bạn sẽ được nhắc cả khi đã đóng app.', 'On for this device. You will be reminded even when the app is closed.'));
    if (Notification.permission === 'denied') return render('na', L('Thông báo đang bị chặn. Mở cài đặt trang web của trình duyệt để cho phép.', 'Notifications are blocked. Allow them in your browser’s site settings.'));
    render('off', sub
      ? L('Đăng ký cũ không còn dùng được cho tài khoản này. Bấm Bật để đăng ký lại.', 'The old registration no longer works for this account. Turn it on again.')
      : L('Đang tắt trên thiết bị này.', 'Off on this device.'));
  }

  async function enable() {
    try {
      const status = await apiRequest('/api/push/status');
      if (!status.configured || !status.publicKey) throw new Error(L('Máy chủ chưa bật tính năng này.', 'Not enabled on the server.'));
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error(L('Bạn chưa cho phép thông báo.', 'Notifications were not allowed.'));
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub, status.publicKey)) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(status.publicKey) });
      await apiRequest('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ subscription: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, language: AppState.language })
      });
      showToast(L('Đã bật nhắc việc khi tắt app.', 'Reminders when closed are on.'));
    } catch (e) {
      showToast(e.message || String(e), 'error');
    }
    refresh();
  }

  async function disable() {
    try {
      const sub = await currentSub();
      await apiRequest('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub ? sub.endpoint : null }) });
      if (sub) await sub.unsubscribe();
      showToast(L('Đã tắt nhắc việc khi tắt app trên thiết bị này.', 'Turned off for this device.'));
    } catch (e) {
      showToast(e.message || String(e), 'error');
    }
    refresh();
  }

  async function test() {
    try {
      const r = await apiRequest('/api/push/test', { method: 'POST', body: JSON.stringify({ language: AppState.language }) });
      showToast(r.sent ? L('Đã gửi thử, thông báo sẽ hiện sau vài giây.', 'Test sent; it should appear in a few seconds.') : L(`Chưa gửi được${r.code ? ` (mã lỗi ${r.code})` : ''}. Hãy tắt rồi bật lại.`, `Could not send${r.code ? ` (error ${r.code})` : ''}. Turn it off and on again.`), r.sent ? undefined : 'error');
    } catch (e) {
      showToast(e.message || String(e), 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('btnPushEnable')?.addEventListener('click', enable);
    $('btnPushDisable')?.addEventListener('click', disable);
    $('btnPushTest')?.addEventListener('click', test);
  });

  return { refresh, isOn: () => active };
})();
