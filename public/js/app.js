/**
 * LifeCare – Your Life, Your Balance
 * Comprehensive Client Controller with Multi-language, Overlaps, Recurring Tasks,
 * Dynamic Data, Meal/Exercise Tracking, Emotional Journal & Mood Calendar
 */

// Global State
const AppState = {
  token: localStorage.getItem('lifecare_token') || '',
  user: null,
  activeView: 'dashboard',
  tasks: [],
  overlaps: [],
  notifications: [],
  calendarView: 'month', // 'month', 'week', 'day'
  charts: {},
  theme: localStorage.getItem('lifecare_theme') || 'light',
  language: localStorage.getItem('lifecare_lang') || 'vi',
  aiMode: 'schedule', // 'schedule', 'wellness', 'insight'
  deferredPwaPrompt: null,
  calendarAnchor: null, // ngày đang xem trong Kế hoạch (YYYY-MM-DD)
  routineAnchor: null,  // thứ Hai của tuần đang xem trong Thời gian biểu
  goals: [],
  settings: null
};

// Múi giờ của trình duyệt, gửi kèm mọi request để server tính "hôm nay" đúng.
const USER_TZ = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'Asia/Ho_Chi_Minh';
const L = (vi, en) => (AppState.language === 'vi' ? vi : en);
const PRIORITY_LABEL_VI = { high: 'cao', medium: 'vừa', low: 'thấp' };
const RECURRING_VI = { daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng' };
if (typeof window.tr !== 'function') window.tr = s => s;

// Ngày theo giờ địa phương (toISOString() là giờ UTC, ở Việt Nam trước 7h sáng sẽ lệch sang hôm qua).
function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const todayLocal = () => localDateStr();

// I18N Helper
function t(key) {
  const dict = (window.I18N && window.I18N[AppState.language]) ? window.I18N[AppState.language] : (window.I18N ? window.I18N['vi'] : {});
  return dict[key] || key;
}

function applyLanguage(lang) {
  AppState.language = lang;
  localStorage.setItem('lifecare_lang', lang);
  document.documentElement.lang = lang;
  document.title = lang === 'vi' ? 'LifeCare – Sống cân bằng mỗi ngày' : 'LifeCare – Your Life, Your Balance';

  // Update header indicator
  const flagEl = document.getElementById('currentLangFlag');
  const textEl = document.getElementById('currentLangText');
  if (flagEl && textEl) {
    flagEl.innerText = lang === 'vi' ? '🇻🇳' : '🇺🇸';
    textEl.innerText = lang === 'vi' ? 'VI' : 'EN';
  }

  // Update all [data-i18n] elements
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    el.innerText = t(key);
  });
  // Tiêu đề trang theo mục đang mở (phần tử này có data-i18n mặc định là "Bảng điều khiển")
  const pageTitle = document.getElementById('pageTitle');
  if (pageTitle && AppState.activeView) {
    pageTitle.innerText = viewTitle(AppState.activeView);
    renderSubtabs(AppState.activeView);
  }
  updateThemeIcons();
  if (AppState.user && AppState.user.is_guest) updateUserUI(); // nhãn khách và số ngày còn lại

  // Chữ chưa gắn data-i18n (giao diện mới, thông báo, dữ liệu mẫu) đi qua từ điển tự động
  if (window.I18nAuto) window.I18nAuto.refresh();

  // Re-render dynamic active views
  if (AppState.activeView === 'dashboard') loadDashboard();
  else if (AppState.activeView === 'planner') loadPlanner();
  else if (AppState.activeView === 'routine') loadRoutine({ silent: true });
  else if (AppState.activeView === 'goals') loadGoals();
  else if (AppState.activeView === 'physical') loadPhysicalHealth();
  else if (AppState.activeView === 'mental') loadMentalHealth();
  else if (AppState.activeView === 'timeline') loadTimeline('30days');
  else if (AppState.activeView === 'statistics') loadStatistics();
  else if (AppState.activeView === 'settings') loadSettings();
}

/** Vừa đăng nhập bằng mật khẩu tạm (gửi qua email): mở Cài đặt, điền sẵn mật khẩu hiện tại để đổi ngay. */
function promptChangeTempPassword(tempPassword) {
  setTimeout(() => {
    navigateToView('settings');
    const cur = document.getElementById('curPassword');
    if (cur) cur.value = tempPassword;
    const form = document.getElementById('changePasswordForm');
    form?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('newPassword')?.focus(), 400);
    showToast(L('Bạn vừa đăng nhập bằng mật khẩu tạm thời. Hãy đặt mật khẩu mới ngay.', 'You signed in with a temporary password. Please set a new password now.'));
  }, 600);
}

// API Helper
async function apiRequest(endpoint, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Timezone': USER_TZ,
    'X-Language': AppState.language === 'en' ? 'en' : 'vi',
    ...(AppState.dataVersion ? { 'X-Data-Version': AppState.dataVersion } : {}),
    ...(AppState.token ? { 'Authorization': `Bearer ${AppState.token}` } : {}),
    ...(options.headers || {})
  };

  try {
    const res = await fetch(endpoint, {
      ...options,
      headers
    });
    // Ghi nhớ phiên bản dữ liệu mới nhất đã thấy, để instance server khác không trả về bản cũ.
    const seenVersion = res.headers.get('X-Data-Version');
    if (seenVersion && (Number(seenVersion.split('-')[0]) || 0) >= (Number(String(AppState.dataVersion || '').split('-')[0]) || 0)) {
      AppState.dataVersion = seenVersion;
    }
    // options.onEvent: máy chủ có thể trả lời dạng stream (SSE): báo từng sự kiện, kết quả cuối là sự kiện "done"
    let data;
    const isStream = options.onEvent && (res.headers.get('Content-Type') || '').includes('text/event-stream');
    if (isStream) {
      data = await readEventStream(res, options.onEvent);
      if (data.dataVersion) AppState.dataVersion = data.dataVersion;
      data.type = data.replyType; // "type" của sự kiện là "done"; trả lại loại câu trả lời như bản JSON thường
      if (data.status >= 400) {
        const err = new Error(data.message || 'Request failed');
        err.status = data.status;
        err.data = data;
        throw err;
      }
      return data;
    }
    data = await res.json();
    if (!res.ok) {
      // 401 có thể do instance server chưa kịp cập nhật phiên mới: thử lại một lần trước khi đăng xuất.
      if (res.status === 401 && AppState.token && !options._retried && !endpoint.startsWith('/api/auth/')) {
        await new Promise(r => setTimeout(r, 1200));
        return apiRequest(endpoint, { ...options, _retried: true });
      }
      // Đăng nhập sai mật khẩu cũng là 401: không được làm mất phiên đang dùng (VD khách thử đăng nhập).
      if (res.status === 401 && AppState.token && endpoint !== '/api/auth/login') {
        // Vừa mở app thì chưa có AppState.user: dựa vào dấu đã ghi lúc bắt đầu phiên khách.
        const wasGuest = AppState.user ? AppState.user.is_guest : localStorage.getItem('lifecare_guest') === '1';
        AppState.token = '';
        AppState.user = null;
        localStorage.removeItem('lifecare_token');
        updateUserUI();
        showAuthModal(true);
        if (wasGuest) showToast(L('Phiên khách đã kết thúc (tối đa 7 ngày) và dữ liệu khách đã bị xoá. Hãy đăng ký để dữ liệu được lưu lâu dài.', 'Your guest session has ended (7 days at most) and its data was deleted. Register to keep your data.'), 'error');
      }
      const err = new Error(data.message || 'Request failed');
      err.status = res.status;
      err.data = data; // VD goalCheck khi mục tiêu không thực tế (422)
      throw err;
    }
    return data;
  } catch (err) {
    console.error('API Error:', err);
    throw err;
  }
}

// UI Toast Notification
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<span>${type === 'error' ? '⚠️' : '✓'}</span><span>${tr(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// App Initialization
// Nút con mắt cạnh mọi ô mật khẩu: bấm để hiện/ẩn mật khẩu đang gõ.
const EYE_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 8 10 8a17.6 17.6 0 0 1-2.16 3.19"/><path d="M6.6 6.6C3.9 8.4 2 12 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';

function initPasswordToggles() {
  document.querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.dataset.pwToggle) return;
    input.dataset.pwToggle = '1';

    const wrap = document.createElement('div');
    wrap.className = 'password-field';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'password-toggle';
    wrap.appendChild(btn);

    const render = () => {
      const shown = input.type === 'text';
      btn.innerHTML = shown ? EYE_OFF_ICON : EYE_ICON;
      const label = shown ? L('Ẩn mật khẩu', 'Hide password') : L('Hiện mật khẩu', 'Show password');
      btn.setAttribute('aria-label', label);
      btn.title = label;
      btn.setAttribute('aria-pressed', String(shown));
    };
    btn.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      render();
      input.focus();
    });
    // Gửi hoặc xoá form thì ẩn mật khẩu lại.
    const hide = () => { input.type = 'password'; render(); };
    input.form?.addEventListener('submit', hide);
    input.form?.addEventListener('reset', hide);
    render();
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  initPasswordToggles();
  initTheme();
  initPWA();
  bindLanguage();
  bindNavigation();
  bindAuthEvents();
  bindPlannerEvents();
  bindHealthEvents();
  bindMoodEvents();
  bindDashTaskTabs();
  bindAiChat();
  bindSettings();
  bindProactiveBanner();
  bindPlanningUI();     // planning-ui.js: thời gian biểu, mục tiêu, gián đoạn, lịch tuần/ngày
  startReminderEngine(); // planning-ui.js: nhắc khi đến giờ mà chưa xác nhận hoàn thành

  // Apply initial language
  applyLanguage(AppState.language);

  // Phiên đăng nhập: có token thì kiểm tra lại, không thì cho người dùng chọn
  // đăng nhập / đăng ký (có lưu dữ liệu) hoặc tài khoản khách (không lưu).
  if (AppState.token) {
    try {
      const data = await apiRequest('/api/auth/me');
      onSignedIn(data.user, AppState.token);
    } catch (e) {
      showAuthModal(true);
    }
  } else {
    showAuthModal(true);
  }
});

// PWA Service Worker & Install Prompt
function initPWA() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js')
        .then(reg => console.log('LifeCare SW registered:', reg.scope))
        .catch(err => console.log('LifeCare SW failed:', err));
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    AppState.deferredPwaPrompt = e;
    const btn = document.getElementById('pwaInstallBtn');
    if (btn) {
      btn.style.display = 'flex';
      btn.addEventListener('click', async () => {
        btn.style.display = 'none';
        AppState.deferredPwaPrompt.prompt();
        const choice = await AppState.deferredPwaPrompt.userChoice;
        AppState.deferredPwaPrompt = null;
      });
    }
  });
}

// Language switch binding
function bindLanguage() {
  const switchBtn = document.getElementById('langSwitchBtn');
  if (switchBtn) {
    switchBtn.addEventListener('click', () => {
      const nextLang = AppState.language === 'vi' ? 'en' : 'vi';
      applyLanguage(nextLang);
      showToast(nextLang === 'vi' ? 'Đã đổi sang Tiếng Việt' : 'Switched to English');
    });
  }

  const setLangSelect = document.getElementById('setLanguage');
  if (setLangSelect) {
    setLangSelect.value = AppState.language;
    setLangSelect.addEventListener('change', () => {
      applyLanguage(setLangSelect.value);
    });
  }
}

// Theme handling
function initTheme() {
  document.documentElement.setAttribute('data-theme', AppState.theme);
  updateThemeIcons();

  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    AppState.theme = AppState.theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('lifecare_theme', AppState.theme);
    document.documentElement.setAttribute('data-theme', AppState.theme);
    updateThemeIcons();
    if (AppState.activeView === 'statistics') {
      loadStatistics();
    }
  });
}

function updateThemeIcons() {
  const sun = document.getElementById('themeIconSun');
  const moon = document.getElementById('themeIconMoon');
  const label = document.getElementById('themeToggleLabel');
  if (label) label.textContent = AppState.theme === 'dark' ? L('Tối', 'Dark') : L('Sáng', 'Light');
  if (!sun || !moon) return;
  if (AppState.theme === 'dark') {
    sun.style.display = 'none';
    moon.style.display = 'block';
  } else {
    sun.style.display = 'block';
    moon.style.display = 'none';
  }
}

// Sidebar & Page Navigation
// 5 mục chính (thanh bên trên máy tính, thanh dưới cùng trên điện thoại); mục có nhiều trang thì hiện tab con.
const NAV_GROUPS = {
  today: ['dashboard'],
  calendar: ['planner', 'routine'],
  goals: ['goals'],
  health: ['physical', 'mental'],
  review: ['statistics', 'timeline'],
  settings: ['settings']
};
const GROUP_TITLE_KEY = { today: 'navDashboard', calendar: 'navCalendar', goals: 'navGoals', health: 'navHealth', review: 'navStatistics', settings: 'navSettings' };
const SUBTAB_KEY = { planner: 'subTasks', routine: 'subRoutine', physical: 'navPhysical', mental: 'navMental', statistics: 'subWeekly', timeline: 'navTimeline' };
const groupOf = view => Object.keys(NAV_GROUPS).find(g => NAV_GROUPS[g].includes(view)) || 'today';
const lastSubView = (() => { try { return JSON.parse(localStorage.getItem('lifecare_subviews') || '{}') || {}; } catch (e) { return {}; } })();

function navigateToGroup(group) {
  const views = NAV_GROUPS[group] || NAV_GROUPS.today;
  navigateToView(views.includes(lastSubView[group]) ? lastSubView[group] : views[0]);
}

function viewTitle(view) {
  return t(GROUP_TITLE_KEY[groupOf(view)]);
}

function renderSubtabs(view) {
  const bar = document.getElementById('viewSubtabs');
  if (!bar) return;
  const views = NAV_GROUPS[groupOf(view)];
  bar.hidden = views.length < 2;
  if (bar.hidden) { bar.innerHTML = ''; return; }
  bar.innerHTML = views.map(v => `<button type="button" role="tab" class="subtab${v === view ? ' active' : ''}" aria-selected="${v === view}" data-subview="${v}">${t(SUBTAB_KEY[v])}</button>`).join('');
  bar.querySelectorAll('[data-subview]').forEach(b => b.addEventListener('click', () => navigateToView(b.dataset.subview)));
}

function bindNavigation() {
  // Mọi nút có data-nav (thanh bên, thanh dưới, menu tài khoản) chuyển tới mục tương ứng
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeUserMenu();
      navigateToGroup(btn.getAttribute('data-nav'));
    });
  });

  document.getElementById('brandLogo').addEventListener('click', (e) => {
    e.preventDefault();
    navigateToView('dashboard');
  });

  document.getElementById('btnGoToPlanner').addEventListener('click', () => navigateToView('planner'));
  document.getElementById('btnDashHealthDetail')?.addEventListener('click', () => navigateToGroup('health'));
  document.getElementById('btnDashWeeklyReport').addEventListener('click', () => navigateToView('statistics'));
  bindUserMenu();
}

// Menu tài khoản (bấm ảnh đại diện): ngôn ngữ, sáng/tối, cài app, cài đặt, đăng xuất
function closeUserMenu() {
  const menu = document.getElementById('userMenu');
  const btn = document.getElementById('userMenuBtn');
  if (menu && !menu.hidden) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
}
function bindUserMenu() {
  const btn = document.getElementById('userMenuBtn');
  const menu = document.getElementById('userMenu');
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('.user-menu-item:not([hidden])')?.focus();
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeUserMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeUserMenu(); btn.focus(); } });
  document.getElementById('menuLogoutBtn')?.addEventListener('click', () => { closeUserMenu(); document.getElementById('sidebarLogoutBtn').click(); });
  document.getElementById('pwaInstallBtn')?.addEventListener('click', closeUserMenu);
}

