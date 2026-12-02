/**
 * Phiên chat của trợ lý AI (✨): tạo phiên mới, mở lại, đổi tên, xoá, tìm kiếm theo tiêu đề / nội dung,
 * và xem / xoá những điều AI ghi nhớ về người dùng (dùng chung cho mọi phiên).
 * Phiên đang mở được nhớ trên máy (localStorage) theo tài khoản, mở lại app vẫn ở đúng phiên đó.
 */
const AiSessions = (() => {
  let currentId = null;
  let currentTitle = '';
  let restoredFor = null;
  let searchTimer = null;

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const storeKey = () => `lc.aiConv.${(AppState.user && AppState.user.id) || 'anon'}`;
  const remember = id => { try { id ? localStorage.setItem(storeKey(), id) : localStorage.removeItem(storeKey()); } catch (e) { /* bỏ qua */ } };
  const saved = () => { try { return localStorage.getItem(storeKey()); } catch (e) { return null; } };

  function fmtWhen(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    return sameDay
      ? d.toLocaleTimeString(AppState.language === 'en' ? 'en-GB' : 'vi-VN', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(AppState.language === 'en' ? 'en-GB' : 'vi-VN', { day: '2-digit', month: '2-digit' });
  }

  function setTitle(title) {
    currentTitle = title || '';
    const el = $('aiConvTitle');
    if (el) { el.textContent = currentTitle || L('Cuộc trò chuyện mới', 'New chat'); el.title = el.textContent; }
  }

  function welcome() {
    const area = $('aiChatMessages');
    area.innerHTML = '';
    appendChatBubble('assistant', t('aiWelcome'));
    greet();
  }
  /** Khung chat chưa có tin nhắn nào của người dùng: thay lời chào chung bằng lời chào theo ngữ cảnh hôm nay (app.js). */
  const greet = () => { if (typeof renderChatGreeting === 'function') renderChatGreeting(); };

  /** Bắt đầu phiên mới: khung chat trống, phiên chỉ được tạo trên máy chủ khi gửi câu đầu tiên. */
  function newChat() {
    currentId = null;
    remember(null);
    setTitle('');
    welcome();
    closePanel();
    $('aiChatInput')?.focus();
  }

  async function open(id) {
    try {
      const r = await apiRequest(`/api/ai/messages?conversation_id=${encodeURIComponent(id)}`);
      currentId = r.conversation.id;
      remember(currentId);
      setTitle(r.conversation.title);
      const area = $('aiChatMessages');
      area.innerHTML = '';
      if (!r.messages.length) { appendChatBubble('assistant', t('aiWelcome')); greet(); }
      r.messages.forEach(m => appendChatBubble(m.role === 'user' ? 'user' : 'assistant', m.message));
      closePanel();
    } catch (e) {
      if (id === currentId) newChat();
      showToast(L('Không mở được phiên chat này.', 'Could not open this chat.'), 'error');
    }
  }

  /** Lần đầu mở khung chat: quay lại phiên đang dở (nếu có). */
  async function restore() {
    if (restoredFor === storeKey()) return;
    restoredFor = storeKey();
    const id = saved();
    if (id) await open(id); else setTitle('');
  }

  /** Sau mỗi câu trả lời: máy chủ cho biết tin nhắn thuộc phiên nào (phiên mới được tạo ở câu đầu). */
  function onReply(res) {
    if (res && res.conversation && res.conversation.id) {
      currentId = res.conversation.id;
      remember(currentId);
      setTitle(res.conversation.title);
    }
    if (res && res.memoryChanged && !$('aiSessionsPanel').hidden) loadMemories();
  }

  // ------------------------------------------------------------ bảng danh sách phiên
  function openPanel() {
    const p = $('aiSessionsPanel');
    const head = document.querySelector('#aiChatDrawer .ai-header');
    if (head) p.style.top = `${head.offsetHeight}px`; // phủ phần dưới tiêu đề
    p.hidden = false;
    $('aiSessionSearch').value = '';
    loadList('');
    loadMemories();
    $('aiSessionSearch').focus();
  }
  function closePanel() { const p = $('aiSessionsPanel'); if (p) p.hidden = true; }

  async function loadList(q) {
    const list = $('aiSessionList');
    list.innerHTML = `<p class="ai-sess-empty">${esc(L('Đang tải…', 'Loading…'))}</p>`;
    let items = [];
    try { items = (await apiRequest(`/api/ai/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`)).conversations || []; }
    catch (e) { list.innerHTML = `<p class="ai-sess-empty">${esc(L('Không tải được danh sách.', 'Could not load chats.'))}</p>`; return; }
    if ($('aiSessionSearch').value.trim() !== q) return; // đã gõ tiếp
    if (!items.length) {
      list.innerHTML = `<p class="ai-sess-empty">${esc(q ? L('Không tìm thấy phiên nào khớp.', 'No chats match.') : L('Chưa có phiên chat nào.', 'No chats yet.'))}</p>`;
      return;
    }
    list.innerHTML = items.map(c => `
      <div class="ai-sess-item${c.id === currentId ? ' active' : ''}" data-id="${esc(c.id)}">
        <button type="button" class="ai-sess-open" data-open="${esc(c.id)}">
          <span class="ai-sess-title">${esc(c.title)}</span>
          <span class="ai-sess-meta">${esc(fmtWhen(c.updated_at))}${c.message_count ? ` · ${c.message_count} ${esc(L('tin', 'msgs'))}` : ''}</span>
          ${c.snippet || c.preview ? `<span class="ai-sess-preview">${esc(c.snippet || c.preview)}</span>` : ''}
        </button>
        <button type="button" class="ai-sess-act" data-rename="${esc(c.id)}" title="${esc(L('Đổi tên', 'Rename'))}" aria-label="${esc(L('Đổi tên', 'Rename'))}">✎</button>
        <button type="button" class="ai-sess-act danger" data-delete="${esc(c.id)}" title="${esc(L('Xoá', 'Delete'))}" aria-label="${esc(L('Xoá phiên chat', 'Delete chat'))}">🗑</button>
      </div>`).join('');
    list.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => open(b.dataset.open)));
    list.querySelectorAll('[data-rename]').forEach(b => b.addEventListener('click', () => rename(b.dataset.rename, items.find(c => c.id === b.dataset.rename))));
    list.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', () => remove(b.dataset.delete, items.find(c => c.id === b.dataset.delete))));
  }

  async function rename(id, item) {
    const title = prompt(L('Tên mới cho phiên chat:', 'New name for this chat:'), item ? item.title : '');
    if (title == null || !title.trim()) return;
    try {
      const r = await apiRequest(`/api/ai/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ title }) });
      if (id === currentId) setTitle(r.title);
      loadList($('aiSessionSearch').value.trim());
    } catch (e) { showToast(e.message || L('Không đổi tên được.', 'Rename failed.'), 'error'); }
  }

  async function remove(id, item) {
    if (!confirm(L(`Xoá phiên "${item ? item.title : ''}"? Tin nhắn trong phiên sẽ mất, điều AI đã ghi nhớ vẫn giữ.`, `Delete "${item ? item.title : ''}"? Its messages are removed; what the AI remembers is kept.`))) return;
    try {
      await apiRequest(`/api/ai/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (id === currentId) { newChat(); openPanel(); return; }
      loadList($('aiSessionSearch').value.trim());
    } catch (e) { showToast(e.message || L('Không xoá được.', 'Delete failed.'), 'error'); }
  }

  // ------------------------------------------------------------ điều AI ghi nhớ
  async function loadMemories() {
    const box = $('aiMemoryList');
    let mems = [];
    try { mems = (await apiRequest('/api/ai/memory')).memories || []; } catch (e) { box.innerHTML = ''; return; }
    renderMemories(mems);
  }
  function renderMemories(mems) {
    $('aiMemoryCount').textContent = mems.length ? `(${mems.length})` : '';
    $('aiMemoryClear').hidden = !mems.length;
    $('aiMemoryList').innerHTML = mems.length
      ? mems.map(m => `<li><span>${esc(m.fact)}</span><button type="button" class="ai-sess-act danger" data-forget="${esc(m.id)}" aria-label="${esc(L('Quên điều này', 'Forget this'))}" title="${esc(L('Quên điều này', 'Forget this'))}">✕</button></li>`).join('')
      : `<li class="ai-sess-empty">${esc(L('Chưa nhớ gì. Khi bạn kể (VD: "mình thi THPT ngày 26/6"), AI sẽ nhớ và dùng ở mọi phiên chat.', 'Nothing yet. Tell the AI something lasting (e.g. "my exam is on 26 June") and it will use it in every chat.'))}</li>`;
    $('aiMemoryList').querySelectorAll('[data-forget]').forEach(b => b.addEventListener('click', async () => {
      try { renderMemories((await apiRequest(`/api/ai/memory/${encodeURIComponent(b.dataset.forget)}`, { method: 'DELETE' })).memories || []); }
      catch (e) { showToast(L('Không xoá được.', 'Delete failed.'), 'error'); }
    }));
  }

  function bind() {
    if (!$('aiSessionsPanel')) return;
    $('aiSessionsBtn').addEventListener('click', () => ($('aiSessionsPanel').hidden ? openPanel() : closePanel()));
    $('aiNewChatBtn').addEventListener('click', newChat);
    $('aiSessionsClose').addEventListener('click', closePanel);
    $('aiSessionNew').addEventListener('click', newChat);
    $('aiSessionSearch').addEventListener('input', e => {
      clearTimeout(searchTimer);
      const q = e.target.value.trim();
      searchTimer = setTimeout(() => loadList(q), 250);
    });
    $('aiSessionsPanel').addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
    $('aiMemoryClear').addEventListener('click', async () => {
      if (!confirm(L('Xoá hết những điều AI đang nhớ về bạn?', 'Make the AI forget everything it remembers about you?'))) return;
      try { renderMemories((await apiRequest('/api/ai/memory', { method: 'DELETE' })).memories || []); }
      catch (e) { showToast(L('Không xoá được.', 'Delete failed.'), 'error'); }
    });
    // Mở khung chat lần đầu (bấm bong bóng hoặc nút khác): nạp lại phiên đang dở
    new MutationObserver(() => {
      if ($('aiChatDrawer').classList.contains('active') && AppState.user) restore().then(greet);
    }).observe($('aiChatDrawer'), { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('DOMContentLoaded', bind);

  return { currentId: () => currentId, onReply, newChat, restore, open };
})();
