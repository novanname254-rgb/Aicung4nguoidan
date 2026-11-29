/**
 * Phiên chat của trợ lý AI (✨) và những điều AI ghi nhớ về người dùng.
 *
 * - ai_conversations: mỗi phiên một dòng (tiêu đề = câu hỏi đầu tiên, người dùng đổi được).
 * - ai_chats.conversation_id: tin nhắn thuộc phiên nào. Tin nhắn cũ (trước khi có phiên) được gom
 *   vào một phiên "Trò chuyện trước đây" ở lần đầu mở danh sách.
 *   Màn hình "Tạo lịch trình" ghi tin nhắn với conversation_id = 'create' (không hiện trong danh sách).
 * - ai_memories: điều người dùng đã kể (tên gọi, trường, ngày thi, sở thích...). Dùng chung cho MỌI phiên,
 *   nên mở phiên mới AI vẫn biết. Người dùng xem và xoá được.
 */
const crypto = require('node:crypto');

const CREATE_CONV = 'create';
const MAX_MEMORIES = 40;
const MEMORY_CHARS = 200;
const TITLE_CHARS = 60;

const nowIso = () => new Date().toISOString();

/** Bỏ dấu, chữ thường: tìm "on thi" vẫn thấy "Ôn thi". */
function fold(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

function titleFrom(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > TITLE_CHARS ? t.slice(0, TITLE_CHARS - 1).trimEnd() + '…' : t || 'Cuộc trò chuyện mới';
}

/** Gom tin nhắn chưa thuộc phiên nào (dữ liệu cũ) vào một phiên. */
async function adoptLegacy(db, userId) {
  const range = await db.prepare('SELECT MIN(created_at) AS first, MAX(created_at) AS last, COUNT(*) AS n FROM ai_chats WHERE user_id = ? AND conversation_id IS NULL').get(userId);
  if (!range || !range.n) return;
  const id = 'conv_' + crypto.randomUUID();
  await db.prepare('INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, userId, 'Trò chuyện trước đây', range.first, range.last);
  await db.prepare('UPDATE ai_chats SET conversation_id = ? WHERE user_id = ? AND conversation_id IS NULL').run(id, userId);
}

async function getConversation(db, userId, id) {
  if (typeof id !== 'string' || !id || id === CREATE_CONV) return null;
  return db.prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id = ? AND user_id = ?').get(id, userId);
}

async function createConversation(db, userId, title) {
  const id = 'conv_' + crypto.randomUUID();
  const now = nowIso();
  await db.prepare('INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, userId, titleFrom(title), now, now);
  return { id, title: titleFrom(title), created_at: now, updated_at: now };
}

const touchConversation = (db, userId, id) =>
  db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ? AND user_id = ?').run(nowIso(), id, userId);

async function renameConversation(db, userId, id, title) {
  const t = titleFrom(title);
  await db.prepare('UPDATE ai_conversations SET title = ? WHERE id = ? AND user_id = ?').run(t, id, userId);
  return t;
}

async function deleteConversation(db, userId, id) {
  await db.prepare('DELETE FROM ai_chats WHERE user_id = ? AND conversation_id = ?').run(userId, id);
  await db.prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?').run(id, userId);
}

/**
 * Danh sách phiên, mới nhất trước. q: tìm trong tiêu đề và nội dung tin nhắn (không phân biệt dấu / hoa thường);
 * phiên khớp nội dung kèm một đoạn trích quanh chỗ khớp.
 */
async function listConversations(db, userId, q = '') {
  await adoptLegacy(db, userId);
  const convs = await db.prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200').all(userId);
  const msgs = await db.prepare(`SELECT conversation_id, role, message, created_at FROM ai_chats
    WHERE user_id = ? AND conversation_id IS NOT NULL AND conversation_id != ? ORDER BY created_at ASC`).all(userId, CREATE_CONV);
  const byConv = new Map();
  for (const m of msgs) {
    if (!byConv.has(m.conversation_id)) byConv.set(m.conversation_id, []);
    byConv.get(m.conversation_id).push(m);
  }
  const needle = fold(q).trim();
  const out = [];
  for (const c of convs) {
    const list = byConv.get(c.id) || [];
    const last = list[list.length - 1];
    const item = { ...c, message_count: list.length, preview: last ? String(last.message).replace(/\s+/g, ' ').slice(0, 90) : '' };
    if (needle) {
      if (fold(c.title).includes(needle)) { out.push(item); continue; }
      const hit = list.find(m => fold(m.message).includes(needle));
      if (!hit) continue;
      const text = String(hit.message).replace(/\s+/g, ' ');
      const at = fold(text).indexOf(needle); // bỏ dấu không đổi độ dài với tiếng Việt dựng sẵn (NFC)
      const from = Math.max(0, at - 30);
      item.snippet = (from ? '…' : '') + text.slice(from, at + needle.length + 50) + (at + needle.length + 50 < text.length ? '…' : '');
    }
    out.push(item);
  }
  return out;
}

async function listMessages(db, userId, conversationId, limit = 200) {
  const rows = await db.prepare(`SELECT id, role, message, created_at FROM ai_chats
    WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT ?`).all(userId, conversationId, limit);
  return rows.reverse();
}

// ------------------------------------------------------------ ghi nhớ
const listMemories = (db, userId) =>
  db.prepare('SELECT id, fact, created_at, updated_at FROM ai_memories WHERE user_id = ? ORDER BY created_at ASC').all(userId);

/** Thêm (hoặc sửa, nếu có id) một điều cần nhớ. Trả về chuỗi kết quả cho model. */
async function saveMemory(db, userId, { fact, id } = {}) {
  const text = String(fact || '').replace(/\s+/g, ' ').trim().slice(0, MEMORY_CHARS);
  if (text.length < 3) return { error: 'Error: fact is empty.' };
  if (/mật khẩu|password|otp|số thẻ|card number|cvv/i.test(text)) return { error: 'Error: never store passwords, codes or card numbers.' };
  const now = nowIso();
  if (id) {
    const r = await db.prepare('UPDATE ai_memories SET fact = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(text, now, id, userId);
    if (!r || r.changes === 0) return { error: `Error: no memory with id ${id}.` };
    return { id, updated: true };
  }
  const existing = await listMemories(db, userId);
  if (existing.some(m => fold(m.fact) === fold(text))) return { id: existing.find(m => fold(m.fact) === fold(text)).id, duplicate: true };
  if (existing.length >= MAX_MEMORIES) return { error: `Error: memory is full (${MAX_MEMORIES}). Update or forget an old fact first.` };
  const newId = 'mem_' + crypto.randomUUID().slice(0, 8);
  await db.prepare('INSERT INTO ai_memories (id, user_id, fact, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(newId, userId, text, now, now);
  return { id: newId, created: true };
}

async function deleteMemory(db, userId, id) {
  if (id) await db.prepare('DELETE FROM ai_memories WHERE id = ? AND user_id = ?').run(id, userId);
  else await db.prepare('DELETE FROM ai_memories WHERE user_id = ?').run(userId);
}

/** Phần thêm vào <app_state>: điều đã nhớ + các phiên gần đây khác (để AI nối thông tin giữa các phiên). */
async function memoryContext(db, userId, currentConversationId, { titles = true } = {}) {
  const mems = await listMemories(db, userId);
  const lines = [`memory (facts the user shared in earlier chats; id|fact):\n${mems.map(m => `${m.id}|${m.fact}`).join('\n') || 'none'}`];
  if (titles) {
    const others = await db.prepare(`SELECT id, title, updated_at FROM ai_conversations
      WHERE user_id = ? AND id != ? ORDER BY updated_at DESC LIMIT 5`).all(userId, currentConversationId || '');
    lines.push(`other recent chats (title, last active):\n${others.map(c => `"${c.title}" ${String(c.updated_at).slice(0, 10)}`).join('\n') || 'none'}`);
  }
  return lines.join('\n');
}

/** Toàn bộ lịch sử chat để tải về: các phiên (cả tin nhắn ở màn hình "Tạo lịch trình"), cũ nhất trước. */
async function exportChats(db, userId) {
  await adoptLegacy(db, userId);
  const convs = await db.prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE user_id = ? ORDER BY created_at ASC').all(userId);
  const msgs = await db.prepare('SELECT conversation_id, role, message, created_at FROM ai_chats WHERE user_id = ? ORDER BY created_at ASC').all(userId);
  const by = new Map();
  msgs.forEach(m => { const k = m.conversation_id || ''; if (!by.has(k)) by.set(k, []); by.get(k).push({ role: m.role, message: m.message, created_at: m.created_at }); });
  const out = convs.map(c => ({ title: c.title, created_at: c.created_at, updated_at: c.updated_at, messages: by.get(c.id) || [] }));
  const studio = by.get(CREATE_CONV);
  if (studio && studio.length) out.push({ title: 'Tạo lịch trình', created_at: studio[0].created_at, updated_at: studio[studio.length - 1].created_at, messages: studio });
  return out;
}

/** Bản chữ dễ đọc của lịch sử chat. */
function chatsToText(chats, { name = '', language = 'vi', tz = 'Asia/Ho_Chi_Minh' } = {}) {
  const en = language === 'en';
  let f;
  try { f = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  catch { f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  const fmt = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : f.format(d); }; // giờ địa phương, VD 2026-11-29 22:03
  const lines = [en ? `LifeCare – AI chat history${name ? ` of ${name}` : ''}` : `LifeCare – Lịch sử chat với trợ lý AI${name ? ` của ${name}` : ''}`,
    `${en ? 'Exported' : 'Xuất lúc'}: ${fmt(new Date().toISOString())}`, ''];
  for (const c of chats) {
    lines.push('='.repeat(60), `${c.title}  (${fmt(c.created_at)})`, '='.repeat(60));
    for (const m of c.messages) lines.push(`[${fmt(m.created_at)}] ${m.role === 'user' ? (en ? 'You' : 'Bạn') : 'AI'}:`, m.message, '');
    lines.push('');
  }
  if (!chats.length) lines.push(en ? '(No chats yet.)' : '(Chưa có cuộc trò chuyện nào.)');
  return lines.join('\n');
}

module.exports = {
  exportChats, chatsToText,
  CREATE_CONV, fold, titleFrom, getConversation, createConversation, touchConversation, renameConversation,
  deleteConversation, listConversations, listMessages, listMemories, saveMemory, deleteMemory, memoryContext
};