function navigateToView(viewName) {
  if (!document.getElementById(`view-${viewName}`)) viewName = 'dashboard';
  AppState.activeView = viewName;
  document.body.dataset.view = viewName;
  const group = groupOf(viewName);
  lastSubView[group] = viewName;
  try { localStorage.setItem('lifecare_subviews', JSON.stringify(lastSubView)); } catch (e) { /* bỏ qua */ }
  document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
  document.querySelectorAll('.sidebar-nav .nav-link, .bottom-nav .bn-item').forEach(link => {
    const on = link.getAttribute('data-nav') === group;
    link.classList.toggle('active', on);
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });

  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.add('active');
  renderSubtabs(viewName);
  document.getElementById('pageTitle').innerText = viewTitle(viewName);
  // Mở trang mới luôn ở đầu trang (cuộn lại sau khi trang vẽ xong, vì nội dung đổi chiều cao)
  const toTop = () => window.scrollTo(0, 0);
  toTop();
  requestAnimationFrame(toTop);

  let loading = null;
  if (viewName === 'dashboard') loading = loadDashboard();
  else if (viewName === 'planner') loading = loadPlanner();
  else if (viewName === 'routine') loading = loadRoutine();
  else if (viewName === 'goals') loading = loadGoals();
  else if (viewName === 'physical') loading = loadPhysicalHealth();
  else if (viewName === 'mental') loading = loadMentalHealth();
  else if (viewName === 'timeline') loading = loadTimeline('30days');
  else if (viewName === 'statistics') loading = loadStatistics();
  else if (viewName === 'settings') loading = loadSettings();
  // Tải xong: về đầu trang lần nữa, trừ khi người dùng đã tự cuộn trong lúc chờ
  let userScrolled = false;
  const markUser = () => { userScrolled = true; };
  window.addEventListener('touchmove', markUser, { once: true, passive: true });
  window.addEventListener('wheel', markUser, { once: true, passive: true });
  if (loading && typeof loading.then === 'function') {
    loading.then(() => { if (AppState.activeView === viewName && !userScrolled) toTop(); }).catch(() => {});
  }
}

function updateUserUI() {
  renderGuestInfo();
  if (!AppState.user) return;
  document.getElementById('sidebarUserName').innerText = AppState.user.full_name;
  document.getElementById('sidebarUserEmail').innerText = AppState.user.is_guest
    ? `${guestCode()} · ${guestLeftText()}` // dòng trên đã ghi "Khách"
    : AppState.user.email;
  const menuName = document.getElementById('menuUserName');
  if (menuName) menuName.innerText = AppState.user.full_name;
  const menuEmail = document.getElementById('menuUserEmail');
  if (menuEmail) menuEmail.innerText = document.getElementById('sidebarUserEmail').innerText;
  // Chưa có ảnh đại diện: dùng ảnh mặc định như trước
  const src = AppState.user.avatar || DEFAULT_AVATAR;
  ['sidebarAvatar', 'headerAvatar'].forEach(id => { const img = document.getElementById(id); if (img) img.src = src; });
}

/** Mã ngắn để phân biệt khách giữa các thiết bị (mỗi phiên khách có mã ngẫu nhiên riêng). */
const guestCode = () => '#' + String(AppState.user.id).replace('guest_', '').slice(0, 4).toUpperCase();

function guestDaysLeft() {
  const ms = Number(AppState.user.guest_expires_at) - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

function guestLeftText() {
  const n = guestDaysLeft();
  if (n <= 1) return L('còn chưa tới 1 ngày', 'less than 1 day left');
  return L(`còn ${n} ngày`, `${n} days left`);
}

const guestLabel = () => L(`Khách ${guestCode()} · ${guestLeftText()}`, `Guest ${guestCode()} · ${guestLeftText()}`);

/** Thông tin tài khoản khách: chỉ ở đáy sidebar (điện thoại: một mục trong menu tài khoản). Không chèn banner vào trang. */
function renderGuestInfo() {
  const box = document.getElementById('sidebarGuest');
  const menuItem = document.getElementById('menuGuestRegister');
  const isGuest = !!(AppState.user && AppState.user.is_guest);
  if (box) box.hidden = !isGuest;
  if (menuItem) menuItem.hidden = !isGuest;
  if (!isGuest || !box) return;
  const at = new Date(Number(AppState.user.guest_expires_at));
  const two = n => String(n).padStart(2, '0');
  const end = `${two(at.getHours())}:${two(at.getMinutes())} ${two(at.getDate())}/${two(at.getMonth() + 1)}`;
  document.getElementById('guestTipText').textContent = L(
    `Tài khoản khách: dữ liệu lưu tạm đến ${end}, chỉ trên thiết bị này.`,
    `Guest account: data kept until ${end}, on this device only.`);
  box.classList.toggle('urgent', guestDaysLeft() <= 2);
}

/**
 * Khách vừa làm việc cần giữ lâu (xuất dữ liệu, nhờ AI, áp dụng gợi ý): lúc này mới khuyên đăng ký,
 * mỗi loại một lần trong phiên, bằng một thông báo nhỏ tự tắt.
 */
const guestNudged = new Set();
function guestNudge(reason) {
  if (!(AppState.user && AppState.user.is_guest) || guestNudged.has(reason)) return;
  guestNudged.add(reason);
  const text = {
    export: L('Muốn giữ dữ liệu này lâu dài? Đăng ký để không mất khi hết hạn khách.', 'Want to keep this data? Register so it isn’t lost when the guest account expires.'),
    ai: L('Đăng ký để AI nhớ lịch sử trò chuyện và lịch của bạn lâu dài.', 'Register so the AI keeps your chats and schedule for good.'),
    save: L(`Đã lưu vào lịch. Tài khoản khách ${guestLeftText()}, đăng ký để giữ lại.`, `Saved. Guest account: ${guestLeftText()}. Register to keep it.`)
  }[reason];
  const container = document.getElementById('toastContainer');
  if (!container || !text) return;
  const toast = document.createElement('div');
  toast.className = 'toast toast-guest';
  toast.innerHTML = `<span aria-hidden="true">💡</span><span>${escapeHTML(text)}</span><button type="button" class="btn btn-primary small">${L('Đăng ký', 'Register')}</button>`;
  toast.querySelector('button').addEventListener('click', () => { toast.remove(); openAuthFrom('showRegisterLink'); });
  container.appendChild(toast);
  setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, 8000);
}

/** Mở hộp đăng nhập / đăng ký (linkId: showRegisterLink | showLoginLink). */
function openAuthFrom(linkId) {
  closeUserMenu();
  showAuthModal(true);
  document.getElementById(linkId).click();
}

const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=100&q=80';

// ==========================================
// 1. AUTHENTICATION CONTROLLER
// ==========================================
function bindAuthEvents() {
  const closeBtn = document.getElementById('authModalClose');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => showAuthModal(false));
  }
  const skipBtn = document.getElementById('skipAuthBtn');
  if (skipBtn) {
    skipBtn.addEventListener('click', async () => {
      skipBtn.disabled = true;
      try {
        const res = await apiRequest('/api/auth/guest', {
          method: 'POST',
          body: JSON.stringify({ sample_data: document.getElementById('guestSampleData').checked })
        });
        onSignedIn(res.user, res.token);
        showToast(L('Đang dùng tài khoản khách. Dữ liệu được lưu tạm 7 ngày, hãy đăng ký để lưu lâu dài.', 'Guest mode: your data is kept for 7 days. Register to keep it for good.'));
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        skipBtn.disabled = false;
      }
    });
  }
  document.getElementById('guestRegisterBtn')?.addEventListener('click', () => openAuthFrom('showRegisterLink'));
  document.getElementById('guestLoginBtn')?.addEventListener('click', () => openAuthFrom('showLoginLink'));
  document.getElementById('menuGuestRegister')?.addEventListener('click', () => openAuthFrom('showRegisterLink'));
  const modal = document.getElementById('authModal');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const forgotForm = document.getElementById('forgotForm');
  const title = document.getElementById('authModalTitle');

  document.getElementById('showRegisterLink').addEventListener('click', (e) => {
    e.preventDefault();
    // Đang là khách: cho chọn chuyển dữ liệu dùng thử sang tài khoản mới
    document.getElementById('guestMigrateRow').style.display = AppState.user && AppState.user.is_guest ? 'flex' : 'none';
    loginForm.style.display = 'none';
    registerForm.style.display = 'block';
    forgotForm.style.display = 'none';
    title.innerText = t('createAccountTitle');
  });

  document.getElementById('showLoginLink').addEventListener('click', (e) => {
    e.preventDefault();
    registerForm.style.display = 'none';
    loginForm.style.display = 'block';
    forgotForm.style.display = 'none';
    title.innerText = t('signInTitle');
  });

  document.getElementById('showForgotLink').addEventListener('click', (e) => {
    e.preventDefault();
    loginForm.style.display = 'none';
    registerForm.style.display = 'none';
    forgotForm.style.display = 'block';
    title.innerText = t('passwordRecoveryTitle');
  });

  document.getElementById('backToLoginLink').addEventListener('click', (e) => {
    e.preventDefault();
    registerForm.style.display = 'none';
    forgotForm.style.display = 'none';
    loginForm.style.display = 'block';
    title.innerText = t('signInTitle');
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Đăng nhập tài khoản có sẵn sẽ xoá dữ liệu khách: phải hỏi trước.
    if (AppState.user && AppState.user.is_guest && !confirm(L(
      'Đăng nhập sẽ xoá toàn bộ dữ liệu khách hiện tại. Muốn giữ dữ liệu này, hãy bấm Huỷ rồi đăng ký tài khoản mới. Vẫn đăng nhập?',
      'Signing in deletes all current guest data. To keep it, press Cancel and register a new account. Sign in anyway?'))) return;
    try {
      const email = document.getElementById('loginEmail').value;
      const password = document.getElementById('loginPassword').value;
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      await endGuestSessionIfAny();
      onSignedIn(res.user, res.token);
      showToast(`${t('greetingMorning')}, ${res.user.full_name}!`);
      if (res.mustChangePassword) promptChangeTempPassword(password);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const full_name = document.getElementById('regFullName').value;
      const email = document.getElementById('regEmail').value;
      const password = document.getElementById('regPassword').value;
      const dob = document.getElementById('regDob').value;
      const gender = document.getElementById('regGender').value;
      const personal_goals = document.getElementById('regGoals').value;

      const keep_guest_data = document.getElementById('regKeepGuestData').checked;
      const res = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ full_name, email, password, dob, gender, personal_goals, keep_guest_data })
      });

      // Dữ liệu khách đã được chuyển thì server đã xoá tài khoản khách; nếu không thì xoá ở đây.
      if (!res.migratedGuestData) await endGuestSessionIfAny();
      onSignedIn(res.user, res.token);
      showToast(res.migratedGuestData
        ? L('Đăng ký thành công! Dữ liệu dùng thử đã được chuyển sang và từ giờ sẽ được lưu.', 'Registered! Your trial data was moved over and will now be saved.')
        : L('Đăng ký thành công! Dữ liệu của bạn từ giờ sẽ được lưu.', 'Registration successful! Your data will be saved.'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  forgotForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = forgotForm.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      const email = document.getElementById('forgotEmail').value;
      const res = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      showToast(res.message);
      const loginEmail = document.getElementById('loginEmail');
      if (loginEmail) loginEmail.value = email;
      document.getElementById('backToLoginLink').click();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  document.getElementById('sidebarLogoutBtn').addEventListener('click', async () => {
    const isGuest = AppState.user && AppState.user.is_guest;
    const question = isGuest
      ? L('Bạn đang dùng tài khoản khách. Đăng xuất sẽ xoá toàn bộ dữ liệu khách. Tiếp tục?', 'Signing out deletes all guest data. Continue?')
      : L('Bạn có chắc chắn muốn đăng xuất?', 'Are you sure you want to sign out?');
    if (confirm(question)) {
      try {
        await apiRequest('/api/auth/logout', { method: 'POST' });
      } catch (e) {}
      AppState.token = '';
      AppState.user = null;
      localStorage.removeItem('lifecare_token');
      updateUserUI();
      showAuthModal(true);
      showToast(AppState.language === 'vi' ? 'Đã đăng xuất.' : 'Signed out.');
    }
  });
}

function onSignedIn(user, token) {
  AppState.dataVersion = AppState.dataVersion || null;
  AppState.token = token;
  localStorage.setItem('lifecare_token', token);
  if (user.is_guest) localStorage.setItem('lifecare_guest', '1');
  else localStorage.removeItem('lifecare_guest');
  AppState.user = user;
  updateUserUI();
  showAuthModal(false);
  AppState.introReady = runIntro(); // đặt trước loadDashboard: hộp check-in hằng ngày đợi phần này xong
  loadDashboard();
  afterLoginInit(); // planning-ui.js: nhắc việc, danh sách mục tiêu
}

/**
 * Các màn hình chào mừng, LẦN LƯỢT từng cái: hướng dẫn 3 bước → tour chỉ chỗ → (lần mở sau) check-in hằng ngày.
 * "Bỏ qua tất cả" ở hướng dẫn 3 bước thì bỏ luôn tour. Trả về true nếu đã hiện màn hình nào đó.
 */
async function runIntro() {
  try {
    const userId = AppState.user.id;
    const result = await Onboarding.maybeStart();
    if (!AppState.user || AppState.user.id !== userId) return true;
    if (result === 'skip-all') { Tour.markSeen(); return true; }
    const toured = await Tour.maybeAutoStart();
    return toured || result !== 'none';
  } catch (e) {
    console.warn('[LifeCare] Intro:', e);
    return false;
  }
}

/** Kết thúc phiên khách hiện tại (xoá dữ liệu khách trên server) trước khi đổi tài khoản. */
async function endGuestSessionIfAny() {
  if (AppState.user && AppState.user.is_guest && AppState.token) {
    try { await apiRequest('/api/auth/logout', { method: 'POST' }); } catch (e) {}
  }
}

function showAuthModal(show) {
  const modal = document.getElementById('authModal');
  // Chỉ cho đóng khi đã có phiên (đăng nhập hoặc khách); lần đầu phải chọn một cách sử dụng.
  const closeBtn = document.getElementById('authModalClose');
  if (closeBtn) closeBtn.style.display = AppState.user ? '' : 'none';
  // Đang là khách: không cho tạo thêm khách mới (sẽ mất đường vào dữ liệu khách hiện tại).
  const isGuest = !!(AppState.user && AppState.user.is_guest);
  document.getElementById('guestStart').hidden = isGuest;
  document.getElementById('guestLoginWarn').hidden = !isGuest;
  if (show) modal.classList.add('active');
  else modal.classList.remove('active');
}

// ==========================================
// 2. MAIN DASHBOARD CONTROLLER
// ==========================================
async function loadDashboard() {
  renderGuestInfo(); // cập nhật số ngày còn lại của khách
  const container = document.getElementById('dashTodayTasksList');
  container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--text-muted);">⌛ Đang tải dữ liệu...</div>`;

  try {
    const todayStr = todayLocal();
    const data = await apiRequest(`/api/dashboard?date=${todayStr}`);
    const dash = data.data;

    // Lời chào theo buổi
    const hour = new Date().getHours();
    const timeGreeting = hour < 12 ? t('greetingMorning') : hour < 17 ? t('greetingAfternoon') : t('greetingEvening');
    const nameParts = String(dash.user.full_name || '').trim().split(/\s+/).filter(Boolean);
    // Tên gọi: tiếng Việt lấy từ cuối ("Nguyễn Phúc Hoàng" → Hoàng), tiếng Anh lấy từ đầu
    const firstName = nameParts.length ? tr(L(nameParts[nameParts.length - 1], nameParts[0])) : '';
    document.getElementById('welcomeGreeting').innerText = firstName ? `${timeGreeting}, ${firstName}` : timeGreeting;
    const dateText = new Date().toLocaleDateString(AppState.language === 'vi' ? 'vi-VN' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    document.getElementById('currentDateDisplay').innerText = dateText.charAt(0).toUpperCase() + dateText.slice(1);

    // Việc hôm nay: x/y đã xong + thanh tiến độ
    const total = dash.taskStats.completed + dash.taskStats.remaining;
    document.getElementById('dashCompletedTasks').innerText = dash.taskStats.completed;
    document.getElementById('dashTotalTasks').innerText = total;
    document.getElementById('dashProgressBar').style.width = `${total ? Math.round((dash.taskStats.completed / total) * 100) : 0}%`;

    // Thân & tâm hôm nay
    renderBodyMind(dash);

    // Render today's schedule
    renderDashboardTasks(dash.todayTasks);

    // Proactive check-in banner status
    if (dash.healthStatus.todayCheckinCompleted) {
      document.getElementById('proactiveBanner').style.display = 'none';
    } else {
      document.getElementById('proactiveBanner').style.display = 'flex';
    }

    // Trợ lý AI gợi ý hôm nay (đầu trang) + gợi ý cho lịch
    loadAiInsight();
    loadScheduleRecommendations();
    loadGoalAlerts();
    maybePromptDailyCheckin(dash.healthStatus.todayCheckinCompleted);
  } catch (err) {
    container.innerHTML = `<div style="text-align: center; padding: 24px; color: #DC2626;">⚠️ Không thể tải dữ liệu: ${err.message}</div>`;
  }
}

/** Thẻ "Thân & tâm hôm nay": 4 chỉ số đã ghi HÔM NAY, điểm và trạng thái (cách tính ở wellbeing.js). */
function renderBodyMind(dash) {
  const h = dash.healthStatus.latestPhysical || {};
  const m = dash.emotionalStatus.todayMood || {};
  const row = (textId, barId, text, pct) => {
    document.getElementById(textId).innerText = text || t('pendingCheckin');
    document.getElementById(barId).style.width = `${text ? Math.max(0, Math.min(100, pct)) : 0}%`;
  };
  const hours = Number(h.sleep_duration) || 0;
  row('dashSleepDuration', 'bmSleepBar', hours && `${hours} ${L('giờ', 'h')}`, (hours / 8) * 100);
  row('bmEnergy', 'bmEnergyBar', h.energy_level && `${h.energy_level}/5`, h.energy_level * 20);
  row('bmStress', 'bmStressBar', m.stress_level && `${m.stress_level}/5`, m.stress_level * 20);
  const moodValue = document.getElementById('dashMoodValue');
  if (m.mood) moodValue.innerHTML = MoodUI.label(m.mood, 22); else moodValue.innerText = t('pendingCheckin');

  const r = Wellbeing.assess({ sleep: hours, energy: h.energy_level, stress: m.stress_level, mood: m.mood });
  const signalText = {
    stress: () => L(`căng thẳng ${m.stress_level}/5`, `stress ${m.stress_level}/5`),
    mood: () => L(`tâm trạng ${MoodUI.name(m.mood).toLowerCase()}`, `feeling ${MoodUI.name(m.mood).toLowerCase()}`),
    energy: () => L(`năng lượng ${h.energy_level}/5`, `energy ${h.energy_level}/5`),
    sleep: () => L(`ngủ ${hours} giờ`, `${hours} h of sleep`)
  };
  const status = {
    none: L('Điểm danh để xem chỉ số hôm nay.', 'Check in to see today’s score.'),
    good: t('wellbeingBalanced'),
    partial: L('Tín hiệu tốt, hãy ghi thêm chỉ số', 'Good signs so far, log a bit more'),
    watch: r.signals.length ? L('Tạm ổn, có điểm cần chú ý', 'Okay, with something to watch') : L('Tạm ổn', 'Doing okay'),
    rest: L('Hơi quá tải, bạn cần nghỉ ngơi', 'A bit overloaded, you need some rest'),
    overload: L('Đang quá tải, hãy giảm bớt việc', 'Overloaded, lighten your day')
  }[r.level];
  const card = document.getElementById('todayWellbeingCard');
  card.dataset.level = r.level;
  document.getElementById('wellbeingCircleScore').innerText = r.score === null ? '--' : r.score;
  document.getElementById('wellbeingRing').style.setProperty('--score', r.score || 0);
  document.getElementById('wellbeingStatusText').innerText = status;

  const reason = document.getElementById('wellbeingReason');
  const reasons = r.signals.map(k => signalText[k]());
  const reasonText = reasons.length ? `${L('Vì', 'Because of')}: ${reasons.join(', ')}.` : '';
  const partialText = r.score !== null && r.known < r.total ? L(`Tính từ ${r.known}/${r.total} chỉ số đã ghi.`, `Based on ${r.known}/${r.total} metrics logged.`) : '';
  reason.textContent = [reasonText, partialText].filter(Boolean).join(' ');
  reason.hidden = !reason.textContent;

  // Điểm tác động lên lịch thế nào: cùng ngưỡng với server/insights.js (thẻ "Trợ lý AI gợi ý hôm nay")
  const impact = document.getElementById('wellbeingImpact');
  const impactText = {
    good: L('→ Lịch: đủ sức cho phiên tập trung tới 2 giờ.', '→ Schedule: up for a focus session of up to 2 hours.'),
    partial: L('→ Lịch: đủ sức cho phiên tập trung tới 2 giờ.', '→ Schedule: up for a focus session of up to 2 hours.'),
    watch: L('→ Lịch: AI chỉ xếp phiên ngắn khoảng 1 giờ.', '→ Schedule: AI only plans short sessions of about 1 hour.'),
    rest: L('→ Lịch: AI không thêm việc, đề xuất dời việc ưu tiên thấp.', '→ Schedule: AI adds nothing new and suggests moving low-priority tasks.'),
    overload: L('→ Lịch: AI đề xuất dời cả việc ưu tiên vừa, chỉ giữ việc quan trọng.', '→ Schedule: AI suggests moving medium-priority tasks too, keeping only what matters.')
  }[r.level] || '';
  impact.textContent = impactText;
  impact.hidden = !impactText;

  const how = document.getElementById('wellbeingHow');
  how.hidden = r.score === null;
  if (r.score === null) return;
  const names = { sleep: t('bmSleep'), energy: t('bmEnergy'), stress: L('Căng thẳng (càng thấp điểm càng cao)', 'Stress (lower is better)'), mood: t('bmMood') };
  document.getElementById('wellbeingHowBody').innerHTML = `
    <ul>${Object.entries(r.parts).map(([k, v]) => `<li><span>${names[k]}</span><b>${v === null ? L('Chưa ghi', 'Not logged') : `${v}/100`}</b></li>`).join('')}
      <li class="total"><span>${L('Trung bình', 'Average')}</span><b>${r.average}</b></li>
      ${r.score < r.average ? `<li class="total"><span>${L(`Có ${r.signals.length} dấu hiệu cần chú ý: tối đa ${r.cap}`, `${r.signals.length} warning sign(s): capped at ${r.cap}`)}</span><b>${r.score}</b></li>` : ''}
    </ul>
    <p>${L('Điểm đo sức của bạn, không đo năng suất, nên làm nhiều việc không làm tăng điểm. Ngược lại, điểm quyết định cách AI xếp lịch:',
      'The score measures your capacity, not productivity, so finishing tasks doesn’t raise it. Instead, it decides how AI plans your day:')}</p>
    <ul class="bm-rules">
      <li><span>${L('Từ 75', '75+')}</span><b>${L('phiên tập trung tới 2 giờ', 'focus sessions up to 2 h')}</b></li>
      <li><span>60–74</span><b>${L('phiên ngắn khoảng 1 giờ', 'short sessions, about 1 h')}</b></li>
      <li><span>45–59</span><b>${L('không thêm việc, dời việc ưu tiên thấp', 'no new tasks, move low priority')}</b></li>
      <li><span>${L('Dưới 45', 'Below 45')}</span><b>${L('dời cả việc ưu tiên vừa', 'move medium priority too')}</b></li>
    </ul>
    <p>${L('Chỉ để tham khảo, không phải chẩn đoán y khoa.', 'Only a guide, not a medical diagnosis.')}</p>`;
}

// ---------- bộ lọc "Việc hôm nay"
let dashTasks = [];
let dashTaskFilter = 'all';
const DASH_FILTERS = { all: () => true, todo: x => x.status !== 'completed', done: x => x.status === 'completed' };

function bindDashTaskTabs() {
  document.querySelectorAll('#dashTaskTabs [data-task-filter]').forEach(b => b.addEventListener('click', () => {
    dashTaskFilter = b.dataset.taskFilter;
    renderDashboardTasks(dashTasks);
  }));
}

function renderDashboardTasks(allTasks) {
  const container = document.getElementById('dashTodayTasksList');
  dashTasks = allTasks || [];
  const tabs = document.getElementById('dashTaskTabs');
  tabs.hidden = !dashTasks.length;
  tabs.querySelectorAll('[data-task-filter]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.taskFilter === dashTaskFilter));
    b.querySelector('b').textContent = dashTasks.filter(DASH_FILTERS[b.dataset.taskFilter]).length;
  });
  const tasks = dashTasks.filter(DASH_FILTERS[dashTaskFilter]);
  if (dashTasks.length && !tasks.length) {
    container.innerHTML = `<p class="task-tabs-empty">${dashTaskFilter === 'todo'
      ? L('🎉 Bạn đã xong hết việc hôm nay!', '🎉 All done for today!')
      : L('Chưa có việc nào xong. Bắt đầu từ việc nhỏ nhất nhé.', 'Nothing done yet. Start with the smallest task.')}</p>`;
    return;
  }
  if (!tasks.length) {
    container.innerHTML = `
      <div style="text-align: center; padding: 32px 16px; color: var(--text-muted);">
        <p style="font-size: 1.1rem; margin-bottom: 8px;">🕊️ ${t('noTasksToday')}</p>
      </div>
    `;
    return;
  }

  const todayStr = todayLocal();

  container.innerHTML = tasks.map(task => {
    const isOverdue = task.status !== 'completed' && task.date < todayStr;
    return `
      <div class="task-item ${task.status === 'completed' ? 'completed' : ''}" data-task-id="${task.id}">
        <input type="checkbox" class="task-checkbox" ${task.status === 'completed' ? 'checked' : ''} onchange="toggleTaskStatus('${task.id}', this.checked)" />
        <div class="task-details">
          <div class="task-title">
            ${escapeHTML(task.title)}
            ${isOverdue ? `<span class="badge badge-overdue">${t('overdue')}</span>` : ''}
            ${task.recurring && task.recurring !== 'none' ? `<span class="badge badge-recurring">🔄 ${tr(RECURRING_VI[task.recurring] || task.recurring)}</span>` : ''}
          </div>
          <div class="task-meta">
            <span class="badge badge-${task.category.toLowerCase()}">${tr(task.category)}</span>
            <span class="priority-${task.priority}">${t('priorityLabel')}: ${L(PRIORITY_LABEL_VI[task.priority] || task.priority, task.priority)}</span>
            ${task.start_time ? `<span>🕒 ${task.start_time} ${task.end_time ? '– ' + task.end_time : ''}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ---------- Trợ lý AI gợi ý hôm nay (server/insights.js)
// insightDone: vừa áp dụng gợi ý, giữ kết quả + nút hoàn tác đến khi người dùng bấm "Xem gợi ý mới" hoặc hoàn tác
let insightDone = null;
let insightSeq = 0;
const insightDay = date => {
  const today = todayLocal();
  if (date === today) return L('hôm nay', 'today');
  const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + 1);
  const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return date === tomorrow ? L('ngày mai', 'tomorrow') : date.split('-').reverse().slice(0, 2).join('/');
};
const insightButton = (label, cls, onClick) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
};

/** Danh sách việc sẽ thêm / dời. moves: [{ title, from, to, why }], creates: [{ title, date, start_time, end_time }]. */
function renderPlanList(list, { creates = [], moves = [] }) {
  list.innerHTML = '';
  creates.forEach(c => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="pl-icon" aria-hidden="true">＋</span><span><b>${escapeHTML(c.title)}</b> · ${insightDay(c.date)} ${c.start_time}–${c.end_time}</span>`;
    list.appendChild(li);
  });
  moves.forEach(m => {
    const li = document.createElement('li');
    const from = m.from && m.from.start_time ? `${insightDay(m.from.date)} ${m.from.start_time}` : insightDay(m.from ? m.from.date : m.to.date);
    const to = m.to.start_time ? `${insightDay(m.to.date)} ${m.to.start_time}–${m.to.end_time}` : insightDay(m.to.date);
    li.innerHTML = `<span class="pl-icon" aria-hidden="true">↪</span><span><b>${escapeHTML(m.title)}</b>: ${from} → <b>${to}</b>${m.why ? `<small>${escapeHTML(m.why)}</small>` : ''}</span>`;
    list.appendChild(li);
  });
  list.hidden = !list.children.length;
}

/** Gọi /api/insights/apply. Trả về kết quả (có undo) hoặc null nếu lỗi. */
async function applyAiPlan(plan) {
  try {
    const res = await apiRequest('/api/insights/apply', { method: 'POST', body: JSON.stringify(plan) });
    const done = res.created.length + res.moved.length;
    if (!done) { showToast(L('Khung giờ vừa bị chiếm, AI sẽ tìm khung khác.', 'That time was just taken; AI will find another slot.'), 'error'); return null; }
    if (res.skipped.length) showToast(L(`${res.skipped.length} việc không áp dụng được vì trùng giờ.`, `${res.skipped.length} item(s) skipped due to a time conflict.`), 'error');
    guestNudge('save');
    return res;
  } catch (err) { showToast(err.message, 'error'); return null; }
}

async function undoAiPlan(undo) {
  try {
    await apiRequest('/api/insights/apply', { method: 'POST', body: JSON.stringify(undo) });
    showToast(L('Đã hoàn tác.', 'Undone.'));
  } catch (err) { showToast(err.message, 'error'); }
}

// Đã bấm "Giữ nguyên lịch" / "Bỏ qua" hôm nay: thu gọn thẻ đến khi trạng thái (chế độ) thay đổi
const INSIGHT_SKIP_KEY = 'lifecare_insight_skip';
const insightSkipped = mode => { try { return localStorage.getItem(INSIGHT_SKIP_KEY) === `${todayLocal()}|${mode}`; } catch (e) { return false; } };
const setInsightSkipped = mode => { try { if (mode) localStorage.setItem(INSIGHT_SKIP_KEY, `${todayLocal()}|${mode}`); else localStorage.removeItem(INSIGHT_SKIP_KEY); } catch (e) { /* bỏ qua */ } };

/**
 * Thẻ AI đã nói về mục tiêu nào thì ẩn cảnh báo trùng của mục tiêu đó ở phần dưới (Tiến độ mục tiêu)
 * và thẻ cảnh báo vàng ở đầu trang, để giao diện không lặp một ý hai, ba lần.
 */
function dedupeGoalAlerts() {
  const g = AppState.insightGoal;
  document.querySelectorAll('#dashGoalAlerts .feasibility[data-goal-id]').forEach(el => { el.hidden = !!g && el.dataset.goalId === g.id; });
  if (g) document.querySelectorAll('#inlineAlerts .inline-alert-goal').forEach(el => { if (el.textContent.includes(g.title)) el.remove(); });
}

async function loadAiInsight() {
  const card = document.getElementById('aiInsightCard');
  if (!card) return;
  const $id = id => document.getElementById(id);
  const title = $id('aiInsightTitle'), text = $id('aiInsightText'), proposal = $id('aiInsightProposal');
  const list = $id('aiInsightList'), actions = $id('aiInsightActions'), tagsEl = $id('aiInsightTags'), badge = $id('aiInsightBadge');
  const seq = ++insightSeq;
  const setTags = tags => {
    tagsEl.innerHTML = '';
    (tags || []).forEach(t => { const span = document.createElement('span'); span.className = `ai-tag tone-${t.tone}`; span.textContent = t.text; tagsEl.appendChild(span); });
  };
  const setProposal = v => { proposal.textContent = v || ''; proposal.hidden = !v; };
  card.hidden = false;
  card.classList.remove('collapsed');
  actions.innerHTML = '';

  if (insightDone) {
    card.dataset.mode = 'done';
    badge.hidden = true;
    title.textContent = L('Đã cập nhật lịch theo gợi ý', 'Schedule updated');
    text.textContent = insightDone.message;
    setProposal('');
    renderPlanList(list, { creates: insightDone.res.created, moves: insightDone.res.moved.map(m => ({ ...m, from: null })) });
    actions.append(
      insightButton(L('Hoàn tác', 'Undo'), 'btn btn-secondary', async () => {
        const undo = insightDone.res.undo;
        insightDone = null;
        await undoAiPlan(undo);
        loadDashboard();
      }),
      insightButton(L('Xem gợi ý mới', 'New suggestion'), 'btn btn-ghost', () => { insightDone = null; loadAiInsight(); })
    );
    return;
  }

  try {
    const { insight: x } = await apiRequest('/api/insights/today');
    if (seq !== insightSeq || insightDone) return; // đã có lượt tải mới hơn
    AppState.lastInsight = { ...x, day: todayLocal() }; // lời chào trong khung chat dùng lại, không gọi thêm
    AppState.insightGoal = x.goal || null;
    card.dataset.mode = x.mode;
    setTags(x.tags);
    badge.textContent = x.badge || '';
    badge.hidden = !x.badge;
    title.textContent = x.title;
    text.textContent = x.analysis;

    // Đã chọn giữ nguyên lịch hôm nay: thu gọn, vẫn xem lại được
    if (insightSkipped(x.mode) && x.options.length) {
      card.classList.add('collapsed');
      setProposal(x.secondary === 'keep' ? L('Bạn đã chọn giữ nguyên lịch hôm nay.', 'You chose to keep today’s schedule.') : L('Bạn đã bỏ qua gợi ý này hôm nay.', 'You skipped this suggestion today.'));
      renderPlanList(list, {});
      actions.append(insightButton(L('Xem lại gợi ý', 'Show suggestion'), 'btn btn-ghost', () => { setInsightSkipped(null); loadAiInsight(); }));
      dedupeGoalAlerts();
      return;
    }

    let idx = 0;
    const showOption = () => {
      actions.innerHTML = '';
      const opt = x.options[idx];
      if (!opt) {
        setProposal(x.proposal);
        renderPlanList(list, {});
      } else {
        setProposal(opt.proposal);
        renderPlanList(list, opt.moves.length ? { creates: opt.creates, moves: opt.moves } : {}); // một phiên: câu đề xuất đã đủ rõ
        actions.append(insightButton(`✓ ${opt.apply_label}`, 'btn btn-primary', async e => {
          e.currentTarget.disabled = true;
          const res = await applyAiPlan({ creates: opt.creates, moves: opt.moves.map(m => ({ task_id: m.task_id, to: m.to })) });
          if (!res) { loadAiInsight(); return; }
          const parts = [];
          if (res.moved.length) parts.push(L(`dời ${res.moved.length} việc`, `moved ${res.moved.length} task(s)`));
          if (res.created.length) parts.push(L(`thêm ${res.created.length} khung vào lịch`, `added ${res.created.length} block(s)`));
          insightDone = {
            res,
            message: L(`Đã ${parts.join(' và ')}.`, `Done: ${parts.join(' and ')}.`) +
              (x.goal && res.created.some(c => c.title === x.goal.title)
                ? L(` Số giờ "${x.goal.title}" còn thiếu lịch đã giảm; phiên này tính vào tiến độ khi bạn đánh dấu xong.`, ` "${x.goal.title}" now has fewer unscheduled hours; the session counts toward progress when marked done.`)
                : '')
          };
          AppState.insightGoal = null;
          loadDashboard();
          if (typeof refreshReminderTasks === 'function') refreshReminderTasks();
        }));
      }
      if (x.secondary === 'other_slot') {
        actions.append(insightButton(L('Xem khung giờ khác', 'Another time'), 'btn btn-secondary', () => { idx = (idx + 1) % x.options.length; showOption(); }));
      } else if (x.secondary === 'keep' || x.secondary === 'skip') {
        actions.append(insightButton(x.secondary === 'keep' ? L('Giữ nguyên lịch', 'Keep my schedule') : L('Bỏ qua', 'Skip'), 'btn btn-secondary', () => { setInsightSkipped(x.mode); loadAiInsight(); }));
      }
      if (x.needs_checkin) actions.append(insightButton(L('Điểm danh 30 giây', '30-second check-in'), 'btn btn-ghost', () => $id('startRapidCheckinBtn').click()));
      if (x.options.length > 1) {
        const pos = document.createElement('span');
        pos.className = 'ai-insight-pos';
        pos.textContent = L(`Phương án ${idx + 1}/${x.options.length}`, `Option ${idx + 1}/${x.options.length}`);
        actions.appendChild(pos);
      }
    };
    showOption();
    dedupeGoalAlerts();
  } catch (e) {
    if (seq === insightSeq) card.hidden = true;
  }
}

// Schedule recommendations
async function loadScheduleRecommendations() {
  try {
    const res = await apiRequest('/api/schedule/recommendations');
    const summaryEl = document.getElementById('scheduleRecSummary');
    let recs = res.recommendations || [];
    // Năng lượng thấp / quá tải: thẻ "Trợ lý AI gợi ý hôm nay" đã đề xuất giảm tải, ở đây không lặp lại; chỉ bỏ câu khen lịch "hợp lý"
    if (['rest', 'overload'].includes(document.getElementById('todayWellbeingCard').dataset.level)) recs = recs.filter(x => !x.startsWith('✅'));
    if (recs.length) summaryEl.innerText = recs[0];
    else summaryEl.innerText = L('Gợi ý giảm tải hôm nay nằm ở thẻ Trợ lý AI phía trên.', 'Today’s lighten-up suggestion is in the AI assistant card above.');
    const btn = document.getElementById('btnApplyScheduleRec');
    const more = recs.slice(1);
    btn.hidden = !more.length;
    btn.onclick = () => {
      const list = document.createElement('ul');
      list.className = 'note-list';
      more.forEach(r => { const li = document.createElement('li'); li.textContent = r; list.appendChild(li); });
      btn.replaceWith(list);
    };
  } catch (e) {}
}

// Proactive 30s Quick Check-in
function bindProactiveBanner() {
  const rapidModal = document.getElementById('rapidCheckinModal');
  const openRapid = () => { rapidModal.classList.add('active'); };
  const closeRapid = () => { rapidModal.classList.remove('active'); };

  document.getElementById('startRapidCheckinBtn').addEventListener('click', openRapid);
  document.getElementById('btnDashUpdateCheckin')?.addEventListener('click', openRapid);
  document.getElementById('dismissProactiveBtn').addEventListener('click', () => {
    document.getElementById('proactiveBanner').style.display = 'none';
  });
  document.getElementById('rapidModalClose').addEventListener('click', closeRapid);

  document.getElementById('rapidCheckinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const mood = document.querySelector('input[name="rapidMood"]:checked').value;
      const sleep_duration = parseFloat(document.getElementById('rapidSleep').value);
      const stress_level = parseInt(document.getElementById('rapidStress').value);
      const energy_level = parseInt(document.getElementById('rapidEnergy').value);
      const motivation_level = parseInt(document.getElementById('rapidMotivation').value);
      const emoji = MoodUI.EMOJI[mood];

      await apiRequest('/api/checkin/quick', {
        method: 'POST',
        body: JSON.stringify({
          mood,
          emoji,
          sleep_duration,
          stress_level,
          energy_level,
          motivation_level,
          physical_condition: energy_level >= 4 ? 'Good' : energy_level <= 2 ? 'Tired' : 'Normal'
        })
      });

      closeRapid();
      document.getElementById('proactiveBanner').style.display = 'none';
      showToast(AppState.language === 'vi' ? 'Đã ghi nhận trạng thái hôm nay!' : 'Today\'s check-in saved!');
      loadDashboard();

      // AI so sánh với tâm lý nền rồi điều chỉnh nhẹ lịch hôm nay
      if (document.getElementById('rapidAiAdjust').checked) {
        const moodText = MoodUI.name(mood);
        sendAiMessage(
          L(`Kiểm tra trạng thái hôm nay: tâm trạng ${moodText}, ngủ khoảng ${sleep_duration} giờ, áp lực ${stress_level}/5, năng lượng ${energy_level}/5, ý chí/động lực ${motivation_level}/5. Hãy xem lịch hôm nay và điều chỉnh nhẹ nếu cần.`,
            `Today's check-in: mood ${moodText}, slept about ${sleep_duration} hours, pressure ${stress_level}/5, energy ${energy_level}/5, willpower/motivation ${motivation_level}/5. Please review today's plan and adjust it gently if needed.`),
          { intent: 'daily_adjust' }
        );
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btnDashNewTask').addEventListener('click', () => {
    openTaskModal();
  });
}

// ==========================================
// 3. SMART PLANNER & SCHEDULE MANAGEMENT
// ==========================================
function bindPlannerEvents() {
  const taskModal = document.getElementById('taskModal');
  document.getElementById('btnOpenNewTaskModal').addEventListener('click', () => openTaskModal());
  document.getElementById('taskModalClose').addEventListener('click', () => taskModal.classList.remove('active'));
  document.getElementById('taskModalCancel').addEventListener('click', () => taskModal.classList.remove('active'));

  document.getElementById('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = document.getElementById('taskIdInput').value;
      const title = document.getElementById('taskTitle').value;
      const description = document.getElementById('taskDesc').value;
      const category = document.getElementById('taskCategory').value;
      const priority = document.getElementById('taskPriority').value;
      const date = document.getElementById('taskDate').value;
      const start_time = document.getElementById('taskStartTime').value;
      const end_time = document.getElementById('taskEndTime').value;
      const recurring = document.getElementById('taskRecurring').value;
      const reminder_time = document.getElementById('taskReminderTime').value;
      const goal_id = document.getElementById('taskGoal').value;
      const duration_minutes = document.getElementById('taskDuration').value;
      const deadline = document.getElementById('taskDeadline').value;
      const repeat_until = recurring === 'none' ? '' : document.getElementById('taskRepeatUntil').value;

      if (id) {
        let scope;
        if (editingSeries) {
          scope = await askChoice({
            title: L('Công việc này lặp lại. Bạn muốn sửa thế nào?', 'This task repeats. What do you want to change?'),
            options: [
              { value: 'one', label: L('Chỉ buổi này', 'Only this one'), hint: L('Các buổi khác và cách lặp giữ nguyên.', 'Other sessions and the repeat setting stay the same.') },
              { value: 'following', label: L('Buổi này và các buổi sau', 'This and later ones'), hint: L('Tạo lại các buổi sau (chưa xong) theo thông tin mới.', 'Recreates later unfinished sessions with the new details.') }
            ]
          });
          if (!scope) return;
        }
        const res = await apiRequest(`/api/tasks/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ title, description, category, priority, date, start_time, end_time, recurring, repeat_until, scope, reminder_time, goal_id, duration_minutes, deadline })
        });
        showToast((AppState.language === 'vi' ? 'Đã cập nhật công việc.' : 'Task updated.') + repeatResultText(res.repeat));
      } else {
        const res = await apiRequest('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({ title, description, category, priority, date, start_time, end_time, recurring, repeat_until, reminder_time, goal_id, duration_minutes, deadline })
        });
        showToast((AppState.language === 'vi' ? 'Đã tạo công việc mới.' : 'Task created.') + repeatResultText(res.repeat));
        if (res.overlapWarning) {
          alert('⚠️ ' + res.overlapWarning);
        }
      }

      taskModal.classList.remove('active');
      refreshActiveView();
      refreshReminderTasks();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('taskRecurring').addEventListener('change', syncRepeatUntil);

  document.querySelectorAll('.calendar-view-tabs .view-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.calendar-view-tabs .view-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      AppState.calendarView = btn.getAttribute('data-cal-view');
      renderCalendar();
    });
  });

  document.getElementById('taskSearchInput').addEventListener('input', () => filterAndRenderTaskList());
  document.getElementById('taskCategoryFilter').addEventListener('change', () => filterAndRenderTaskList());
  document.getElementById('taskPriorityFilter').addEventListener('change', () => filterAndRenderTaskList());
}

async function loadPlanner() {
  const container = document.getElementById('allTasksList');
  container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--text-muted);">⌛ Đang tải danh sách công việc...</div>`;

  try {
    const data = await apiRequest('/api/tasks');
    AppState.tasks = data.tasks || [];
    AppState.overlaps = data.overlaps || [];
    renderCalendar(); // planning-ui.js
    filterAndRenderTaskList();
    refreshGoalOptions();
  } catch (err) {
    container.innerHTML = `<div style="text-align: center; padding: 24px; color: #DC2626;">⚠️ Lỗi: ${err.message}</div>`;
  }
}

let editingSeries = false; // đang sửa một buổi trong chuỗi lặp

function syncRepeatUntil() {
  document.getElementById('taskRepeatUntilGroup').hidden = document.getElementById('taskRecurring').value === 'none';
}

/** Kết quả tạo các buổi lặp lại, nối vào sau thông báo lưu. */
function repeatResultText(r) {
  if (!r || !r.repeatedUntil) return '';
  return L(` Lặp lại đến ${fmtDMY(r.repeatedUntil)} (thêm ${r.created} buổi).`, ` Repeats until ${fmtDMY(r.repeatedUntil)} (${r.created} more sessions).`) +
    (r.skipped ? L(` Bỏ qua ${r.skipped} buổi trùng giờ.`, ` ${r.skipped} overlapping sessions skipped.`) : '') +
    (r.shortened ? L(' Đã rút ngắn vì lịch có quá nhiều việc.', ' Shortened because the schedule has too many tasks.') : '');
}

function openTaskModal(task = null, defaultDate = null, defaultStart = '', defaultEnd = '') {
  const modal = document.getElementById('taskModal');
  const title = document.getElementById('taskModalTitle');
  document.getElementById('taskIdInput').value = task ? task.id : '';
  document.getElementById('taskTitle').value = task ? task.title : '';
  document.getElementById('taskDesc').value = task ? (task.description || '') : '';
  document.getElementById('taskCategory').value = task ? task.category : 'Work';
  document.getElementById('taskPriority').value = task ? task.priority : 'medium';
  document.getElementById('taskDate').value = task ? task.date : (defaultDate || todayLocal());
  document.getElementById('taskStartTime').value = task ? (task.start_time || '') : defaultStart;
  document.getElementById('taskEndTime').value = task ? (task.end_time || '') : defaultEnd;
  refreshGoalOptions().then(() => { document.getElementById('taskGoal').value = task ? (task.goal_id || '') : ''; });
  document.getElementById('taskDuration').value = task ? (task.duration_minutes || '') : '';
  document.getElementById('taskDeadline').value = task ? (task.deadline || '') : '';
  document.getElementById('taskRecurring').value = task ? (task.recurring || 'none') : 'none';
  document.getElementById('taskReminderTime').value = task ? (task.reminder_time || '') : '';
  document.getElementById('taskRepeatUntil').value = task ? (task.repeat_until || '') : '';
  editingSeries = !!(task && task.series_id);
  syncRepeatUntil();

  title.innerText = task ? (AppState.language === 'vi' ? 'Sửa công việc' : 'Edit task') : t('createTaskEvent');
  modal.classList.add('active');
}

async function toggleTaskStatus(taskId, completed) {
  try {
    await apiRequest(`/api/tasks/${taskId}`, {
      method: 'PUT',
      body: JSON.stringify({ status: completed ? 'completed' : 'pending' })
    });
    const tItem = AppState.tasks.find(x => x.id === taskId);
    if (tItem) tItem.status = completed ? 'completed' : 'pending';
    refreshActiveView();
    refreshReminderTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteTask(taskId) {
  const task = AppState.tasks.find(x => x.id === taskId);
  let scope = 'one';
  if (task && task.series_id) {
    scope = await askChoice({
      title: L(`Xóa "${task.title}"?`, `Delete "${task.title}"?`),
      text: L('Công việc này lặp lại.', 'This task repeats.'),
      options: [
        { value: 'one', label: L('Chỉ buổi này', 'Only this one') },
        { value: 'following', label: L('Buổi này và các buổi sau', 'This and later ones'), hint: L('Các buổi đã hoàn thành được giữ lại.', 'Completed sessions are kept.') }
      ]
    });
    if (!scope) return;
  } else if (!confirm(AppState.language === 'vi' ? 'Bạn có chắc chắn muốn xóa công việc này?' : 'Delete this task?')) return;
  try {
    const res = await apiRequest(`/api/tasks/${taskId}?scope=${scope}`, { method: 'DELETE' });
    showUndo(res.deleted > 1 ? L(`Đã xóa ${res.deleted} buổi.`, `${res.deleted} sessions deleted.`) : L('Đã xóa công việc.', 'Task removed.'), undoTasks(res.undo));
    refreshActiveView();
    refreshReminderTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

let showAllRepeats = false; // danh sách việc: hiện cả các buổi lặp lại sau 7 ngày tới

function filterAndRenderTaskList() {
  const container = document.getElementById('allTasksList');
  const search = document.getElementById('taskSearchInput').value.toLowerCase();
  const cat = document.getElementById('taskCategoryFilter').value;
  const prio = document.getElementById('taskPriorityFilter').value;
  const todayStr = todayLocal();

  const matching = AppState.tasks.filter(tItem => {
    const matchSearch = tItem.title.toLowerCase().includes(search) || (tItem.description && tItem.description.toLowerCase().includes(search));
    const matchCat = cat === 'all' || tItem.category === cat;
    const matchPrio = prio === 'all' || tItem.priority === prio;
    return matchSearch && matchCat && matchPrio;
  });
  // Lịch lặp sẵn 6 tháng có thể tới hàng trăm buổi: danh sách chỉ hiện 7 ngày tới, phần còn lại xem trên lịch hoặc bấm hiện hết
  const lastShown = addDaysStr(todayStr, 6);
  const filtered = showAllRepeats ? matching : matching.filter(x => !x.series_id || x.date <= lastShown);
  const hiddenCount = matching.length - filtered.length;
  const moreHTML = hiddenCount
    ? `<div class="task-list-more"><span>${L(`Còn ${hiddenCount} buổi lặp lại sau ngày ${fmtDM(lastShown)}.`, `${hiddenCount} more repeating sessions after ${fmtDM(lastShown)}.`)}</span><button type="button" class="btn btn-secondary btn-sm" id="btnShowAllRepeats">${L('Hiện tất cả', 'Show all')}</button></div>`
    : '';
  const bindMore = () => document.getElementById('btnShowAllRepeats')?.addEventListener('click', () => { showAllRepeats = true; filterAndRenderTaskList(); });

  if (filtered.length === 0) {
    container.innerHTML = `<p style="color: var(--text-muted); text-align: center; padding: 24px 0;">${t('noMatchingTasks')}</p>${moreHTML}`;
    bindMore();
    return;
  }

  // Check overlap IDs
  const overlappingIds = new Set();
  (AppState.overlaps || []).forEach(o => {
    overlappingIds.add(o.task1Id);
    overlappingIds.add(o.task2Id);
  });

  container.innerHTML = filtered.map(tItem => {
    const isOverdue = tItem.status !== 'completed' && tItem.date < todayStr;
    const isOverlap = overlappingIds.has(tItem.id);

    return `
      <div class="task-item ${tItem.status === 'completed' ? 'completed' : ''}">
        <input type="checkbox" class="task-checkbox" ${tItem.status === 'completed' ? 'checked' : ''} onchange="toggleTaskStatus('${tItem.id}', this.checked)" />
        <div class="task-details">
          <div class="task-title">
            ${escapeHTML(tItem.title)}
            ${isOverdue ? `<span class="badge badge-overdue">${t('overdue')}</span>` : ''}
            ${isOverlap ? `<span class="badge badge-overlap">${t('overlapWarning')}</span>` : ''}
            ${tItem.recurring && tItem.recurring !== 'none' ? `<span class="badge badge-recurring">🔄 ${tr(RECURRING_VI[tItem.recurring] || tItem.recurring)}</span>` : ''}
          </div>
          <div class="task-meta">
            <span>📅 ${tItem.date}</span>
            ${tItem.start_time ? `<span>🕒 ${tItem.start_time} ${tItem.end_time ? '– ' + tItem.end_time : ''}</span>` : ''}
            <span class="badge badge-${tItem.category.toLowerCase()}">${tr(tItem.category)}</span>
            <span class="priority-${tItem.priority}">${t('priorityLabel')}: ${L(PRIORITY_LABEL_VI[tItem.priority] || tItem.priority, tItem.priority)}</span>
            ${tItem.reminder_time ? `<span>⏰ ${L('Nhắc', 'Reminder')}: ${tItem.reminder_time}</span>` : ''}
          </div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button class="btn-icon" style="width: 32px; height: 32px;" onclick='openTaskModal(${JSON.stringify(tItem).replace(/'/g, "&#39;")})' title="Edit">✎</button>
          <button class="btn-icon" style="width: 32px; height: 32px; color: #DC2626;" onclick="deleteTask('${tItem.id}')" title="Delete">✕</button>
        </div>
      </div>
    `;
  }).join('') + moreHTML;
  bindMore();
}

// ==========================================
// 4. PHYSICAL HEALTH CHECK-IN
// ==========================================
function bindHealthEvents() {
  document.querySelectorAll('#energyRatingGroup .rating-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#energyRatingGroup .rating-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('physEnergyLevel').value = btn.getAttribute('data-val');
    });
  });

  const physExerciseSelect = document.getElementById('physExercise');
  const exerciseRow = document.getElementById('exerciseDetailsRow');
  physExerciseSelect.addEventListener('change', () => {
    exerciseRow.style.display = physExerciseSelect.value === 'Yes' ? 'flex' : 'none';
  });

  document.getElementById('physicalCheckinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const checkin_date = document.getElementById('physDate').value || todayLocal();
      const physical_condition = document.getElementById('physCondition').value;
      const sleep_duration = document.getElementById('physSleepHours').value;
      const sleep_quality = document.getElementById('physSleepQuality').value;
      const exercise_status = document.getElementById('physExercise').value;
      const exercise_type = document.getElementById('physExerciseType').value;
      const exercise_duration = document.getElementById('physExerciseDuration').value;
      const meals_summary = document.getElementById('physMealsSummary').value;
      const water_ml = document.getElementById('physWater').value;
      const energy_level = document.getElementById('physEnergyLevel').value;
      const discomfort = document.getElementById('physDiscomfort').value;
      const notes = document.getElementById('physNotes').value;

      const res = await apiRequest('/api/health', {
        method: 'POST',
        body: JSON.stringify({
          checkin_date,
          physical_condition,
          sleep_duration,
          sleep_quality,
          exercise_status,
          exercise_type,
          exercise_duration,
          meals_summary,
          water_ml,
          energy_level,
          discomfort,
          notes
        })
      });

      showToast(res.message);
      if (res.adviceNotice) alert(res.adviceNotice);
      loadPhysicalHealth();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function loadPhysicalHealth() {
  document.getElementById('physDate').value = todayLocal();
  const container = document.getElementById('physicalHistoryList');
  container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--text-muted);">⌛ Đang tải lịch sử thể chất...</div>`;

  try {
    const res = await apiRequest('/api/health?limit=15');
    const records = res.records || [];

    if (records.length === 0) {
      container.innerHTML = `<p style="color: var(--text-muted); font-size: 0.88rem;">Chưa có bản ghi nào.</p>`;
      return;
    }

    container.innerHTML = records.map(r => `
      <div class="history-item">
        <div class="history-head">
          <span>${typeof fmtDMY === 'function' ? fmtDMY(r.checkin_date) : r.checkin_date}</span>
          <span class="history-tag body">${tr(r.physical_condition || 'Good')}</span>
        </div>
        <dl class="history-stats">
          <div><dt>${L('Ngủ', 'Sleep')}</dt><dd>${r.sleep_duration ? r.sleep_duration + L(' giờ', 'h') : '--'} <small>${tr(r.sleep_quality || 'Good')}</small></dd></div>
          <div><dt>${L('Nước', 'Water')}</dt><dd>${r.water_ml ? r.water_ml + ' ml' : '--'}</dd></div>
          ${MoodUI.stat(L('Năng lượng', 'Energy'), r.energy_level)}
        </dl>
        ${r.exercise_type ? `<div style="font-size: 0.8rem; color: var(--text-heading); margin-top: 4px;">🏃 ${L('Vận động', 'Activity')}: <strong>${escapeHTML(r.exercise_type)}</strong> (${r.exercise_duration || 0} ${L('phút', 'min')})</div>` : ''}
        ${r.meals_summary ? `<div style="font-size: 0.8rem; color: var(--text-heading); margin-top: 4px;">🥗 ${L('Dự kiến bữa ăn', 'Planned meals')}: ${escapeHTML(r.meals_summary)}</div>` : ''}
        ${r.discomfort ? `<div style="font-size: 0.78rem; color: #DC2626; margin-top: 4px;">⚠️ ${L('Triệu chứng', 'Symptoms')}: ${escapeHTML(tr(r.discomfort))}</div>` : ''}
        ${r.notes ? `<div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 4px; font-style: italic;">"${escapeHTML(tr(r.notes))}"</div>` : ''}
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = `<div style="color: #DC2626;">⚠️ ${err.message}</div>`;
  }
}

// ==========================================
// 5. MENTAL HEALTH & EMOTIONAL WELLNESS
// ==========================================
// Phiếu cảm xúc không chọn sẵn câu trả lời nào. Đã ghi hôm nay thì điền lại dữ liệu đó;
// trường người dùng đang sửa (moodTouched) không bị ghi đè khi trang tải lại.
const MOOD_SCORES = { surveyStress: 'stress_level', surveyAnxiety: 'anxiety_score', surveyMotivation: 'motivation_level', surveyConnected: 'connected_score', surveyRelaxed: 'relaxed_score' };
const moodTouched = new Set();
let moodFormUser = null;

function fillMoodForm(records) {
  const form = document.getElementById('moodCheckinForm');
  const userId = AppState.user ? AppState.user.id : null;
  if (moodFormUser !== userId) { moodTouched.clear(); moodFormUser = userId; } // đổi tài khoản: không giữ câu trả lời của người trước
  const record = records.find(r => r.checkin_date === todayLocal()) || {};
  const pick = (name, value) => {
    if (moodTouched.has(name)) return;
    form.querySelectorAll(`input[name="${name}"]`).forEach(i => { i.checked = value != null && i.value === String(value); });
  };
  pick('mood', record.mood);
  Object.entries(MOOD_SCORES).forEach(([name, key]) => pick(name, record[key]));
  if (!moodTouched.has('journal')) document.getElementById('moodJournalEntry').value = record.journal_entry || '';
}

function bindMoodEvents() {
  const form = document.getElementById('moodCheckinForm');
  MoodUI.bindScales(form, name => moodTouched.add(name));
  document.getElementById('moodPickerGrid').addEventListener('change', () => moodTouched.add('mood'));
  document.getElementById('moodJournalEntry').addEventListener('input', () => moodTouched.add('journal'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mood = form.querySelector('input[name="mood"]:checked')?.value;
    if (!mood) {
      showToast(L('Hãy chọn một cảm xúc.', 'Please choose a mood.'), 'error');
      form.querySelector('input[name="mood"]').focus();
      return;
    }
    try {
      const emoji = MoodUI.EMOJI[mood];
      // undefined = chưa đụng tới (máy chủ giữ giá trị cũ); null = người dùng chủ động bỏ trống
      const scoreOf = name => {
        const checked = form.querySelector(`input[name="${name}"]:checked`);
        return checked ? Number(checked.value) : (moodTouched.has(name) ? null : undefined);
      };
      const scores = Object.fromEntries(Object.entries(MOOD_SCORES).map(([name, key]) => [key, scoreOf(name)]));
      // Form không có ô ghi chú riêng: dùng nội dung nhật ký làm ghi chú cảm xúc.
      const journal_entry = moodTouched.has('journal') ? document.getElementById('moodJournalEntry').value.trim() : undefined;

      const res = await apiRequest('/api/mood', {
        method: 'POST',
        body: JSON.stringify({
          mood,
          emoji,
          ...scores,
          emotional_notes: journal_entry,
          journal_entry
        })
      });
      moodTouched.clear();

      showToast(res.message);
      if (res.supportiveMessage) {
        document.getElementById('dynamicSupportBox').innerText = `"${res.supportiveMessage}"`;
      }
      loadMentalHealth();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function loadMentalHealth() {
  const container = document.getElementById('moodHistoryList');
  container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--text-muted);">⌛ Đang tải lịch sử cảm xúc...</div>`;

  try {
    const res = await apiRequest('/api/mood?limit=28');
    const records = res.records || [];

    // Render Mood Calendar
    renderMoodCalendar(records);
    MoodUI.renderTrend(records);
    fillMoodForm(records);

    if (records.length === 0) {
      container.innerHTML = `<p style="color: var(--text-muted); font-size: 0.88rem;">Chưa có bản ghi cảm xúc nào.</p>`;
      return;
    }

    container.innerHTML = records.map(m => `
      <div class="history-item">
        <div class="history-head">
          <span>${(typeof fmtDMY === 'function' ? fmtDMY(m.checkin_date) : m.checkin_date)}</span>
          <span class="history-tag mind">${MoodUI.label(m.mood)}</span>
        </div>
        <dl class="history-stats">
          ${MoodUI.stat(L('Căng thẳng', 'Stress'), m.stress_level)}
          ${MoodUI.stat(L('Động lực', 'Motivation'), m.motivation_level)}
          ${MoodUI.stat(L('Kết nối', 'Connection'), m.connected_score)}
        </dl>
        ${m.journal_entry || m.emotional_notes ? `<blockquote class="history-quote">${escapeHTML(m.journal_entry || m.emotional_notes)}</blockquote>` : ''}
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = `<div style="color: #DC2626;">⚠️ ${err.message}</div>`;
  }
}

// Render 14-day mini Mood Calendar
function renderMoodCalendar(records) {
  const calContainer = document.getElementById('moodCalendarContainer');
  if (!calContainer) return;

  const moodMap = new Map();
  records.forEach(r => moodMap.set(r.checkin_date, r));

  const today = new Date();
  const pastDays = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    pastDays.push(localDateStr(d));
  }

  let html = `<div class="mood-calendar-grid">`;
  pastDays.forEach(dateStr => {
    const dayRecord = moodMap.get(dateStr);
    const dayLabel = dateStr.substring(8);
    html += `
      <div class="mood-cal-cell" title="${dateStr}: ${dayRecord ? escapeHTML(MoodUI.name(dayRecord.mood)) : L('Chưa ghi', 'Not logged')}">
        <span class="date-num">${dayLabel}</span>
        <span class="mood-icon">${dayRecord ? MoodUI.face(dayRecord.mood, 26) : '<i class="mood-none"></i>'}</span>
      </div>
    `;
  });
  html += `</div>`;
  calContainer.innerHTML = html;
}

// ==========================================
// 6. PERSONAL HEALTH TIMELINE
// ==========================================
async function loadTimeline(range = '30days') {
  const container = document.getElementById('timelineContainer');
  container.innerHTML = `<div style="text-align: center; padding: 32px; color: var(--text-muted);">⌛ Đang tải dòng thời gian...</div>`;

  try {
    const res = await apiRequest(`/api/timeline?range=${range}`);
    const timeline = res.timeline || [];

    if (timeline.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 40px; color: var(--text-muted);">
          <p>Chưa có dữ liệu nào trong khoảng thời gian này.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = timeline.map(item => {
      const h = item.health;
      const m = item.mood;
      const tasks = item.tasks || [];

      const done = tasks.filter(tItem => tItem.status === 'completed').length;
      return `
        <div class="timeline-node">
          <div class="timeline-dot"></div>
          <div class="timeline-card history-item">
            <div class="history-head">
              <span>${(typeof fmtDMY === 'function' ? fmtDMY(item.date) : item.date)}</span>
              ${m ? `<span class="history-tag mind">${MoodUI.label(m.mood)}</span>` : ''}
            </div>
            <div class="tl-cols">
              <div class="tl-col body">
                <p class="tl-label">${L('Thân', 'Body')}</p>
                ${h ? `<dl class="history-stats">
                  <div><dt>${L('Ngủ', 'Sleep')}</dt><dd>${h.sleep_duration ? h.sleep_duration + L(' giờ', 'h') : '--'}</dd></div>
                  <div><dt>${L('Nước', 'Water')}</dt><dd>${h.water_ml ? h.water_ml + ' ml' : '--'}</dd></div>
                  <div><dt>${L('Vận động', 'Activity')}</dt><dd>${h.exercise_type ? escapeHTML(h.exercise_type) : tr(h.exercise_status || 'No')}</dd></div>
                </dl>` : `<p class="tl-empty">${L('Chưa ghi thể chất', 'No body log')}</p>`}
              </div>
              <div class="tl-col mind">
                <p class="tl-label">${L('Tâm', 'Mind')}</p>
                ${m ? `<dl class="history-stats">
                  ${MoodUI.stat(L('Căng thẳng', 'Stress'), m.stress_level)}
                  ${MoodUI.stat(L('Động lực', 'Motivation'), m.motivation_level)}
                  ${MoodUI.stat(L('Thư thái', 'Relaxed'), m.relaxed_score)}
                </dl>` : `<p class="tl-empty">${L('Chưa ghi cảm xúc', 'No mood log')}</p>`}
              </div>
            </div>
            ${tasks.length ? `
              <div class="tl-tasks">
                <span>${L(`Xong ${done}/${tasks.length} việc`, `${done}/${tasks.length} tasks done`)}</span>
                <span class="progress"><i style="width:${Math.round(done / tasks.length * 100)}%"></i></span>
              </div>` : ''}
            ${(m && m.journal_entry) ? `<blockquote class="history-quote">${escapeHTML(m.journal_entry)}</blockquote>` : ''}
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('[data-timeline-range]').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('[data-timeline-range]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        loadTimeline(btn.getAttribute('data-timeline-range'));
      };
    });
  } catch (err) {
    container.innerHTML = `<div style="color: #DC2626;">⚠️ ${err.message}</div>`;
  }
}

// ==========================================
// 7. STATISTICS & CHARTS
// ==========================================
/** Ẩn biểu đồ và hiện lời mời ghi dữ liệu khi chưa có gì để vẽ. Trả về true nếu có dữ liệu. */
function chartOrEmpty(canvasId, hasData, { icon, text, action, run }) {
  const canvas = document.getElementById(canvasId);
  const box = canvas.parentElement;
  box.querySelector('.empty-state')?.remove();
  canvas.hidden = !hasData;
  if (hasData) return true;
  const el = document.createElement('div');
  el.className = 'empty-state';
  el.innerHTML = `<span class="empty-icon" aria-hidden="true">${icon}</span><p>${escapeHTML(text)}</p>
    <button type="button" class="btn btn-secondary small">${escapeHTML(action)}</button>`;
  el.querySelector('button').addEventListener('click', run);
  box.appendChild(el);
  return false;
}

async function loadStatistics(startDate = null, endDate = null) {
  loadWeeklyReport();

  let query = '/api/statistics?days=7';
  if (startDate && endDate) {
    query = `/api/statistics?startDate=${startDate}&endDate=${endDate}`;
  }

  try {
    const res = await apiRequest(query);
    const stats = res.stats;

    // Màu biểu đồ lấy theo hệ màu của giao diện (danh mục, thân = xanh lá, tâm = tím)
    const css = getComputedStyle(document.documentElement);
    const cssVar = (name, fallback) => (css.getPropertyValue(name) || '').trim() || fallback;
    if (window.Chart) {
      Chart.defaults.font.family = "'Be Vietnam Pro', system-ui, sans-serif";
      Chart.defaults.color = cssVar('--text-muted', '#667085');
      Chart.defaults.borderColor = cssVar('--border-color', '#E3E7ED');
      Chart.defaults.plugins.legend.labels.usePointStyle = true;
      Chart.defaults.plugins.legend.labels.boxWidth = 8;
    }
    const CAT_COLOR = { Study: '--cat-study', Work: '--cat-work', Exercise: '--cat-exercise', Personal: '--cat-personal', Rest: '--cat-rest', Other: '--cat-other' };

    // Chưa có dữ liệu: thay biểu đồ trống bằng lời mời ghi dữ liệu (lọc theo ngày thì ghi rõ là khoảng đã chọn)
    const none = (vi, en) => (startDate && endDate ? L('Không có dữ liệu trong khoảng ngày đã chọn.', 'No data in the selected dates.') : L(vi, en));
    const logMood = () => navigateToView('mental');
    const hasMood = stats.moodHistory.length > 0;
    const show = {
      category: chartOrEmpty('categoryChart', Object.keys(stats.categoryCounts).length > 0, {
        icon: '🗂️', text: none('Thêm việc vào lịch để xem bạn dành thời gian cho những gì.', 'Add tasks to see where your time goes.'),
        action: L('Thêm công việc', 'Add a task'), run: () => openTaskModal() }),
      mood: chartOrEmpty('moodChart', hasMood, {
        icon: '😊', text: none('Ghi cảm xúc mỗi ngày để thấy tâm trạng nào xuất hiện nhiều nhất.', 'Log your mood daily to see which feelings come up most.'),
        action: L('Ghi cảm xúc', 'Log mood'), run: logMood }),
      sleep: chartOrEmpty('sleepChart', stats.healthHistory.some(h => h.sleep_duration), {
        icon: '😴', text: none('Ghi giờ ngủ vài ngày để thấy xu hướng giấc ngủ.', 'Log your sleep for a few days to see the trend.'),
        action: L('Ghi giấc ngủ', 'Log sleep'), run: () => navigateToView('physical') }),
      stress: chartOrEmpty('stressChart', hasMood, {
        icon: '📈', text: none('Điểm danh tâm trạng để theo dõi căng thẳng và động lực.', 'Check in on your mood to track stress and motivation.'),
        action: L('Điểm danh ngay', 'Check in now'), run: logMood })
    };

    // Productivity Category Chart
    const ctxCategory = document.getElementById('categoryChart').getContext('2d');
    if (AppState.charts.category) AppState.charts.category.destroy();

    const catLabels = Object.keys(stats.categoryCounts);
    const catData = Object.values(stats.categoryCounts);

    AppState.charts.category = !show.category ? null : new Chart(ctxCategory, {
      type: 'doughnut',
      data: {
        labels: catLabels.length > 0 ? catLabels.map(tr) : [L('Chưa có công việc', 'No tasks yet')],
        datasets: [{
          data: catData.length > 0 ? catData : [1],
          backgroundColor: catLabels.length > 0 ? catLabels.map(c => cssVar(CAT_COLOR[c] || '--cat-other', '#94A3B8')) : [cssVar('--bg-subtle', '#EEF1F5')],
          borderWidth: 2,
          borderColor: cssVar('--bg-card', '#fff')
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: { legend: { position: 'bottom' } }
      }
    });

    // Mood distribution Chart
    const ctxMood = document.getElementById('moodChart').getContext('2d');
    if (AppState.charts.mood) AppState.charts.mood.destroy();

    // Phân bố cảm xúc: thanh ngang xếp từ nhiều đến ít (dễ so hơn biểu đồ tròn nhiều lát)
    const moodEntries = Object.entries(stats.moodCounts).sort((a, b) => b[1] - a[1]);
    const moodLabels = moodEntries.map(([k]) => k);
    const moodData = moodEntries.map(([, v]) => v);

    AppState.charts.mood = !show.mood ? null : new Chart(ctxMood, {
      type: 'bar',
      data: {
        labels: moodLabels.length > 0 ? moodLabels.map(tr) : [L('Chưa có dữ liệu', 'No data yet')],
        datasets: [{
          label: L('Số lần ghi', 'Times logged'),
          data: moodData.length > 0 ? moodData : [0],
          backgroundColor: cssVar('--mind', '#6E5FCF'),
          borderRadius: 6,
          barThickness: 14
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { x: { beginAtZero: true, ticks: { precision: 0 } }, y: { grid: { display: false } } }
      }
    });

    // Sleep duration Trend Chart
    const ctxSleep = document.getElementById('sleepChart').getContext('2d');
    if (AppState.charts.sleep) AppState.charts.sleep.destroy();
    const sleepDates = stats.healthHistory.map(h => h.checkin_date.substring(5));
    const sleepHours = stats.healthHistory.map(h => h.sleep_duration || 0);

    AppState.charts.sleep = !show.sleep ? null : new Chart(ctxSleep, {
      type: 'bar',
      data: {
        labels: sleepDates.length > 0 ? sleepDates : ['Chưa có'],
        datasets: [{
          label: AppState.language === 'vi' ? 'Số giờ ngủ' : 'Hours slept',
          data: sleepHours.length > 0 ? sleepHours : [0],
          backgroundColor: cssVar('--body', '#2B8A5E'),
          borderRadius: 6,
          maxBarThickness: 28
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { min: 0, max: 12 }, x: { grid: { display: false } } }
      }
    });

    // Stress & Motivation Line Chart
    const ctxStress = document.getElementById('stressChart').getContext('2d');
    if (AppState.charts.stress) AppState.charts.stress.destroy();
    const moodDates = stats.moodHistory.map(m => m.checkin_date.substring(5));
    const stressVals = stats.moodHistory.map(m => m.stress_level || 2);
    const motVals = stats.moodHistory.map(m => m.motivation_level || 4);

    AppState.charts.stress = !show.stress ? null : new Chart(ctxStress, {
      type: 'line',
      data: {
        labels: moodDates.length > 0 ? moodDates : ['Chưa có'],
        datasets: [
          {
            label: AppState.language === 'vi' ? 'Căng thẳng (1-5)' : 'Stress (1-5)',
            data: stressVals.length > 0 ? stressVals : [0],
            borderColor: cssVar('--mind', '#6E5FCF'),
            backgroundColor: cssVar('--mind', '#6E5FCF'),
            cubicInterpolationMode: 'monotone'
          },
          {
            label: AppState.language === 'vi' ? 'Động lực (1-5)' : 'Motivation (1-5)',
            data: motVals.length > 0 ? motVals : [0],
            borderColor: cssVar('--body', '#2B8A5E'),
            backgroundColor: cssVar('--body', '#2B8A5E'),
            cubicInterpolationMode: 'monotone'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 1, max: 5 } }
      }
    });

    // Filter button handlers
    document.getElementById('btnApplyStatsFilter').onclick = () => {
      const s = document.getElementById('statsStartDate').value;
      const e = document.getElementById('statsEndDate').value;
      if (!s || !e) {
        showToast(L('Vui lòng chọn cả ngày bắt đầu và kết thúc', 'Please choose both a start and end date'), 'error');
        return;
      }
      loadStatistics(s, e);
    };

    document.getElementById('btnResetStatsFilter').onclick = () => {
      document.getElementById('statsStartDate').value = '';
      document.getElementById('statsEndDate').value = '';
      loadStatistics();
    };
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadWeeklyReport() {
  try {
    const res = await apiRequest('/api/reports/weekly');
    const rep = res.report;
    const none = L('chưa có dữ liệu', 'no data yet');
    const noData = !rep.totalTasks && rep.avgSleep === null && rep.avgStress === null;
    const summaryText = noData ? L('Chưa có gì để tổng hợp. Thêm vài công việc và điểm danh mỗi ngày, báo cáo sẽ tự hiện ở đây.', 'Nothing to summarise yet. Add a few tasks and check in daily; your report will appear here.') : `
      "${rep.message}"<br/><br/>
      • <strong>${t('completedTasks')}:</strong> ${rep.completedTasks} / ${rep.totalTasks} (${rep.completionRate}%)<br/>
      • <strong>${AppState.language === 'vi' ? 'Giấc ngủ trung bình' : 'Average sleep'}:</strong> ${rep.avgSleep === null ? none : `${rep.avgSleep} ${L('giờ/ngày', 'hours/day')}`}<br/>
      • <strong>${AppState.language === 'vi' ? 'Ngày có tâm trạng tích cực' : 'Positive mood days'}:</strong> ${rep.positiveMoodDays} / 7 ${AppState.language === 'vi' ? 'ngày' : 'days'}<br/>
      • <strong>${AppState.language === 'vi' ? 'Mức căng thẳng trung bình' : 'Average stress'}:</strong> ${rep.avgStress === null ? none : `${rep.avgStress} / 5`}<br/><br/>
      💡 <em>${rep.encouragement}</em>
    `;
    document.getElementById('weeklyReportSummaryText').innerHTML = summaryText;

    document.getElementById('btnRefreshWeeklyReport').onclick = () => {
      loadWeeklyReport();
      showToast(AppState.language === 'vi' ? 'Đã làm mới báo cáo.' : 'Report refreshed.');
    };
  } catch (e) {}
}

// ==========================================
// 8. MULTI-MODE AI WELLNESS ASSISTANT
// ==========================================
function bindAiChat() {
  const drawer = document.getElementById('aiChatDrawer');
  const openBtn = document.getElementById('openAiDrawerBtn');
  const closeBtn = document.getElementById('closeAiDrawerBtn');
  const form = document.getElementById('aiChatForm');
  const input = document.getElementById('aiChatInput');
  const msgArea = document.getElementById('aiChatMessages');

  openBtn.addEventListener('click', () => { drawer.classList.toggle('active'); });
  closeBtn.addEventListener('click', () => { drawer.classList.remove('active'); });

  // Mode buttons
  document.querySelectorAll('#aiModeTabs .ai-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#aiModeTabs .ai-mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      AppState.aiMode = btn.getAttribute('data-ai-mode');
      
      const prompts = {
        schedule: AppState.language === 'vi' ? 'Hãy phân tích lịch trình hôm nay và đề xuất giờ nghỉ giúp tôi.' : 'Analyze my schedule today and suggest breaks.',
        wellness: AppState.language === 'vi' ? 'Gợi ý bài tập thở và cách giảm căng thẳng hiệu quả.' : 'Suggest breathing exercises and mindful relaxation tips.',
        insight: AppState.language === 'vi' ? 'Tổng hợp góc nhìn sức khỏe từ dữ liệu tuần qua của tôi.' : 'Summarize personal health insights from my recent logs.'
      };
      input.value = prompts[AppState.aiMode] || '';
    });
  });

  // Nút "+ Mục tiêu mới": mở phiếu có sẵn lựa chọn (vẫn có thể nhắn tự do)
  document.getElementById('aiNewGoalBtn')?.addEventListener('click', () => {
    if (typeof ChatForms === 'undefined') return;
    appendChatBubble('assistant', GOAL_FORM_LEAD());
    ChatForms.showInDrawer('goal', { lead: false });
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const userMsg = input.value.trim();
    if (!userMsg) return;
    input.value = '';
    const area = document.getElementById('aiChatMessages');
    const openGoal = area && area.querySelector('.chat-msg.has-form[data-form="goal"]');
    // Đang mở phiếu mục tiêu mà người dùng gõ luôn câu trả lời: dùng câu gõ, bỏ phiếu
    if (openGoal && !/\?\s*$/.test(userMsg)) {
      openGoal.remove();
      sendAiMessage(userMsg, { intent: 'goal_breakdown' });
      return;
    }
    const want = newGoalRequest(userMsg);
    // Chỉ nói "muốn tạo lịch / mục tiêu mới" mà chưa nói mục tiêu gì: hiện phiếu ngay, không cần chờ AI
    if (want && !want.goal && typeof ChatForms !== 'undefined') {
      appendChatBubble('user', userMsg);
      appendChatBubble('assistant', GOAL_FORM_LEAD());
      ChatForms.showInDrawer('goal', { lead: false });
      document.getElementById('aiChatDrawer')?.classList.add('active');
      return;
    }
    sendAiMessage(userMsg, { offerGoalForm: want });
  });
}

const GOAL_FORM_LEAD = () => L(
  'Bạn chọn nhanh ở phiếu dưới, chỗ nào không có thì tự điền vào ô. Hoặc cứ nhắn bình thường, ví dụ "học IELTS 6.5 trong 2 tháng, mỗi tối 45 phút".',
  'Pick from the form below and type anything that isn’t listed. Or just message me, e.g. "IELTS 6.5 in 2 months, 45 min every evening".'
);

/**
 * Câu nhắn có phải "tạo / thêm lịch trình, mục tiêu, kế hoạch mới" không.
 * Trả về null nếu không; { goal } là phần mục tiêu đã nói (rỗng nếu chưa nói).
 */
function newGoalRequest(text) {
  const t = String(text || '').trim();
  if (t.length > 160 || /\?\s*$/.test(t)) return null;
  const re = /(?:(?:tôi|mình|em|tớ|tui)\s+)?(?:muốn|cần|giúp(?:\s+(?:tôi|mình|em))?|hãy)?\s*(?:tạo|thêm|lập|lên|làm|đặt|xây dựng|create|add|make|set|plan)\s+(?:(?:một|1|cái|a|new)\s+){0,2}(?:lịch trình|lịch|kế hoạch|mục tiêu|schedule|plan|goal)(?:\s+(?:mới|new))?/i;
  const m = t.match(re);
  if (!m) return null;
  const goal = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length))
    .replace(/^[\s,.:;-]*(?:cho|để|về|for|to)?\s*/i, '')
    .replace(/(?:\s+(?:giúp|cho)\s+(?:tôi|mình|em)|\s+(?:nhé|nha|nhá|đi|với|please)|[.!,\s])+$/i, '')
    .trim();
  return { goal: goal.length >= 3 ? goal : '' };
}

/**
 * Gửi tin nhắn cho trợ lý AI (từ ô chat hoặc từ các nút: check-in, gián đoạn, chia nhỏ mục tiêu...).
 * intent: daily_adjust | disruption | goal_breakdown | allocate_free_time | behind_schedule
 */
let aiBusy = false;
async function sendAiMessage(userMsg, { intent = null, offerGoalForm = null } = {}) {
  const drawer = document.getElementById('aiChatDrawer');
  const msgArea = document.getElementById('aiChatMessages');
  drawer.classList.add('active');
  if (aiBusy) {
    showToast(L('Trợ lý đang trả lời tin trước, chờ chút nhé.', 'The assistant is still replying.'), 'error');
    return;
  }
  aiBusy = true;
  guestNudge('ai');
  appendChatBubble('user', userMsg);
  const thinking = L('LifeCare AI đang suy nghĩ', 'LifeCare AI is thinking');
  const loadingBubble = appendChatBubble('assistant', thinking);
  loadingBubble.classList.add('thinking');

  // Câu trả lời hiện dần: base = chữ của các lượt trước (AI có thể gọi công cụ giữa chừng), cur = lượt đang viết
  let base = '', cur = '', frame = 0;
  const paint = () => {
    frame = 0;
    const text = [base, cur.trim()].filter(Boolean).join('\n\n');
    if (!text) return;
    loadingBubble.classList.remove('thinking');
    loadingBubble.classList.add('streaming');
    setChatBubbleText(loadingBubble, text);
    msgArea.scrollTop = msgArea.scrollHeight;
  };
  const onEvent = e => {
    if (e.type === 'turn') cur = '';
    else if (e.type === 'delta') { cur += e.text || ''; if (!frame) frame = requestAnimationFrame(paint); }
    else if (e.type === 'turn_end') { if (cur.trim()) base = [base, cur.trim()].filter(Boolean).join('\n\n'); cur = ''; }
    else if (e.type === 'reset') { base = ''; cur = ''; loadingBubble.classList.add('thinking'); loadingBubble.classList.remove('streaming'); setChatBubbleText(loadingBubble, thinking); }
  };

  try {
    const res = await apiRequest('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({
        message: userMsg, mode: AppState.aiMode, language: AppState.language, intent, stream: true,
        conversation_id: typeof AiSessions !== 'undefined' ? AiSessions.currentId() : null
      }),
      onEvent
    });
    if (frame) cancelAnimationFrame(frame);

    loadingBubble.remove();
    const replyBubble = appendChatBubble('assistant', res.reply);
    if (typeof AiSessions !== 'undefined') AiSessions.onReply(res);

    // AI cần giờ giấc / thói quen / mục tiêu: hiện phiếu ngay trong khung chat thay vì bắt người dùng gõ
    if (res.form && typeof ChatForms !== 'undefined') ChatForms.showInDrawer(res.form, { lead: false });
    // Người dùng muốn tạo mục tiêu / lịch mới nhưng AI chưa xếp được việc nào: kèm phiếu điền nhanh (đã điền sẵn mục tiêu)
    else if (offerGoalForm && res.type !== 'error' && !(res.tasksChanged && Object.values(res.tasksChanged).some(Boolean)) && typeof ChatForms !== 'undefined') {
      ChatForms.showInDrawer('goal', { lead: L('Hoặc điền nhanh ở đây:', 'Or fill this in quickly:'), values: { goal: offerGoalForm.goal } });
    }

    // Mục tiêu không thực tế: gợi ý mục tiêu vừa sức, bấm là gửi lại
    if (res.goalCheck && res.goalCheck.suggestions && res.goalCheck.suggestions.length) {
      const wrap = document.createElement('div');
      wrap.className = 'cf-suggest ai-goal-suggest';
      res.goalCheck.suggestions.forEach(sg => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cf-chip';
        b.textContent = sg;
        b.addEventListener('click', () => { wrap.remove(); sendAiMessage(sg, { intent }); });
        wrap.appendChild(b);
      });
      const other = document.createElement('button');
      other.type = 'button';
      other.className = 'cf-chip';
      other.textContent = L('Điền mục tiêu khác', 'Enter another goal');
      other.addEventListener('click', () => { wrap.remove(); ChatForms.showInDrawer('goal'); });
      wrap.appendChild(other);
      msgArea.appendChild(wrap);
      msgArea.scrollTop = msgArea.scrollHeight;
    }

    // Lỗi tạm thời (VD hết hạn mức Groq trong phút này): cho bấm "Thử lại" với đúng câu hỏi cũ.
    if (res.type === 'error' && res.retryable) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-secondary small ai-retry-btn';
      retryBtn.textContent = L('↻ Thử lại', '↻ Retry');
      retryBtn.addEventListener('click', () => {
        retryBtn.disabled = true;
        replyBubble.remove();
        retryBtn.remove();
        msgArea.querySelectorAll('.chat-msg.user').forEach((b, i, all) => { if (i === all.length - 1) b.remove(); });
        sendAiMessage(userMsg, { intent });
      });
      msgArea.appendChild(retryBtn);
      msgArea.scrollTop = msgArea.scrollHeight;
    }

    // Trợ lý AI đã tự thay đổi dữ liệu: báo và tải lại màn hình đang mở.
    const c = res.tasksChanged;
    if (c && Object.values(c).some(Boolean)) {
      const parts = [];
      if (c.added) parts.push(L(`thêm ${c.added} việc`, `${c.added} added`));
      if (c.updated) parts.push(L(`sửa ${c.updated} việc`, `${c.updated} updated`));
      if (c.deleted) parts.push(L(`xoá ${c.deleted} việc`, `${c.deleted} deleted`));
      if (c.goals) parts.push(L('cập nhật mục tiêu', 'goals updated'));
      if (c.progress) parts.push(L('ghi tiến độ', 'progress logged'));
      if (c.disruptions) parts.push(L('ghi gián đoạn', 'disruption saved'));
      showToast(L('Đã cập nhật: ', 'Updated: ') + parts.join(', '));
      refreshActiveView();
      refreshReminderTasks();
    }

    if (res.suggestedTasks && res.suggestedTasks.length > 0) {
      const suggestionDiv = document.createElement('div');
      suggestionDiv.style.padding = '8px 12px';
      suggestionDiv.style.fontSize = '0.8rem';
      suggestionDiv.style.background = 'var(--primary-light)';
      suggestionDiv.style.borderRadius = 'var(--radius-sm)';
      suggestionDiv.style.marginTop = '6px';
      suggestionDiv.innerHTML = `
        <strong>${t('addAiTaskBtn')}:</strong> "${escapeHTML(res.suggestedTasks[0].title)}"
        <br/><button class="btn btn-primary" style="font-size: 0.72rem; padding: 4px 8px; margin-top: 4px;">+ Thêm vào Lịch</button>
      `;
      suggestionDiv.querySelector('button').addEventListener('click', () => addAiSuggestedTask(res.suggestedTasks[0]));
      msgArea.appendChild(suggestionDiv);
      msgArea.scrollTop = msgArea.scrollHeight;
    }
  } catch (err) {
    loadingBubble.classList.remove('thinking', 'streaming');
    loadingBubble.innerText = L('Lỗi kết nối: ', 'Connection error: ') + err.message;
  } finally {
    aiBusy = false;
  }
}

/** Tải lại màn hình đang mở sau khi dữ liệu thay đổi. */
function refreshActiveView() {
  const v = AppState.activeView;
  if (v === 'dashboard') loadDashboard();
  else if (v === 'planner') loadPlanner();
  else if (v === 'routine') loadRoutine({ silent: true });
  else if (v === 'goals') loadGoals();
}

/** Đọc stream SSE ("data: {...}"); gọi onEvent cho từng sự kiện, trả về sự kiện "done". */
async function readEventStream(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let done = null;
  const handle = block => {
    const line = block.split('\n').find(l => l.startsWith('data:'));
    if (!line) return;
    let ev;
    try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { return; }
    if (ev.type === 'done') done = ev;
    else { try { onEvent(ev); } catch (e) { /* lỗi hiển thị không làm hỏng việc đọc */ } }
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); }
  }
  if (buf.trim()) handle(buf);
  if (!done) throw Object.assign(new Error(L('Mất kết nối khi đang nhận câu trả lời.', 'Connection lost while receiving the reply.')), { status: 0 });
  return done;
}

/** Chữ thuần: chặn mọi HTML, chỉ đổi **đậm** và xuống dòng. */
function setChatBubbleText(bubble, text) {
  const safe = String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  bubble.innerHTML = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>');
}

function appendChatBubble(role, text) {
  const msgArea = document.getElementById('aiChatMessages');
  const bubble = document.createElement('div');
  bubble.className = `chat-msg ${role}`;
  setChatBubbleText(bubble, text);
  msgArea.appendChild(bubble);
  msgArea.scrollTop = msgArea.scrollHeight;
  return bubble;
}

// ---------- Lời chào trong khung chat theo ngữ cảnh hôm nay + nút gợi ý nhanh
// Dữ liệu lấy từ /api/insights/today (cùng nguồn với thẻ "Trợ lý AI" ở trang Hôm nay).
const chatHours = min => String(Math.round(min / 6) / 10).replace('.', ',');

/** Chọn chế độ chat (Lịch Trình / Thư Giãn / Góc Nhìn) mà không điền sẵn câu mẫu vào ô nhập. */
function setAiMode(mode) {
  AppState.aiMode = mode;
  document.querySelectorAll('#aiModeTabs .ai-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.aiMode === mode));
}

function chatGreetingText(x) {
  const low = ['light', 'rest'].includes(x.mode);
  const feel = [];
  if (x.energy) feel.push(x.energy >= 4 ? L('năng lượng tốt', 'good energy') : x.energy <= 2 ? L('năng lượng thấp', 'low energy') : L('năng lượng vừa', 'moderate energy'));
  if (x.stress) feel.push(x.stress <= 2 ? L('ít căng thẳng', 'low stress') : x.stress >= 4 ? L('căng thẳng cao', 'high stress') : L('căng thẳng vừa', 'some stress'));
  const feelText = feel.length ? ` (${feel.join(', ')})` : '';
  const g = x.goal;
  const opt = x.options && x.options[0];
  let state;
  if (x.score === null) state = L('Chào bạn! Hôm nay bạn chưa điểm danh nên mình chưa biết sức bạn thế nào.', 'Hi! You haven’t checked in today, so I don’t know how you feel yet.');
  else if (low) state = L(`Chào bạn! Hôm nay điểm Thân & tâm của bạn chỉ ở mức ${x.score}/100${feelText}, nên làm nhẹ và ưu tiên hồi phục.`, `Hi! Your body & mind score today is only ${x.score}/100${feelText}, so take it easy and recover first.`);
  else if (x.mode === 'deep') state = L(`Chào bạn! Hôm nay điểm Thân & tâm của bạn đang ở mức ${x.score}/100${feelText}, rất hợp để làm việc sâu.`, `Hi! Your body & mind score today is ${x.score}/100${feelText}: great for deep work.`);
  else state = L(`Chào bạn! Hôm nay điểm Thân & tâm của bạn ở mức ${x.score}/100${feelText}, hợp với các phiên làm việc ngắn khoảng 1 giờ.`, `Hi! Your body & mind score today is ${x.score}/100${feelText}: good for short sessions of about an hour.`);
  const goalText = g ? L(` ${low ? 'Trong khi đó' : 'Tuy nhiên'}, mục tiêu **${g.title}** vẫn còn ${chatHours(g.unscheduled_minutes)} giờ chưa xếp lịch.`, ` ${low ? 'Meanwhile' : 'However'}, the goal **${g.title}** still has ${chatHours(g.unscheduled_minutes)} h unscheduled.`) : '';
  let ask;
  if (low) ask = L('Bạn muốn mình tối ưu lịch nhẹ hơn, kiểm tra nhịp sức khoẻ, hay hướng dẫn thư giãn 5 phút?', 'Shall I lighten your schedule, check your health rhythm, or guide a 5-minute relaxation?');
  else if (g && opt) {
    const slot = `${opt.creates[0].start_time}–${opt.creates[0].end_time}`;
    ask = L(`Bạn muốn mình xếp ngay một phiên tập trung (${slot}), chia nhỏ số giờ còn lại theo tuần, hay kiểm tra nhịp sức khoẻ hiện tại?`, `Shall I book a focus session now (${slot}), spread the remaining hours over the week, or check your current health rhythm?`);
  } else if (g) ask = L('Bạn muốn mình chia nhỏ số giờ còn lại theo tuần, hay kiểm tra nhịp sức khoẻ hiện tại?', 'Shall I spread the remaining hours over the week, or check your current health rhythm?');
  else ask = L('Bạn muốn mình kiểm tra nhịp sức khoẻ hôm nay, hay gợi ý một quãng nghỉ ngắn?', 'Shall I check your health rhythm today, or suggest a short break?');
  return `${state}${goalText}\n\n${ask}`;
}

/** Thẻ đề xuất ngay trong khung chat, có nút áp dụng 1 chạm (cùng dữ liệu với thẻ Trợ lý AI). */
function showChatPlanCard(x) {
  const msgArea = document.getElementById('aiChatMessages');
  let idx = 0;
  const card = document.createElement('div');
  card.className = 'chat-msg assistant chat-plan-card';
  const paint = () => {
    const opt = x.options[idx];
    card.innerHTML = `<p>${escapeHTML(opt.proposal)}</p><ul class="ai-insight-list"></ul><div class="btn-row"></div>`;
    renderPlanList(card.querySelector('ul'), opt.moves.length ? { creates: opt.creates, moves: opt.moves } : {});
    const row = card.querySelector('.btn-row');
    row.append(insightButton(`✓ ${opt.apply_label}`, 'btn btn-primary small', async e => {
      e.currentTarget.disabled = true;
      const res = await applyAiPlan({ creates: opt.creates, moves: opt.moves.map(m => ({ task_id: m.task_id, to: m.to })) });
      if (!res) { e.currentTarget.disabled = false; return; }
      row.innerHTML = '';
      const done = document.createElement('span');
      done.className = 'chat-plan-done';
      done.textContent = L('✓ Đã cập nhật lịch.', '✓ Schedule updated.');
      row.append(done, insightButton(L('Hoàn tác', 'Undo'), 'btn btn-ghost small', async () => {
        await undoAiPlan(res.undo);
        row.innerHTML = '';
        refreshAfterPlanChange();
      }));
      AppState.lastInsight = null;
      refreshAfterPlanChange();
    }));
    if (x.options.length > 1) row.append(insightButton(L('Khung giờ khác', 'Another time'), 'btn btn-secondary small', () => { idx = (idx + 1) % x.options.length; paint(); }));
  };
  paint();
  msgArea.appendChild(card);
  msgArea.scrollTop = msgArea.scrollHeight;
}

async function renderChatGreeting() {
  const area = document.getElementById('aiChatMessages');
  const hasUserMsg = () => !!area.querySelector('.chat-msg.user');
  if (!area || hasUserMsg() || !AppState.user) return;
  let x = AppState.lastInsight;
  if (!x || x.day !== todayLocal()) {
    try { x = { ...(await apiRequest('/api/insights/today')).insight, day: todayLocal() }; AppState.lastInsight = x; }
    catch (e) { return; } // không tải được: giữ lời chào chung
  }
  if (hasUserMsg()) return; // người dùng vừa gửi tin trong lúc chờ
  area.innerHTML = '';
  appendChatBubble('assistant', chatGreetingText(x));

  const g = x.goal;
  const low = ['light', 'rest'].includes(x.mode);
  const opt = x.options && x.options[0];
  const chips = [];
  if (opt) {
    const minutes = opt.creates.filter(c => c.goal_id).reduce((s, c) => s + (hmToMin(c.end_time) - hmToMin(c.start_time)), 0);
    const label = low ? L('Tối ưu lịch nhẹ hơn', 'Lighten my schedule')
      : L(`Xếp ${chatHours(minutes)}h cho "${g.title}" ${opt.creates[0].date === todayLocal() ? 'hôm nay' : 'ngày mai'}`, `Book ${chatHours(minutes)}h for "${g.title}" ${opt.creates[0].date === todayLocal() ? 'today' : 'tomorrow'}`);
    chips.push({ label, run: () => { setAiMode('schedule'); appendChatBubble('user', label); showChatPlanCard(x); } });
  }
  if (g) {
    const label = L(`Chia đều ${chatHours(g.unscheduled_minutes)}h theo tuần`, `Spread ${chatHours(g.unscheduled_minutes)}h over the week`);
    chips.push({ label, run: () => { setAiMode('schedule'); sendAiMessage(L(
      `Chia đều ${chatHours(g.unscheduled_minutes)} giờ còn thiếu của mục tiêu "${g.title}" (id: ${g.id}) thành các phiên nhỏ hợp lý trước hạn${g.deadline ? ` ${g.deadline.split('-').reverse().join('/')}` : ''}, tránh quá tải.${low ? ' Hôm nay mình đang mệt, mỗi phiên tối đa 45 phút.' : ''}`,
      `Spread the remaining ${chatHours(g.unscheduled_minutes)} h of the goal "${g.title}" (id: ${g.id}) into sensible sessions before the deadline${g.deadline ? ` ${g.deadline}` : ''}, without overloading me.${low ? ' I’m tired today, so at most 45 minutes per session.' : ''}`
    ), { intent: 'allocate_free_time' }); } });
  }
  chips.push({ label: L('Kiểm tra nhịp sức khoẻ & mục tiêu', 'Check health rhythm & goals'), run: () => { setAiMode('insight'); sendAiMessage(L(
    `Phân tích tương quan giữa điểm Thân & tâm hôm nay${x.score !== null ? ` (${x.score}/100)` : ''}, giấc ngủ, căng thẳng và áp lực${g ? ` của mục tiêu "${g.title}" (còn ${chatHours(g.unscheduled_minutes)} giờ chưa xếp)` : ' các mục tiêu'}. Chỉ ra điểm nghẽn và một việc nên làm ngay.`,
    `Analyse how today’s body & mind score${x.score !== null ? ` (${x.score}/100)` : ''}, sleep and stress relate to the pressure${g ? ` of the goal "${g.title}" (${chatHours(g.unscheduled_minutes)} h unscheduled)` : ' of my goals'}. Point out the bottleneck and one thing to do now.`)); } });
  chips.push({ label: L('Nghỉ & thư giãn nhanh (5 phút)', 'Quick 5-minute break'), run: () => { setAiMode('wellness'); sendAiMessage(L(
    'Hướng dẫn mình một bài thở và giãn cơ 5 phút ngay bây giờ, chia thành từng bước ngắn có thời gian cho mỗi bước.',
    'Guide me through a 5-minute breathing and stretching break right now, in short timed steps.')); } });

  const wrap = document.createElement('div');
  wrap.className = 'cf-suggest chat-quick-chips';
  chips.forEach(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cf-chip';
    b.textContent = c.label;
    b.addEventListener('click', () => { wrap.remove(); c.run(); });
    wrap.appendChild(b);
  });
  area.appendChild(wrap);
}

window.addAiSuggestedTask = async function(task) {
  try {
    await apiRequest('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: task.title,
        description: task.description || 'Generated by LifeCare AI',
        category: task.category || 'Rest',
        priority: task.priority || 'medium',
        date: todayLocal(),
        start_time: '14:30',
        end_time: '14:45'
      })
    });
    showToast(AppState.language === 'vi' ? 'Đã thêm việc gợi ý vào lịch!' : 'Suggested task added to planner!');
    loadPlanner();
    if (AppState.activeView === 'dashboard') loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ==========================================
// 9. SETTINGS & PRIVACY CONTROLLER
// ==========================================
function bindSettings() {
  document.getElementById('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const full_name = document.getElementById('profFullName').value;
      const dob = document.getElementById('profDob').value;
      const gender = document.getElementById('profGender').value;
      const personal_goals = document.getElementById('profGoals').value;

      const res = await apiRequest('/api/user/profile', {
        method: 'PUT',
        body: JSON.stringify({ full_name, dob, gender, personal_goals })
      });

      AppState.user = res.user;
      updateUserUI();
      showToast(AppState.language === 'vi' ? 'Đã cập nhật hồ sơ.' : 'Profile updated.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const current_password = document.getElementById('curPassword').value;
      const new_password = document.getElementById('newPassword').value;

      await apiRequest('/api/user/password', {
        method: 'PUT',
        body: JSON.stringify({ current_password, new_password })
      });

      document.getElementById('curPassword').value = '';
      document.getElementById('newPassword').value = '';
      showToast(AppState.language === 'vi' ? 'Mật khẩu đã được thay đổi an toàn.' : 'Password updated securely.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const remind_water = document.getElementById('setRemindWater').checked;
      const remind_break = document.getElementById('setRemindBreak').checked;
      const remind_health = document.getElementById('setRemindHealth').checked;
      const remind_mood = document.getElementById('setRemindMood').checked;
      const remind_tasks = document.getElementById('setRemindTasks').checked;
      const quiet_hours_start = document.getElementById('setQuietStart').value;
      const quiet_hours_end = document.getElementById('setQuietEnd').value;
      const language = document.getElementById('setLanguage').value;

      await apiRequest('/api/user/settings', {
        method: 'PUT',
        body: JSON.stringify({
          remind_water,
          remind_cheer: document.getElementById('setRemindCheer').checked,
          remind_break,
          remind_health,
          remind_mood,
          remind_tasks,
          quiet_hours_start,
          quiet_hours_end,
          language,
          remind_overdue: document.getElementById('setRemindOverdue').checked
        })
      });
      loadReminderSettings();

      applyLanguage(language);
      showToast(AppState.language === 'vi' ? 'Đã lưu tùy chọn thói quen.' : 'Preferences saved.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Tải file bằng mã đăng nhập (app không dùng cookie nên không mở thẳng đường dẫn được)
  const download = async (url, fallbackName, btn) => {
    btn.disabled = true;
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${AppState.token}`, 'X-Timezone': USER_TZ } });
      if (!res.ok) throw new Error(res.status === 401 ? L('Phiên đăng nhập đã hết, hãy đăng nhập lại.', 'Your session expired; please sign in again.') : `HTTP ${res.status}`);
      const blob = await res.blob();
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || fallbackName;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (err) {
      showToast(L('Không tải được: ', 'Download failed: ') + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  };
  document.getElementById('btnExportData').addEventListener('click', e => { download('/api/user/export', 'lifecare-data.json', e.currentTarget); guestNudge('export'); });
  document.getElementById('btnExportChats')?.addEventListener('click', e => { download(`/api/ai/export?format=txt&language=${AppState.language}`, 'lifecare-chat.txt', e.currentTarget); guestNudge('export'); });

  document.getElementById('btnClearHealthHistory').addEventListener('click', async () => {
    if (confirm(AppState.language === 'vi' ? 'Bạn có chắc chắn muốn xóa toàn bộ lịch sử sức khỏe và tâm trạng?' : 'Clear all health and mood logs?')) {
      try {
        await apiRequest('/api/user/clear-health', { method: 'POST' });
        showToast(AppState.language === 'vi' ? 'Đã xóa dữ liệu thành công.' : 'History cleared.');
        loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  document.getElementById('btnDeleteAccount').addEventListener('click', async () => {
    const confirmation = prompt(AppState.language === 'vi' ? 'Nhập chữ "DELETE" để xác nhận xóa vĩnh viễn tài khoản:' : 'Type "DELETE" to confirm permanent deletion:');
    if (confirmation === 'DELETE') {
      try {
        await apiRequest('/api/user/account', { method: 'DELETE' });
        alert(AppState.language === 'vi' ? 'Tài khoản của bạn đã được xóa hoàn toàn.' : 'Account deleted permanently.');
        localStorage.clear();
        location.reload();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Bảng 🔔: chọn việc cần nhắc hôm nay + âm báo (vẽ trong planning-ui.js)
  const notifModal = document.getElementById('notifModal');
  document.getElementById('notifBellBtn').addEventListener('click', () => {
    notifModal.classList.add('active');
  });

  document.getElementById('notifModalClose').addEventListener('click', () => {
    notifModal.classList.remove('active');
  });
}

async function loadSettings() {
  if (typeof PushUI !== 'undefined') PushUI.refresh();
  if (AppState.user) {
    document.getElementById('profFullName').value = AppState.user.full_name || '';
    document.getElementById('profEmail').value = AppState.user.email || '';
    document.getElementById('profDob').value = AppState.user.dob || '';
    document.getElementById('profGender').value = AppState.user.gender || '';
    document.getElementById('profGoals').value = AppState.user.personal_goals || '';
  }

  try {
    const res = await apiRequest('/api/user/settings');
    const s = res.settings;
    if (s) {
      document.getElementById('setRemindWater').checked = !!s.remind_water;
      document.getElementById('setRemindCheer').checked = s.remind_cheer !== 0;
      document.getElementById('setRemindBreak').checked = !!s.remind_break;
      document.getElementById('setRemindHealth').checked = !!s.remind_health;
      document.getElementById('setRemindMood').checked = !!s.remind_mood;
      document.getElementById('setRemindTasks').checked = !!s.remind_tasks;
      if (s.quiet_hours_start) document.getElementById('setQuietStart').value = s.quiet_hours_start;
      if (s.quiet_hours_end) document.getElementById('setQuietEnd').value = s.quiet_hours_end;
      if (s.language) document.getElementById('setLanguage').value = s.language;
      document.getElementById('setRemindOverdue').checked = s.remind_overdue !== 0;
    }
  } catch (e) {}
  loadPsychForm(); // planning-ui.js
  updateNotifPermissionText();
}

// Utility: XSS prevention
function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
