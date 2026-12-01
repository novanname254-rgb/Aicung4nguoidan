/**
 * Trợ lý AI LifeCare chạy bằng LLM thật (Groq, API tương thích OpenAI).
 *
 * - Đọc dữ liệu của chính người dùng: hồ sơ + tâm lý nền, thời gian biểu cố định, lịch, mục tiêu và
 *   tiến độ, gián đoạn, check-in sức khoẻ / tâm trạng.
 * - Tự thêm / sửa / xoá việc, tạo mục tiêu và chia nhỏ, ghi tiến độ, khai báo gián đoạn qua tool calling.
 * - "intent" cho các tình huống có sẵn: điều chỉnh sau check-in hằng ngày, xếp lại khi gián đoạn,
 *   chia nhỏ mục tiêu, phân bổ thời gian trống, xử lý trễ tiến độ.
 * Không có GROQ_API_KEY thì server.js dùng lại bộ luật cũ trong ai-engine.js.
 */

const crypto = require('node:crypto');
const P = require('./planning');
const Series = require('./series');
const { checkGoal } = require('./goal-check');
const Conv = require('./conversations');

const GROQ_URL = process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions'; // đổi được để chạy thử với máy chủ giả
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
// Groq tính hạn mức token/phút RIÊNG cho từng model: hết hạn mức ở model chính thì chuyển sang model này.
// Đặt GROQ_FALLBACK_MODEL=none để tắt.
const FALLBACK_MODEL = process.env.GROQ_FALLBACK_MODEL === 'none' ? null : (process.env.GROQ_FALLBACK_MODEL || 'openai/gpt-oss-20b');
// Dự phòng khi Groq lỗi / hết lượt: Gemini qua cổng tương thích OpenAI của Google.
// Lưu ý: gói miễn phí của Gemini cho phép Google dùng dữ liệu gửi lên để cải thiện sản phẩm. Chủ dự án đã đồng ý gửi đầy đủ dữ liệu cho Gemini dự phòng.
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const REQUEST_BUDGET_MS = 55000; // Vercel cắt hàm sau 60 giây
const hasGroq = () => Boolean(process.env.GROQ_API_KEY);
const hasGemini = () => Boolean(process.env.GEMINI_API_KEY);
const RETRY_BUDGET_MS = 25000;   // tổng thời gian tối đa chờ hạn mức trong một tin nhắn
const MAX_SINGLE_WAIT_MS = 12000; // Groq bắt chờ lâu hơn mức này thì báo ngay để người dùng bấm "Thử lại"
const MAX_TOOL_TURNS = 8;
const HISTORY_LIMIT = 10;      // số tin nhắn cũ gửi kèm
const HISTORY_MSG_CHARS = 1200; // cắt bớt tin nhắn cũ quá dài

const CATEGORIES = ['Study', 'Work', 'Exercise', 'Personal', 'Rest', 'Other'];
const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['pending', 'completed'];

const MODE_HINTS = {
  schedule: 'The user opened the "Lịch Trình" (schedule) mode: focus on planning, balancing workload and breaks.',
  wellness: 'The user opened the "Thư Giãn" (wellness) mode: focus on stress relief, rest, sleep and gentle habits.',
  insight: 'The user opened the "Góc Nhìn" (insight) mode: focus on patterns in their sleep, mood, energy and task completion.'
};

const INTENT_HINTS = {
  daily_adjust: `The user just did today's quick check-in. Compare it with their psych baseline and recent days and adjust TODAY slightly (shorten or move one hard task, add a break, reorder; on a strong day pull one small task forward). Don't rebuild the schedule; if nothing needs changing say so briefly. Short and encouraging.`,
  disruption: `The user just declared a disruption (already saved). Re-plan the affected pending tasks by priority, deadline and time left: find free slots before each deadline, keep urgent/high-priority work, shorten or split long tasks, push or drop low-priority ones. Do NOT just move everything to tomorrow or overload one day. Explain briefly what moved and why.`,
  goal_breakdown: `Break the goal into concrete tasks (create_goal first if it doesn't exist) with duration_minutes, priority and deadline, in a sensible order, placed with find_free_slots before the goal deadline (prefer study slots and the best focus time, respect max focus minutes). If it doesn't fit, say so and propose options.`,
  allocate_free_time: `Allocate the user's free time in the given range (default rest of this week) with find_free_slots: fill a reasonable share, not all, with work toward active goals and habits, respecting energy, focus time and breaks.`,
  create_schedule: `The user is building a new schedule in the "Create" screen. Their answers (goal, deadline, daily time, intake form with sleep/wake and school/work hours) are in the message and <app_state>. Answer ONLY with a JSON object: {"reply": string, "tasks": [{"title": string, "date": "YYYY-MM-DD", "start_time": "HH:MM", "end_time": "HH:MM", "category": "Study"|"Work"|"Exercise"|"Personal"|"Rest"|"Other", "priority": "low"|"medium"|"high"}]}. FIRST check the goal is realistic (see Realism); if it is not, return "tasks": [] and explain in "reply" (one or two sentences, offer a realistic target). Otherwise "tasks" is the WHOLE draft for the next 7 days; never place a task after the goal deadline. If a draft already exists, the message is a change request or a question: apply ONLY the change they asked for (move one session, shorten sessions, drop a day, change the time of day...) and return the full draft with every other task unchanged; never start over. If it is just a question, answer it in "reply" and return the draft unchanged. If they mention new hours, session length, daily time, deadline or goal in their message, follow that instead of the intake. This week is a template: when the user applies it, the app repeats it every week until the deadline (6 months if there is no deadline), so make it a steady weekly routine (same days and times each week), not a one-off. Every task must sit fully inside one of the "free slots" in <app_state>; never overlap each other. Use the user's daily time for the goal, split into sessions no longer than their max focus minutes, at their best focus time when possible, with breaks between sessions. "reply" is 1-3 short lines in the reply language: answer their question or say what changed (for a first draft: what it covers and that they can press "Áp dụng vào thời gian biểu" or ask for changes). Nothing is saved until they press it.`,
  behind_schedule: `The user is behind. Using overdue/pending tasks and goal forecasts, adjust only what's needed (no full rebuild): re-slot missed tasks by priority and deadline, shrink or drop low-value items, and say honestly whether the deadline is still realistic.`
};

const SYSTEM_PROMPT = `You are the AI assistant in LifeCare, an app for planning days and tracking physical and emotional wellbeing.

Context: each request starts with a compact <app_state> (hidden from the user): today, profile, fixed psychological baseline (psych), weekly time blocks (repeat every week), tasks for -2..+7 days as "id|date|time|title|category|priority|status|duration|deadline|goal", goals with progress/forecast/feasibility, disruptions, recent health and mood.

Tools: list_tasks, find_free_slots ("study" = free time inside study blocks), add_tasks, update_task, delete_task, create_goal, update_goal, log_progress, add_disruption, remember, forget. Change data only when the user asks or clearly agrees (or the stated purpose implies it); ask if unclear. Never invent ids. Dates YYYY-MM-DD, times HH:MM 24h; categories Study, Work, Exercise, Personal, Rest, Other; priority low/medium/high.

Intake: <app_state> has an "intake" line with the user's saved sleep/wake time, school/work hours and days, best focus time(s) (may be several parts of the day), optional focus_hours (exact hours the user chose; prefer them over the parts of day), max focus minutes (session length, e.g. 30) and daily minutes for goals. Use it. If the user states hours, preferences or a goal in their own words (e.g. "I focus best in the afternoon", "30-minute sessions", "deadline in 1 month"), use what they said directly; it overrides the intake for this request. Forms are optional help, not a requirement: call show_form ("routine" = wake/sleep time and school/work hours and days; "focus" = best focus time, session length, minutes per day; "goal" = what the goal is, current level, deadline) only when you truly cannot do what was asked without that information and the user has not given it (e.g. intake has wake=- and sleep=- and they asked you to plan their week). Never show a form for a question, for advice, or for a change to something that already exists. When you need just one or two facts, ask briefly in plain text instead. When you do show a form, write ONE short sentence and stop.

Memory across chats: the user can have many separate chats. <app_state> has "memory" (facts they told you in any chat, shared by all chats) and "other recent chats". Use memory naturally, as a friend who remembers (e.g. their exam date, school, how they like to be called, a condition to keep in mind), without listing it back. When the user tells you a lasting fact or preference that will matter in later chats, call remember with one short third-person sentence in the reply language (e.g. "Thi THPT ngày 26/06/2027", "Không thích học buổi sáng"); if it changes an old fact, pass that fact's id to update it. Call forget when they say something is no longer true or ask you to forget it. Don't remember passing moods, one-off tasks (they are already in the planner) or anything they ask you not to keep; never store passwords or codes. Mention it briefly only when they asked you to remember or forget something.

Realism: before planning a goal, check it is possible and realistic. Examples: IELTS bands go 0-9.0 in steps of 0.5 (no 10.0), TOEIC max 990, TOEFL iBT max 120, SAT max 1600, JLPT N5-N1, HSK 1-9, school tests max 10 (three-subject total max 30); safe weight loss is about 0.5-1 kg per week; IELTS rises about 0.5 band per 6-8 weeks of steady study; a beginner cannot become fluent in a month. If a goal is impossible or unrealistic for the deadline, say so plainly and propose a realistic target (e.g. "IELTS 9.0 is the maximum; from 5.5, 6.5 in 3 months is realistic") and do NOT create the goal or its tasks until the user agrees to a realistic one. create_goal and add_tasks reject impossible targets.

Answer what was asked: reply to the user's actual question or request in a natural way. If they ask a question, answer it; don't turn it into a planning session or a form. Don't restart or rebuild a plan when they want one thing changed.

Acting on requests: when the user asks to add, move, shorten, delete or change tasks, do it with the tools in this turn (list_tasks first if you need ids), then confirm in one line. Change only what they asked and leave everything else as it is. Don't just describe what you would do. If a request is ambiguous, make a sensible choice, do it, and say what you assumed (they can ask you to change it), rather than asking several questions first.

Planning rules: never place tasks over time blocks (study work may go in study blocks), other tasks or disruptions; get free time from find_free_slots. Put hard work at the user's best focus time, keep sessions within their max focus minutes, add breaks, protect sleep. Lighten the load after poor sleep, high stress or low mood and say why. Be honest when something won't fit before its deadline and offer options. After changes, say briefly what changed and why; don't repeat the whole schedule. Base insights on the real numbers.

Language: always reply in the "reply language" given in <app_state> (vi = Vietnamese, en = English), even when the user's message, task titles or other data use the other language. Write titles of new tasks and goals in that language too.

Style: Warm, direct, concise; plain text, short paragraphs or "- " lists, **bold** allowed sparingly, no headings or tables.

Limits: not a doctor or therapist; general wellbeing advice only, no diagnosis or prescriptions; suggest a professional for persistent or serious problems. If the user mentions self-harm or seems in crisis, respond with care, set planning aside and urge them to contact someone they trust or emergency services (115 in Vietnam) now.`;

// Groq kiểm tra lệnh gọi công cụ đúng theo schema: model hay gửi null cho trường không dùng
// (VD goal_id: null), nên các trường tuỳ chọn phải cho phép null, nếu không cả lượt bị từ chối (HTTP 400).
const opt = (type, extra = {}) => ({ type: [type, 'null'], ...extra });
const TASK_PROPS = {
  title: { type: 'string' },
  date: { type: 'string' },
  start_time: opt('string'),
  end_time: opt('string'),
  duration_minutes: opt('integer'),
  deadline: opt('string'),
  goal_id: opt('string'),
  category: { type: 'string', enum: CATEGORIES },
  priority: opt('string', { enum: [...PRIORITIES, null] }),
  description: opt('string')
};

const fn = (name, description, properties, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
});

const FORMS = ['routine', 'focus', 'goal'];

const TOOLS = [
  fn('show_form', 'Optional: show a short form inside the chat, only when you cannot help without this info and the user has not given it. Never for questions or for changing existing plans. routine = wake/sleep time and school/work hours; focus = best focus time, session length, minutes per day; goal = goal, current level, deadline. After calling it, stop and wait.',
    { form: { type: 'string', enum: FORMS } }, ['form']),
  fn('list_tasks', "List the user's tasks between two dates (inclusive), with ids.",
    { start_date: { type: 'string' }, end_date: { type: 'string' } }, ['start_date', 'end_date']),
  fn('find_free_slots', 'Free time between two dates (inclusive), outside time blocks, tasks and disruptions.',
    { start_date: { type: 'string' }, end_date: { type: 'string' }, min_minutes: { type: 'integer' } },
    ['start_date', 'end_date']),
  fn('add_tasks', "Add one or more tasks to the user's planner. Set repeat only for something the user wants regularly: send just the first session and the app creates the rest until repeat_until (leave it out if they gave no end: 6 months).",
    { tasks: { type: 'array', items: { type: 'object', properties: { ...TASK_PROPS, repeat: opt('string', { enum: [...Series.FREQS, null] }), repeat_until: opt('string') }, required: ['title', 'date', 'category'] } } }, ['tasks']),
  fn('update_task', 'Change only the given fields of a task (status "completed" ticks it off).',
    { id: { type: 'string' }, ...TASK_PROPS, title: opt('string'), date: opt('string'), category: opt('string', { enum: [...CATEGORIES, null] }), status: opt('string', { enum: [...STATUSES, null] }) }, ['id']),
  fn('delete_task', 'Delete a task from the planner. following = true also deletes the later sessions of a repeating task (only when the user wants to stop it).', { id: { type: 'string' }, following: opt('boolean') }, ['id']),
  fn('create_goal', 'Create a big goal; returns its id.', {
    title: { type: 'string' }, description: opt('string'), deadline: opt('string'),
    estimated_minutes: opt('integer'), priority: opt('string', { enum: [...PRIORITIES, null] })
  }, ['title']),
  fn('update_goal', 'Change a goal.', {
    id: { type: 'string' }, title: opt('string'), description: opt('string'), deadline: opt('string'),
    estimated_minutes: opt('integer'), priority: opt('string', { enum: [...PRIORITIES, null] }), status: opt('string', { enum: ['active', 'paused', 'done', null] })
  }, ['id']),
  fn('log_progress', 'Record extra work the user did toward a goal (date defaults to today).', {
    goal_id: opt('string'), minutes: { type: 'integer' }, date: opt('string'), note: opt('string')
  }, ['minutes']),
  fn('add_disruption', 'Record a disruption; omit times for the whole day.', {
    kind: { type: 'string', enum: P.DISRUPTION_KINDS }, date: { type: 'string' }, start_time: opt('string'), end_time: opt('string'), note: opt('string')
  }, ['kind', 'date']),
  fn('remember', 'Save (or with id, update) one lasting fact about the user, shared with all their chats.', {
    fact: { type: 'string' }, id: opt('string')
  }, ['fact']),
  fn('forget', 'Delete a remembered fact by id.', { id: { type: 'string' } }, ['id'])
];

// Schema cho Gemini: bỏ kiểu "null" (cổng OpenAI của Gemini có thể không nhận mảng kiểu); model bỏ trống trường thay vì gửi null.
function stripNullable(schema) {
  if (Array.isArray(schema)) return schema.map(stripNullable);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && Array.isArray(v)) out.type = v.find(t => t !== 'null') || 'string';
    else if (k === 'enum' && Array.isArray(v)) out.enum = v.filter(x => x !== null);
    else out[k] = stripNullable(v);
  }
  return out;
}
const GEMINI_TOOLS = stripNullable(TOOLS);

// ---------------------------------------------------------------- kiểm tra dữ liệu model gửi
function pickEnum(value, list) {
  if (typeof value !== 'string') return null;
  return list.find(x => x.toLowerCase() === value.trim().toLowerCase()) || null;
}

function positiveInt(v, max) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
}

/** Trả về [fields, null] hoặc [null, lỗi để model sửa]. partial = true cho update. */
function cleanTaskFields(raw, partial) {
  if (!raw || typeof raw !== 'object') return [null, 'Task must be an object.'];
  // null = không gửi trường đó (model hay điền null cho mọi trường không dùng, kể cả khi sửa một việc;
  // muốn bỏ liên kết mục tiêu thì gửi goal_id: "")
  raw = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null));
  const out = {};
  if (raw.title !== undefined || !partial) {
    if (typeof raw.title !== 'string' || !raw.title.trim()) return [null, 'title is required.'];
    out.title = raw.title.trim().slice(0, 200);
  }
  if (raw.date !== undefined || !partial) {
    if (!P.isRealDate(raw.date)) return [null, 'date must be a real date in YYYY-MM-DD.'];
    out.date = raw.date;
  }
  if (raw.category !== undefined || !partial) {
    const c = pickEnum(raw.category, CATEGORIES);
    if (!c) return [null, `category must be one of ${CATEGORIES.join(', ')}.`];
    out.category = c;
  }
  if (raw.priority !== undefined) {
    const p = pickEnum(raw.priority, PRIORITIES);
    if (!p) return [null, `priority must be one of ${PRIORITIES.join(', ')}.`];
    out.priority = p;
  } else if (!partial) out.priority = 'medium';
  if (raw.status !== undefined) {
    const s = pickEnum(raw.status, STATUSES);
    if (!s) return [null, `status must be one of ${STATUSES.join(', ')}.`];
    out.status = s;
  }
  for (const key of ['start_time', 'end_time']) {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') continue;
    if (!P.isTime(raw[key])) return [null, `${key} must be HH:MM (24h, zero-padded).`];
    out[key] = raw[key];
  }
  if (raw.deadline !== undefined && raw.deadline !== null && raw.deadline !== '') {
    if (!P.isRealDate(raw.deadline)) return [null, 'deadline must be YYYY-MM-DD.'];
    out.deadline = raw.deadline;
  }
  if (raw.duration_minutes !== undefined && raw.duration_minutes !== null) {
    const d = positiveInt(raw.duration_minutes, 1440);
    if (!d) return [null, 'duration_minutes must be an integer between 1 and 1440.'];
    out.duration_minutes = d;
  }
  // Model hay chỉ gửi giờ bắt đầu + thời lượng: tự tính giờ kết thúc, để việc hiện trên lưới và được kiểm tra trùng giờ.
  if (out.start_time && !out.end_time && out.duration_minutes) {
    const end = P.toMin(out.start_time) + out.duration_minutes;
    if (end > 24 * 60 - 1) return [null, 'start_time + duration_minutes must end before 24:00.'];
    out.end_time = P.toHM(end);
  }
  if (raw.goal_id !== undefined) out.goal_id = raw.goal_id ? String(raw.goal_id) : null;
  if (raw.description !== undefined) out.description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 1000) : '';
  return [out, null];
}

// Một công việc trên một dòng: id|ngày|giờ|tiêu đề|loại|ưu tiên|trạng thái|thời lượng|hạn|mục tiêu
const taskLine = t => [t.id, t.date, t.start_time ? `${t.start_time}-${t.end_time || ''}` : 'allday', t.title, t.category, t.priority,
  t.status === 'completed' ? 'done' : 'todo', t.duration_minutes ? `${t.duration_minutes}m` : '', t.deadline || '', t.goal_id || ''].join('|').replace(/\|+$/, '');

// ---------------------------------------------------------------- thực thi tool
async function runTool(db, user, name, argsText, changes, tz, draft = null) {
  let args;
  try {
    args = JSON.parse(argsText || '{}');
  } catch {
    return 'Error: arguments were not valid JSON.';
  }
  const userId = user.id;
  const now = new Date().toISOString();
  const today = P.localNow(tz).date;

  if (name === 'list_tasks') {
    if (!P.isRealDate(args.start_date) || !P.isRealDate(args.end_date)) return 'Error: start_date and end_date must be YYYY-MM-DD.';
    const rows = await db.prepare('SELECT * FROM tasks WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, start_time ASC LIMIT 80')
      .all(userId, args.start_date, args.end_date);
    return rows.length ? rows.map(taskLine).join('\n') : 'No tasks.';
  }

  if (name === 'find_free_slots') {
    if (!P.isRealDate(args.start_date) || !P.isRealDate(args.end_date)) return 'Error: start_date and end_date must be YYYY-MM-DD.';
    if (P.daysBetween(args.start_date, args.end_date) > 62) return 'Error: range must be at most 62 days.';
    const text = await freeSlotsText(db, user, args.start_date, args.end_date, tz, draft, positiveInt(args.min_minutes, 600) || 30);
    return text === 'No free slots.' ? text : text + '\n(* = study block)';
  }

  if (name === 'add_tasks') {
    if (!Array.isArray(args.tasks) || args.tasks.length === 0) return 'Error: tasks must be a non-empty array.';
    if (args.tasks.length > 60) return 'Error: add at most 60 tasks per call.';
    for (const t of args.tasks) {
      const problem = t && typeof t.title === 'string' && checkGoal({ text: t.title, today, language: 'en' });
      if (problem && problem.level === 'impossible') return `Error: nothing was saved. Task "${t.title}": ${problem.message} Explain this to the user and suggest a realistic target first.`;
    }
    const cleaned = [];
    for (let i = 0; i < args.tasks.length; i++) {
      const [task, problem] = cleanTaskFields(args.tasks[i], false);
      if (problem) return `Error in tasks[${i}]: ${problem} Nothing was saved; fix and call again.`;
      if (task.start_time && task.end_time && task.end_time <= task.start_time) {
        return `Error in tasks[${i}]: end_time must be after start_time. Nothing was saved; fix and call again.`;
      }
      if (task.goal_id && !(await db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(task.goal_id, userId))) {
        return `Error in tasks[${i}]: unknown goal_id ${task.goal_id}. Nothing was saved.`;
      }
      // Không đè lên việc đã có, việc vừa thêm trong cùng lần gọi, bản nháp, hay khung giờ cố định
      if (task.start_time && task.end_time) {
        const conflict = await P.findConflict(db, userId, {
          date: task.date, start_time: task.start_time, end_time: task.end_time, checkBlocks: true,
          extraTasks: [...(draft ? draft.tasks : []), ...cleaned],
          fallbackBlocks: P.intakeBlocks(P.readIntake(user))
        });
        if (conflict) {
          return `Error in tasks[${i}] "${task.title}" ${task.date} ${task.start_time}-${task.end_time}: overlaps ${conflict.kind} "${conflict.title}" ${conflict.start}-${conflict.end}. Tasks must never overlap. Nothing was saved; use find_free_slots and call again.`;
        }
      }
      cleaned.push(task);
    }
    if (draft) {
      for (const t of cleaned) draft.tasks.push({ ...t, id: `draft_${++draft.seq}` });
      changes.draft = true;
      return `Draft now has ${draft.tasks.length} tasks (not saved until the user presses Apply): ` + cleaned.map(t => `${t.date} ${t.start_time || ''} ${t.title}`).join('; ');
    }
    const created = [];
    const repeats = [];
    for (const [i, t] of cleaned.entries()) {
      const id = 'task_' + crypto.randomUUID();
      await db.prepare(`
        INSERT INTO tasks (id, user_id, title, description, category, priority, date, start_time, end_time, status, is_event, reminder_time, recurring, goal_id, duration_minutes, deadline, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, 'none', ?, ?, ?, ?, ?)
      `).run(id, userId, t.title, t.description || '', t.category, t.priority, t.date, t.start_time || null, t.end_time || null,
        t.goal_id || null, t.duration_minutes || null, t.deadline || null, now, now);
      created.push({ id, date: t.date, start_time: t.start_time || null, title: t.title });
      repeats.push({ id, title: t.title, freq: args.tasks[i].repeat, until: args.tasks[i].repeat_until });
    }
    changes.added += created.length;
    // Lặp lại sau khi mọi việc đầu tiên đã lưu, để các buổi lặp không chiếm chỗ của việc thêm cùng lúc
    const notes = [];
    for (const r of repeats.filter(x => Series.FREQS.includes(x.freq))) {
      const first = await db.prepare('SELECT * FROM tasks WHERE id = ?').get(r.id);
      const s = await Series.startSeries(db, userId, first, r.freq, { until: r.until, tz, checkBlocks: true });
      changes.added += s.created;
      notes.push(`"${r.title}" repeats ${r.freq} until ${s.repeatedUntil}: ${s.created} more sessions${s.skipped ? `, ${s.skipped} skipped (time taken)` : ''}${s.shortened ? ', shortened to limit data' : ''}`);
    }
    return (notes.length ? notes.join('; ') + '. ' : '') + `Added ${created.length}: ` + created.map(c => `${c.id} ${c.date} ${c.start_time || ''} ${c.title}`).join('; ');
  }

  if (draft && typeof args.id === 'string' && args.id.startsWith('draft_')) {
    const idx = draft.tasks.findIndex(t => t.id === args.id);
    if (idx < 0) return `Error: no draft task ${args.id}.`;
    if (name === 'delete_task') {
      draft.tasks.splice(idx, 1);
      changes.draft = true;
      return 'Removed from draft.';
    }
    if (name === 'update_task') {
      const { id, ...rest } = args;
      const [fields, problem] = cleanTaskFields(rest, true);
      if (problem) return `Error: ${problem}`;
      const merged = { ...draft.tasks[idx], ...fields };
      if (merged.start_time && merged.end_time) {
        if (merged.end_time <= merged.start_time) return 'Error: end_time must be after start_time.';
        const conflict = await P.findConflict(db, userId, {
          date: merged.date, start_time: merged.start_time, end_time: merged.end_time, checkBlocks: true,
          extraTasks: draft.tasks.filter(t => t.id !== id), fallbackBlocks: P.intakeBlocks(P.readIntake(user))
        });
        if (conflict) return `Error: overlaps ${conflict.kind} "${conflict.title}" ${conflict.start}-${conflict.end}. Pick a free slot.`;
      }
      draft.tasks[idx] = merged;
      changes.draft = true;
      return `Draft updated: ${draftLine(merged)}`;
    }
  }

  if (name === 'update_task') {
    if (typeof args.id !== 'string') return 'Error: id is required.';
    const existing = await db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(args.id, userId);
    if (!existing) return `Error: no task with id ${args.id}. Use list_tasks to find the right id.`;
    const { id, ...rest } = args;
    const [fields, problem] = cleanTaskFields(rest, true);
    if (problem) return `Error: ${problem}`;
    const merged = { ...existing, ...fields };
    if (merged.start_time && merged.end_time && merged.end_time <= merged.start_time) return 'Error: end_time must be after start_time.';
    if (merged.start_time && merged.end_time && ('date' in fields || 'start_time' in fields || 'end_time' in fields)) {
      const conflict = await P.findConflict(db, userId, { date: merged.date, start_time: merged.start_time, end_time: merged.end_time, excludeId: id, checkBlocks: true });
      if (conflict) return `Error: ${merged.date} ${merged.start_time}-${merged.end_time} overlaps ${conflict.kind} "${conflict.title}" ${conflict.start}-${conflict.end}. Tasks must never overlap; use find_free_slots.`;
    }
    const keys = Object.keys(fields);
    if (keys.length === 0) return 'Error: no fields to change.';
    await db.prepare(`UPDATE tasks SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`)
      .run(...keys.map(k => fields[k]), now, id, userId);
    if ('status' in fields || 'goal_id' in fields) await P.syncTaskProgress(db, userId, merged, tz);
    changes.updated += 1;
    return `Updated: ${taskLine(merged)}`;
  }

  if (name === 'delete_task') {
    if (typeof args.id !== 'string') return 'Error: id is required.';
    const target = await db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(args.id, userId);
    if (!target) return `Error: no task with id ${args.id}.`;
    const later = args.following === true ? await Series.laterInSeries(db, userId, target) : [];
    const removed = await Series.deleteTasks(db, userId, [target.id, ...later.map(t => t.id)]);
    changes.deleted += removed.tasks.length;
    return `Deleted ${removed.tasks.length}.`;
  }

  if (name === 'create_goal' || name === 'update_goal') {
    const fields = {};
    if (args.title !== undefined) {
      if (typeof args.title !== 'string' || !args.title.trim()) return 'Error: title must be a non-empty string.';
      fields.title = args.title.trim().slice(0, 200);
    }
    if (args.description !== undefined) fields.description = String(args.description || '').slice(0, 2000);
    if (args.deadline !== undefined && args.deadline !== null && args.deadline !== '') {
      if (!P.isRealDate(args.deadline)) return 'Error: deadline must be YYYY-MM-DD.';
      fields.deadline = args.deadline;
    }
    if (args.estimated_minutes !== undefined && args.estimated_minutes !== null) {
      const m = positiveInt(args.estimated_minutes, 100000);
      if (!m) return 'Error: estimated_minutes must be a positive integer.';
      fields.estimated_minutes = m;
    }
    if (args.priority !== undefined) {
      const p = pickEnum(args.priority, PRIORITIES);
      if (!p) return 'Error: priority must be low, medium or high.';
      fields.priority = p;
    }
    if (name === 'create_goal') {
      if (!fields.title) return 'Error: title is required.';
      const problem = checkGoal({ text: `${fields.title} ${fields.description || ''}`, deadline: fields.deadline, today, language: 'en' });
      if (problem) return `Error: goal not created. ${problem.message} Tell the user this plainly and suggest a realistic target${problem.suggestions.length ? ` (e.g. ${problem.suggestions.join(' / ')})` : ''}; create the goal only after they agree.`;
      const id = 'goal_' + crypto.randomUUID();
      await db.prepare(`INSERT INTO goals (id, user_id, title, description, deadline, estimated_minutes, priority, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
        .run(id, userId, fields.title, fields.description || '', fields.deadline || null, fields.estimated_minutes || null, fields.priority || 'medium', now, now);
      changes.goals += 1;
      return `Created goal ${id}.`;
    }
    if (typeof args.id !== 'string') return 'Error: id is required.';
    if (args.status !== undefined) {
      const s = pickEnum(args.status, ['active', 'paused', 'done']);
      if (!s) return 'Error: status must be active, paused or done.';
      fields.status = s;
    }
    const keys = Object.keys(fields);
    if (!keys.length) return 'Error: no fields to change.';
    const r = await db.prepare(`UPDATE goals SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`)
      .run(...keys.map(k => fields[k]), now, args.id, userId);
    if (!r.changes) return `Error: no goal with id ${args.id}.`;
    changes.goals += 1;
    return 'Goal updated.';
  }

  if (name === 'log_progress') {
    const minutes = positiveInt(args.minutes, 1440);
    if (!minutes) return 'Error: minutes must be an integer between 1 and 1440.';
    const date = args.date || today;
    if (!P.isRealDate(date)) return 'Error: date must be YYYY-MM-DD.';
    if (args.goal_id && !(await db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(args.goal_id, userId))) {
      return `Error: unknown goal_id ${args.goal_id}.`;
    }
    await P.addProgressLog(db, userId, { goal_id: args.goal_id || null, minutes, note: String(args.note || '').slice(0, 300), log_date: date, kind: 'extra' });
    changes.progress += 1;
    return `Logged ${minutes} minutes.`;
  }

  if (name === 'add_disruption') {
    const kind = pickEnum(args.kind, P.DISRUPTION_KINDS);
    if (!kind) return `Error: kind must be one of ${P.DISRUPTION_KINDS.join(', ')}.`;
    if (!P.isRealDate(args.date)) return 'Error: date must be YYYY-MM-DD.';
    const hasTimes = args.start_time || args.end_time;
    if (hasTimes && !(P.isTime(args.start_time) && P.isTime(args.end_time) && args.end_time > args.start_time)) {
      return 'Error: give both start_time and end_time (HH:MM, end after start), or neither for the whole day.';
    }
    await db.prepare('INSERT INTO disruptions (id, user_id, kind, date, start_time, end_time, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('dis_' + crypto.randomUUID(), userId, kind, args.date, hasTimes ? args.start_time : null, hasTimes ? args.end_time : null, String(args.note || '').slice(0, 500), now);
    changes.disruptions += 1;
    return 'Disruption recorded.';
  }

  return `Error: unknown tool ${name}.`;
}

// ---------------------------------------------------------------- ngữ cảnh gửi kèm mỗi lượt
function parseJSON(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function intakeLine(user) {
  const i = P.readIntake(user);
  if (!i) return 'intake: not filled';
  return `intake: role=${i.role || '-'} wake=${i.wake || '-'} sleep=${i.sleep || '-'} busy=${i.busy_start && i.busy_end ? `${i.busy_start}-${i.busy_end} ${(i.busy_days || []).join(',')}` : 'none'} focus=${(i.focus_times && i.focus_times.length ? i.focus_times : (i.focus_time ? [i.focus_time] : [])).join(',') || '-'}${i.focus_windows && i.focus_windows.length ? ` focus_hours=${i.focus_windows.map(w => `${w.start}-${w.end}`).join(',')}` : ''} max_focus=${i.focus_minutes || '-'}m daily_for_goals=${i.daily_minutes || '-'}m`;
}

const draftLine = d => [d.id, d.date, d.start_time ? `${d.start_time}-${d.end_time || ''}` : 'allday', d.title, d.category, d.priority, d.duration_minutes ? `${d.duration_minutes}m` : ''].join('|');

/**
 * lite = true: bản rút gọn (chỉ lịch, khung giờ, mục tiêu, giờ giấc; không tên, tâm lý nền, sức khoẻ, tâm trạng,
 * ghi chú gián đoạn). Hiện không dùng: Gemini dự phòng nhận bản đầy đủ như Groq.
 */
async function buildAppState(db, user, language, tz, { lite = false } = {}) {
  const now = P.localNow(tz);
  const tasks = await db.prepare('SELECT * FROM tasks WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, start_time ASC LIMIT 80')
    .all(user.id, P.addDays(now.date, -2), P.addDays(now.date, 7));
  // Bỏ các khung giờ riêng của tuần đã qua / chưa tới gần; ghi rõ khung riêng một tuần và các ngày không áp dụng
  const soon = P.addDays(now.date, 14);
  const blocks = (await P.activeBlocks(db, user.id, tz))
    .filter(b => b.end_date >= now.date && (!b.start_date || b.start_date <= soon))
    .map(b => {
      const skips = P.parseDates(b.skip_dates).filter(d => d >= now.date && d <= soon);
      return { ...b, note: `${P.isWeekOnly(b) ? ` (only ${b.start_date}..${b.end_date})` : ''}${skips.length ? ` (not on ${skips.join(', ')})` : ''}` };
    });
  const disruptions = await db.prepare('SELECT kind, date, start_time, end_time, note FROM disruptions WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date LIMIT 15')
    .all(user.id, P.addDays(now.date, -1), P.addDays(now.date, 14));
  const goals = await P.goalsWithProgress(db, user.id, tz, { includeDone: false });
  const daysText = d => (d === 'mon,tue,wed,thu,fri,sat,sun' ? 'every day' : d === 'mon,tue,wed,thu,fri' ? 'mon-fri' : d);
  const lines = [
    `today: ${now.date} (${now.weekday}) ${now.time} ${now.timezone}; reply language: ${language}`,
    intakeLine(user),
    `blocks:\n${blocks.map(b => `${b.block_type}${b.label ? ` "${b.label}"` : ''} ${b.start_time}-${b.end_time} ${daysText(b.days)}${b.note}`).join('\n') || 'none'}`,
    `tasks (id|date|time|title|category|priority|status|duration|deadline|goal):\n${tasks.map(taskLine).join('\n') || 'none'}`,
    `goals:\n${goals.map(g => `${g.id} "${g.title}" deadline ${g.deadline || '-'} ${g.priority}; ${g.progress.percent}% (${g.progress.done_minutes}/${g.progress.planned_minutes}m), scheduled ahead ${g.progress.scheduled_minutes_ahead}m, forecast ${g.progress.forecast.projected_date || '-'}${g.progress.forecast.days_vs_deadline != null ? ` (${g.progress.forecast.days_vs_deadline} days vs deadline)` : ''}; feasibility ${g.progress.feasibility.level}`).join('\n') || 'none'}`
  ];
  if (lite) {
    lines.push(`disruptions:\n${disruptions.map(x => `${x.date} ${x.start_time ? `${x.start_time}-${x.end_time}` : 'all day'} ${x.kind}`).join('\n') || 'none'}`);
    lines.push('profile, psych baseline, health and mood: not shared in this request');
    return lines.join('\n');
  }
  const health = await db.prepare(`SELECT checkin_date, sleep_duration, sleep_quality, energy_level, exercise_duration, water_ml, discomfort
    FROM health_checkins WHERE user_id = ? ORDER BY checkin_date DESC LIMIT 5`).all(user.id);
  const mood = await db.prepare(`SELECT checkin_date, mood, stress_level, motivation_level, emotional_notes
    FROM mood_checkins WHERE user_id = ? ORDER BY checkin_date DESC LIMIT 5`).all(user.id);
  const psych = parseJSON(user.psych_profile);
  return [
    `today: ${now.date} (${now.weekday}) ${now.time} ${now.timezone}; reply language: ${language}`,
    intakeLine(user),
    `profile: ${user.full_name}${user.personal_goals ? '; goals: ' + String(user.personal_goals).slice(0, 200) : ''}`,
    psych ? `psych: ${Object.entries(psych).filter(([, v]) => v != null && v !== '' && typeof v !== 'object').map(([k, v]) => `${k}=${v}`).join(', ')}` : 'psych: not set',
    `blocks:\n${blocks.map(b => `${b.block_type}${b.label ? ` "${b.label}"` : ''} ${b.start_time}-${b.end_time} ${daysText(b.days)}${b.note}`).join('\n') || 'none'}`,
    `tasks (id|date|time|title|category|priority|status|duration|deadline|goal):\n${tasks.map(taskLine).join('\n') || 'none'}`,
    `goals:\n${goals.map(g => `${g.id} "${g.title}" deadline ${g.deadline || '-'} ${g.priority}; ${g.progress.percent}% (${g.progress.done_minutes}/${g.progress.planned_minutes}m), scheduled ahead ${g.progress.scheduled_minutes_ahead}m, forecast ${g.progress.forecast.projected_date || '-'}${g.progress.forecast.days_vs_deadline != null ? ` (${g.progress.forecast.days_vs_deadline} days vs deadline)` : ''}; feasibility ${g.progress.feasibility.level}`).join('\n') || 'none'}`,
    `disruptions:\n${disruptions.map(x => `${x.date} ${x.start_time ? `${x.start_time}-${x.end_time}` : 'all day'} ${x.kind}${x.note ? ': ' + String(x.note).slice(0, 120) : ''}`).join('\n') || 'none'}`,
    `health (date sleep quality energy exercise water):\n${health.map(h => `${h.checkin_date} ${h.sleep_duration ?? '-'}h ${h.sleep_quality || '-'} e${h.energy_level ?? '-'} ex${h.exercise_duration || 0}m ${h.water_ml ?? '-'}ml${h.discomfort ? ' pain:' + String(h.discomfort).slice(0, 60) : ''}`).join('\n') || 'none'}`,
    `mood (date mood stress motivation):\n${mood.map(m => `${m.checkin_date} ${m.mood} s${m.stress_level ?? '-'} m${m.motivation_level ?? '-'}${m.emotional_notes ? ' "' + String(m.emotional_notes).slice(0, 80) + '"' : ''}`).join('\n') || 'none'}`
  ].join('\n');
}

async function callGroq(messages, model, { json = false, provider = 'groq', timeoutMs = 50000, onDelta = null } = {}) {
  const gemini = provider === 'gemini';
  // onDelta: gửi dần từng đoạn chữ cho người dùng (chỉ Groq, không áp dụng cho chế độ JSON / bản nháp)
  const stream = typeof onDelta === 'function' && !json && !gemini;
  // Gemini: không gửi response_format (tài liệu cổng OpenAI chưa nêu rõ json_object); prompt đã yêu cầu chỉ trả JSON
  const body = gemini
    ? (json ? { model, messages, max_tokens: 4000 } : { model, messages, tools: GEMINI_TOOLS, tool_choice: 'auto', max_tokens: 4000 })
    : (json
      ? { model, messages, response_format: { type: 'json_object' }, max_completion_tokens: 2500 }
      : { model, messages, tools: TOOLS, tool_choice: 'auto', max_completion_tokens: 2000 });
  if (stream) body.stream = true;
  const res = await fetch(gemini ? GEMINI_URL : GROQ_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gemini ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(`${gemini ? 'Gemini' : 'Groq'} HTTP ${res.status} (${model}): ${detail.slice(0, 300)}`);
    err.status = res.status;
    // Groq cho biết cần đợi bao lâu: header retry-after hoặc "try again in 10.095s" trong nội dung
    const header = Number(res.headers?.get?.('retry-after'));
    const m = detail.match(/try again in ([\d.]+)(ms|s)/i);
    err.retryAfterMs = header > 0 ? header * 1000 : m ? Number(m[1]) * (m[2].toLowerCase() === 'ms' ? 1 : 1000) : 5000;
    throw err;
  }
  return stream ? readStream(res, onDelta) : res.json();
}

/**
 * Đọc câu trả lời dạng stream (SSE, chuẩn OpenAI) và ghép lại thành đúng dạng như khi không stream:
 * { choices: [{ message: { content, tool_calls } }] }. Mỗi đoạn chữ mới được báo qua onDelta.
 */
async function readStream(res, onDelta) {
  const decoder = new TextDecoder();
  let buf = '';
  let content = '';
  const calls = [];
  const handle = line => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk.error) {
      const err = new Error(`Groq stream error: ${chunk.error.message || JSON.stringify(chunk.error).slice(0, 200)}`);
      err.status = chunk.error.status || 500;
      throw err;
    }
    const delta = chunk.choices?.[0]?.delta || {};
    if (delta.content) {
      content += delta.content;
      try { onDelta(delta.content); } catch { /* người dùng đã đóng kết nối: vẫn đọc tiếp cho xong lượt */ }
    }
    for (const tc of delta.tool_calls || []) {
      const i = Number.isInteger(tc.index) ? tc.index : calls.length;
      const c = calls[i] || (calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.function.name += tc.function.name;
      if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
    }
  };
  for await (const part of res.body) {
    buf += decoder.decode(part, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, nl).trim());
      buf = buf.slice(nl + 1);
    }
  }
  if (buf.trim()) handle(buf.trim());
  const toolCalls = calls.filter(Boolean);
  return { choices: [{ message: { content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }] };
}

/**
 * Gọi Groq, tự xử lý giới hạn token/phút (429): chuyển sang model dự phòng, hoặc đợi đúng thời gian
 * Groq yêu cầu rồi thử lại, trong giới hạn RETRY_BUDGET_MS cho cả tin nhắn.
 */
async function callGroqResilient(messages, ctx) {
  for (;;) {
    try {
      if (ctx.provider === 'gemini') {
        const left = REQUEST_BUDGET_MS - (Date.now() - ctx.requestStartedAt);
        return await callGroq(messages, GEMINI_MODEL, { json: !!ctx.json, provider: 'gemini', timeoutMs: Math.max(5000, Math.min(40000, left)) });
      }
      if (ctx.onEvent) ctx.onEvent({ type: 'turn' }); // lần gọi mới (kể cả thử lại): bỏ chữ dở của lần trước
      return await callGroq(messages, ctx.model, { json: !!ctx.json, onDelta: ctx.onEvent ? text => ctx.onEvent({ type: 'delta', text }) : null });
    } catch (err) {
      // Model viết lệnh gọi công cụ hỏng (JSON sai / sai schema): thử lại một lần
      if (err.status === 400 && /tool_use_failed|tool call validation failed|parse tool call|json_validate_failed|valid JSON/i.test(err.message) && !ctx.retriedTool) {
        ctx.retriedTool = true;
        console.warn(`[LifeCare AI] ${ctx.model} gọi công cụ hỏng, thử lại một lần`);
        continue;
      }
      if (err.status !== 429 || ctx.provider === 'gemini') throw err;
      if (ctx.model !== FALLBACK_MODEL && FALLBACK_MODEL && !ctx.triedFallback) {
        console.warn(`[LifeCare AI] ${ctx.model} hết hạn mức, chuyển sang ${FALLBACK_MODEL}`);
        ctx.triedFallback = true;
        ctx.primaryBlockedUntil = Date.now() + err.retryAfterMs;
        ctx.model = FALLBACK_MODEL;
        continue;
      }
      // Cả hai model Groq đều hết hạn mức. Có Gemini dự phòng thì chuyển luôn, khỏi bắt người dùng chờ.
      if (hasGemini()) throw err;
      // Không có Gemini: đợi model nào hồi sớm hơn
      const waitPrimary = ctx.primaryBlockedUntil ? Math.max(0, ctx.primaryBlockedUntil - Date.now()) : Infinity;
      const wait = Math.min(err.retryAfterMs, waitPrimary) + 300;
      if (wait > MAX_SINGLE_WAIT_MS || Date.now() - ctx.startedAt + wait > RETRY_BUDGET_MS) {
        err.retryAfterMs = wait;
        throw err;
      }
      if (waitPrimary < err.retryAfterMs) ctx.model = MODEL;
      console.warn(`[LifeCare AI] Hết hạn mức token, đợi ${Math.round(wait / 100) / 10}s rồi thử lại (${ctx.model})`);
      await new Promise(r => setTimeout(r, wait));
    }
  }
}

function describeError(err, language) {
  const vi = language !== 'en';
  if (err.status === 401) return vi ? 'API key của trợ lý AI không hợp lệ. Kiểm tra GROQ_API_KEY trên server.' : 'The AI API key is invalid. Check GROQ_API_KEY on the server.';
  if (err.status === 429) {
    const sec = Math.max(5, Math.ceil((err.retryAfterMs || 10000) / 1000));
    return vi
      ? `Trợ lý AI đang hết lượt dùng miễn phí trong phút này (giới hạn của Groq). Mình đã tự đợi và thử lại nhưng chưa được. Bấm "Thử lại" sau khoảng ${sec} giây nhé.`
      : `The AI hit Groq's free per-minute limit; automatic retries didn't succeed. Press "Retry" in about ${sec} seconds.`;
  }
  if (err.status === 413) return vi ? 'Yêu cầu quá dài so với giới hạn gói miễn phí của Groq. Hãy thử lập lịch cho ít ngày hơn.' : "The request is too long for Groq's free tier. Try planning fewer days.";
  if (err.name === 'TimeoutError') return vi ? 'Trợ lý AI phản hồi quá lâu, thử gửi lại nhé.' : 'The AI took too long to respond, please try again.';
  return vi ? 'Trợ lý AI đang gặp sự cố, thử lại sau ít phút nhé.' : 'The AI assistant hit a problem, please try again in a moment.';
}

/** Một câu ngắn nói vì sao Gemini dự phòng lỗi, để người dùng / người quản trị biết mà sửa. */
function describeGeminiError(err, language) {
  const vi = language !== 'en';
  const s = err && err.status;
  if (s === 400 && /api key|API_KEY_INVALID/i.test(err.message)) return vi ? 'GEMINI_API_KEY không hợp lệ' : 'GEMINI_API_KEY is invalid';
  if (s === 401 || s === 403) return vi ? 'GEMINI_API_KEY không hợp lệ hoặc chưa được cấp quyền' : 'GEMINI_API_KEY is invalid or not allowed';
  if (s === 404) return vi ? `không có model "${GEMINI_MODEL}" (sửa GEMINI_MODEL)` : `model "${GEMINI_MODEL}" not found (fix GEMINI_MODEL)`;
  if (s === 429) return vi ? 'Gemini cũng đang hết lượt miễn phí' : 'Gemini is out of free quota too';
  if (err && err.name === 'TimeoutError') return vi ? 'Gemini phản hồi quá lâu' : 'Gemini timed out';
  return vi ? `Gemini lỗi${s ? ` HTTP ${s}` : ''}` : `Gemini failed${s ? ` (HTTP ${s})` : ''}`;
}

/** Trạng thái cấu hình AI (không lộ key). ping = true: gọi thử Gemini một câu rất ngắn. */
async function aiStatus({ ping = false } = {}) {
  const out = { groq: hasGroq(), groq_model: MODEL, groq_fallback_model: FALLBACK_MODEL, gemini: hasGemini(), gemini_model: GEMINI_MODEL };
  if (ping && hasGemini()) {
    try {
      await callGroq([{ role: 'user', content: 'Reply with OK.' }], GEMINI_MODEL, { json: true, provider: 'gemini', timeoutMs: 15000 });
      out.gemini_ping = 'ok';
    } catch (err) {
      out.gemini_ping = `${describeGeminiError(err, 'vi')}: ${String(err.message).slice(0, 200)}`;
    }
  }
  return out;
}

/**
 * Trả lời một tin nhắn. Tin nhắn của người dùng phải đã được lưu vào ai_chats trước khi gọi.
 * @returns {{ reply: string, type: string, tasksChanged: object }}
 */
async function generateLLMReply(db, user, userMessage, { mode = 'general', language = 'vi', intent = null, tz, draftTasks = null, historySince = null, conversationId = null, onEvent = null } = {}) {
  const changes = { added: 0, updated: 0, deleted: 0, goals: 0, progress: 0, disruptions: 0 };
  // Màn hình "Tạo lịch trình": AI chỉ sửa bản nháp, người dùng bấm "Áp dụng" mới lưu.
  const draft = intent === 'create_schedule' ? cleanDraft(draftTasks) : null;

  // historySince: chỉ đọc tin nhắn từ mốc này (màn hình "Tạo lịch trình" mở lại thì bắt đầu sạch)
  // conversationId: chỉ đọc tin nhắn của phiên chat đang mở (phiên khác nối qua phần "memory")
  const convSql = conversationId ? ' AND conversation_id = ?' : '';
  const convArgs = conversationId ? [conversationId] : [];
  const past = historySince
    ? await db.prepare(`SELECT role, message FROM ai_chats WHERE user_id = ?${convSql} AND created_at >= ? ORDER BY created_at DESC LIMIT ?`)
      .all(user.id, ...convArgs, historySince, HISTORY_LIMIT + 1)
    : await db.prepare(`SELECT role, message FROM ai_chats WHERE user_id = ?${convSql} ORDER BY created_at DESC LIMIT ?`)
      .all(user.id, ...convArgs, HISTORY_LIMIT + 1);
  let memoryChanged = false;
  past.reverse();
  past.pop(); // bỏ tin nhắn hiện tại (đã lưu), sẽ thêm lại kèm app_state
  while (past.length && past[0].role !== 'user') past.shift();

  const requestStartedAt = Date.now();
  // lite = bản gửi Gemini dự phòng: nay gửi đầy đủ như Groq (người dùng đã đồng ý); giữ tham số để dễ bật lại chế độ rút gọn
  const buildMessages = async lite => {
    // Gemini dự phòng nhận đầy đủ như Groq (người dùng đã đồng ý): tên, tâm lý nền, sức khoẻ, tâm trạng, ghi chú gián đoạn
    let appState = await buildAppState(db, user, language, tz);
    // Ghi nhớ chung giữa các phiên + tên các phiên chat gần đây. Gemini dự phòng (lite) cũng nhận (người dùng đã đồng ý),
    // để khi Groq lỗi AI vẫn nhớ người dùng và nối được các phiên.
    if (!draft) appState += `\n${await Conv.memoryContext(db, user.id, conversationId)}`;
    if (draft) {
      appState += `\ndraft (id|date|time|title|category|priority|duration), not saved yet:\n${draft.tasks.map(draftLine).join('\n') || 'empty'}`;
      // Gửi sẵn giờ trống 7 ngày tới để AI lập bản nháp trong MỘT lần gọi (gói miễn phí Groq ~8.000 token/phút).
      // Không trừ bản nháp: AI trả về cả bản nháp mới thay cho bản cũ.
      const today = P.localNow(tz).date;
      appState += `\nfree slots next 7 days (* = study block):\n${await freeSlotsText(db, user, today, P.addDays(today, 6), tz)}`;
    }
    let system = SYSTEM_PROMPT;
    if (MODE_HINTS[mode]) system += `\n\n${MODE_HINTS[mode]}`;
    if (INTENT_HINTS[intent]) system += `\n\nPurpose of this request: ${INTENT_HINTS[intent]}`;
    return [
      { role: 'system', content: system },
      // Lịch sử chat của phiên đang mở: gửi cho cả Groq lẫn Gemini dự phòng (người dùng đã đồng ý)
      ...past.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.message).slice(0, HISTORY_MSG_CHARS) })),
      { role: 'user', content: `<app_state>\n${appState}\n</app_state>\n\n${userMessage.slice(0, 4000)}` }
    ];
  };
  const groqCtx = () => ({ provider: 'groq', model: MODEL, startedAt: Date.now(), requestStartedAt, triedFallback: false, primaryBlockedUntil: 0, json: !!draft, onEvent: draft ? null : onEvent });
  const geminiCtx = () => ({ provider: 'gemini', startedAt: Date.now(), requestStartedAt, json: !!draft });
  // Còn đủ thời gian và chưa đổi dữ liệu nào thì mới chuyển sang Gemini (chạy lại từ đầu, tránh thêm việc hai lần)
  const canFallBack = () => hasGemini() && !Object.values(changes).some(Boolean) && REQUEST_BUDGET_MS - (Date.now() - requestStartedAt) > 8000;
  const errorResult = err => ({
    reply: describeError(err, language), draftTasks: draft ? draft.tasks : undefined, type: 'error',
    retryable: err.status === 429 || err.status === 400 || err.name === 'TimeoutError' || err.status >= 500, tasksChanged: changes
  });

  // Bản nháp: không dùng lệnh gọi công cụ (gpt-oss trên Groq hay viết hỏng JSON khi danh sách việc dài),
  // mà xin thẳng một khối JSON rồi máy chủ tự kiểm tra, bỏ buổi trùng giờ. Một lần gọi.
  const runDraft = async (messages, ctx) => {
    const data = await callGroqResilient(messages, ctx);
    return { ...(await buildDraftFromJSON(db, user, data.choices?.[0]?.message?.content, draft, language)), provider: ctx.provider };
  };

  const runToolLoop = async (messages, ctx) => {
    let reply = '';
    let form = null;
    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
      const data = await callGroqResilient(messages, ctx);
      const msg = data.choices?.[0]?.message || {};
      if (msg.content) reply += (reply ? '\n\n' : '') + msg.content.trim();
      if (ctx.onEvent && msg.content) ctx.onEvent({ type: 'turn_end' });
      const calls = msg.tool_calls || [];
      messages.push({ role: 'assistant', content: msg.content || '', ...(calls.length ? { tool_calls: calls } : {}) });
      if (calls.length === 0) break;
      for (const call of calls) {
        if (call.function?.name === 'show_form') {
          const args = parseJSON(call.function.arguments) || {};
          form = FORMS.includes(args.form) ? args.form : 'routine';
          messages.push({ role: 'tool', tool_call_id: call.id, content: 'Form shown. Wait for the user to fill it in.' });
          continue;
        }
        if (call.function?.name === 'remember' || call.function?.name === 'forget') {
          const args = parseJSON(call.function.arguments) || {};
          let content;
          if (call.function.name === 'forget') {
            await Conv.deleteMemory(db, user.id, typeof args.id === 'string' && args.id ? args.id : '__none__');
            memoryChanged = true;
            content = 'Forgotten.';
          } else {
            const r = await Conv.saveMemory(db, user.id, { fact: args.fact, id: typeof args.id === 'string' && args.id ? args.id : null });
            if (!r.error && !r.duplicate) memoryChanged = true;
            content = r.error || (r.duplicate ? `Already remembered as ${r.id}.` : `Saved as ${r.id}.`);
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content });
          continue;
        }
        const result = await runTool(db, user, call.function?.name, call.function?.arguments, changes, tz, null);
        messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
      if (form) break; // đã hiện phiếu: dừng, chờ người dùng điền
    }
    // Model hỏi giờ ngủ / giờ học bằng chữ trong khi tài khoản chưa có giờ giấc: gắn phiếu giờ giấc cho tiện.
    // Các trường hợp khác (hỏi mục tiêu, giờ tập trung...) để người dùng trả lời bằng chữ như bình thường.
    if (!form && formAskedInText(reply) === 'routine') {
      const i = P.readIntake(user) || {};
      if (!(i.wake && i.sleep)) form = 'routine';
    }
    // Đã có phiếu thì bỏ các câu hỏi giờ giấc model vẫn viết ra, để người dùng chỉ cần điền phiếu
    if (form) reply = withoutFormQuestions(reply, form, language);
    if (!reply) {
      // Chỉ báo "xong" khi thật sự có thay đổi; không thì nói rõ là chưa làm được
      const changed = Object.values(changes).some(Boolean);
      if (!changed && memoryChanged) reply = language === 'en' ? 'Got it, I’ll remember that.' : 'Mình đã ghi nhớ rồi nhé.';
      else reply = changed
        ? (language === 'en' ? 'Done! I have updated your planner.' : 'Xong rồi! Mình đã cập nhật lịch của bạn.')
        : (language === 'en' ? "I couldn't do that this time. Could you say it another way?" : 'Lần này mình chưa làm được. Bạn nói lại cụ thể hơn giúp mình nhé.');
    }
    return { reply, type: 'llm_response', tasksChanged: changes, provider: ctx.provider, form, memoryChanged };
  };

  const run = draft ? runDraft : runToolLoop;
  let firstErr = null;
  if (hasGroq()) {
    try {
      return await run(await buildMessages(false), groqCtx());
    } catch (err) {
      firstErr = err;
      console.error('[LifeCare AI] Groq call failed:', err.message);
      if (!canFallBack()) {
        if (hasGemini()) console.warn(`[LifeCare AI] Không chuyển sang Gemini: ${Object.values(changes).some(Boolean) ? 'AI đã sửa dữ liệu trong lượt này' : 'không còn đủ thời gian'}`);
        return errorResult(err);
      }
    }
  }
  if (!hasGemini()) return errorResult(firstErr || new Error('No AI provider configured'));
  try {
    console.warn('[LifeCare AI] Chuyển sang Gemini dự phòng');
    if (onEvent) onEvent({ type: 'reset' }); // bỏ chữ Groq đã gửi dở, Gemini trả lời lại từ đầu
    return await run(await buildMessages(true), geminiCtx());
  } catch (err) {
    console.error('[LifeCare AI] Gemini call failed:', err.message);
    // Báo cả lỗi Groq lẫn lý do Gemini dự phòng lỗi, không giấu lỗi Gemini sau lỗi Groq
    const result = errorResult(firstErr || err);
    if (firstErr) {
      result.reply += language === 'en'
        ? ` (Backup AI also failed: ${describeGeminiError(err, 'en')}.)`
        : ` (AI dự phòng cũng lỗi: ${describeGeminiError(err, 'vi')}.)`;
      if (err.status === 401 || err.status === 403 || err.status === 404) result.retryable = firstErr.status === 429;
    }
    return result;
  }
}

/**
 * Câu trả lời đang hỏi người dùng gõ giờ ngủ / giờ học / trình độ? Trả về phiếu nên hiện (hoặc null).
 * Chỉ bắt khi đang hỏi / nhờ người dùng cho biết (dấu ?, "cho mình biết", "let me know"...),
 * để không gắn phiếu vào câu kể bình thường.
 */
// Lời hỏi / nhờ người dùng trả lời (kể cả khi model không dùng dấu ?)
const ASK_CUE = /\?|cho (mình|tôi|em|bot|ai) (biết|xin)|(hãy|vui lòng|làm ơn) (cho|chia sẻ|điền|nhập|ghi)|bạn (hãy |có thể |vui lòng )?(điền|nhập|gõ|ghi|kể|chia sẻ|liệt kê|trả lời)|mình cần (biết|thêm)|let me know|tell me|please (share|provide|enter|list|fill)|could you (share|tell|provide)|i need to know/;
// Các mốc trong ngày mà phiếu "routine" đã có ô điền
const ROUTINE_ANCHORS = [
  /thức dậy|ngủ dậy|giờ dậy|dậy lúc|wake/,
  /đi ngủ|giờ ngủ|ngủ lúc|lên giường|bed ?time|go to bed|\bsleep/,
  /đi học|tan học|học trên lớp|lịch học|giờ học|vào học|\bschool|\bclass/,
  /đi làm|tan làm|giờ làm|lịch làm|ca làm|làm việc từ|vào làm|work hours|working hours|\bwork\b|\bshift/
];
// Đã nêu giờ cụ thể (VD "ngủ lúc 23:00, ổn không?") là đang đề xuất, không phải hỏi giờ
const HAS_CLOCK = /\b\d{1,2}\s*(:\d{2}|h\d{0,2}\b|giờ\b|am\b|pm\b)/;
const ASKS_ROUTINE = /(mấy giờ|giờ nào|lúc nào|khi nào|what time|when do you).{0,40}(ngủ|thức|dậy|đi học|tan học|đi làm|tan làm|làm việc|sleep|wake|bed|school|class|work)|(ngủ|thức dậy|dậy|đi học|tan học|đi làm|tan làm|sleep|wake up|go to bed|start work|finish work).{0,30}(mấy giờ|lúc nào|giờ nào|khi nào|what time)|(giờ|khung giờ|lịch) (ngủ|thức dậy|đi ngủ|đi học|học trên lớp|làm việc|đi làm|học|làm) (của bạn|thế nào|ra sao|như thế nào)/;
const ASKS_FOCUS = /(tập trung|focus).{0,40}(lúc nào|khi nào|bao lâu|how long|when)|mỗi ngày.{0,30}(bao nhiêu|mấy) (phút|tiếng|giờ)|how (much time|many minutes|many hours).{0,20}(a|per) day/;
const ASKS_GOAL = /(trình độ|điểm|band|level|mức).{0,20}(hiện tại|bây giờ|current|now)|(hiện tại|current).{0,20}(trình độ|điểm|band|level)|(hạn chót|deadline|khi nào.{0,20}(thi|đạt)|(thi|đạt|hoàn thành).{0,25}(khi nào|lúc nào|bao giờ))/;

const routineAnchorCount = text => ROUTINE_ANCHORS.filter(re => re.test(text)).length;
const asksRoutineIn = text => ASKS_ROUTINE.test(text) || (routineAnchorCount(text) >= 2 && !HAS_CLOCK.test(text));

function formAskedInText(reply) {
  const text = String(reply || '').toLowerCase();
  if (!ASK_CUE.test(text)) return null;
  if (asksRoutineIn(text)) return 'routine';
  if (ASKS_GOAL.test(text)) return 'goal';
  if (ASKS_FOCUS.test(text)) return 'focus';
  return null;
}

/**
 * Bỏ những dòng hỏi giờ giấc mà phiếu đã có ô điền (câu hỏi, gạch đầu dòng "- Giờ đi ngủ:", câu dẫn
 * "Mình cần biết:"), giữ phần còn lại của câu trả lời và thêm một câu mời điền phiếu.
 */
function withoutFormQuestions(reply, form, language) {
  const prompt = formPrompt(form, language);
  const text = String(reply || '').trim();
  if (!text) return prompt;
  const asks = form === 'routine' ? asksRoutineIn : form === 'goal' ? (t => ASKS_GOAL.test(t)) : (t => ASKS_FOCUS.test(t));
  const isItem = line => /^\s*([-•*–]|\d+[.)])\s+/.test(line);
  const mentions = line => form === 'routine' ? routineAnchorCount(line) > 0 : asks(line);
  const lines = text.split('\n');
  const kept = [];
  for (const line of lines) {
    const l = line.toLowerCase();
    const isQuestion = ASK_CUE.test(l) && (asks(l) || mentions(l));
    if (isQuestion || (isItem(line) && mentions(l))) continue;
    kept.push(line);
  }
  // Câu dẫn còn lại ở cuối ("Để xếp lịch, mình cần biết:") cũng bỏ, vì danh sách phía sau đã bị bỏ
  while (kept.length && (/:\s*$/.test(kept[kept.length - 1]) || !kept[kept.length - 1].trim())) kept.pop();
  const rest = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return rest ? `${rest}\n\n${prompt}` : prompt;
}

function formPrompt(form, language) {
  const en = language === 'en';
  if (form === 'routine') return en ? 'Fill in your hours below so I keep sleep and class/work time free.' : 'Bạn điền giờ giấc ở phiếu dưới đây, mình sẽ không xếp việc vào giờ ngủ hay giờ học/làm.';
  if (form === 'focus') return en ? 'Pick your focus time and daily time below.' : 'Bạn chọn giờ tập trung và thời gian mỗi ngày ở phiếu dưới đây nhé.';
  return en ? 'Tell me about the goal in the form below.' : 'Bạn điền mục tiêu ở phiếu dưới đây để mình lập kế hoạch vừa sức nhé.';
}

/** Đọc JSON {reply, tasks} model trả về, kiểm tra từng việc, bỏ việc trùng giờ. */
async function buildDraftFromJSON(db, user, content, oldDraft, language) {
  const en = language === 'en';
  const changes = { added: 0, updated: 0, deleted: 0, goals: 0, progress: 0, disruptions: 0, draft: true };
  let parsed = null;
  const text = String(content || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  // Không có chế độ JSON (Gemini): model có thể viết thêm chữ quanh khối JSON, lấy từ "{" đầu tới "}" cuối
  if (!parsed && text.includes('{')) {
    try { parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { parsed = null; }
  }
  if (!parsed || typeof parsed !== 'object') {
    console.error('[LifeCare AI] draft JSON unreadable:', String(content || '').slice(0, 300));
    return { reply: en ? 'I could not build the draft this time. Please press Retry.' : 'Lần này mình chưa lập được bản nháp. Bấm "Thử lại" giúp mình nhé.', type: 'error', retryable: true, draftTasks: oldDraft.tasks, tasksChanged: null };
  }
  const fallbackBlocks = P.intakeBlocks(P.readIntake(user));
  const accepted = [];
  let dropped = 0;
  for (const raw of Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 60) : []) {
    const [t, problem] = cleanTaskFields(raw, false);
    if (problem || !t.start_time || !t.end_time || t.end_time <= t.start_time) { dropped++; continue; }
    const conflict = await P.findConflict(db, user.id, { date: t.date, start_time: t.start_time, end_time: t.end_time, checkBlocks: true, extraTasks: accepted, fallbackBlocks });
    if (conflict) { dropped++; continue; }
    accepted.push({ ...t, id: `draft_${accepted.length + 1}` });
  }
  let reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
  if (accepted.length) {
    if (!reply) reply = draftReadyText(accepted.length, language);
    if (dropped) reply += en ? `\n(${dropped} sessions were left out because they overlapped your schedule.)` : `\n(Mình bỏ ${dropped} buổi vì trùng với lịch có sẵn.)`;
  } else if (!reply) {
    reply = en ? 'I could not fit any session into your free time. Try less time per day or a later deadline.' : 'Mình chưa xếp được buổi nào vào giờ trống. Thử giảm thời gian mỗi ngày hoặc lùi hạn chót nhé.';
  }
  // Model không trả việc nào (VD mục tiêu không thực tế): giữ bản nháp cũ
  return { reply, type: 'llm_response', draftTasks: accepted.length ? accepted : oldDraft.tasks, tasksChanged: changes };
}

function draftReadyText(n, language) {
  return language === 'en'
    ? `Your draft is ready: ${n} sessions, none overlapping your schedule. Check it on the right and press "Apply to timetable" when it looks right, or tell me what to change.`
    : `Bản nháp đã xong: ${n} buổi, không trùng lịch có sẵn. Xem bên phải, thấy ổn thì bấm "Áp dụng vào thời gian biểu", hoặc nhắn mình cần đổi gì.`;
}

/** Giờ trống dạng gọn, mỗi ngày một dòng "ngày: start-end, start-end*" (* = trong khung Tự học), tối đa 40 khoảng. */
async function freeSlotsText(db, user, start, end, tz, draft = null, minMinutes = 30) {
  const slots = await P.findFreeSlots(db, user.id, start, end, {
    minMinutes, tz,
    extraTasks: draft ? draft.tasks : [],
    fallbackBlocks: P.intakeBlocks(P.readIntake(user))
  });
  const byDay = {};
  slots.slice(0, 40).forEach(f => (byDay[f.date] = byDay[f.date] || []).push(`${f.start}-${f.end}${f.kind === 'study_block' ? '*' : ''}`));
  const lines = Object.entries(byDay).map(([d, list]) => `${d}: ${list.join(', ')}`);
  return lines.length ? lines.join('\n') + (slots.length > 40 ? `\n(+${slots.length - 40} more; narrow the range)` : '') : 'No free slots.';
}

/** Bản nháp người dùng gửi lại (đang xem trên màn hình): chỉ giữ việc hợp lệ, đánh lại id draft_N. */
function cleanDraft(list) {
  const draft = { tasks: [], seq: 0 };
  for (const raw of Array.isArray(list) ? list.slice(0, 120) : []) {
    const [t] = cleanTaskFields(raw, false);
    if (t) draft.tasks.push({ ...t, id: `draft_${++draft.seq}` });
  }
  return draft;
}

const isLLMConfigured = () => hasGroq() || hasGemini();

module.exports = { generateLLMReply, isLLMConfigured, aiStatus, cleanTaskFields, INTENT_HINTS, formAskedInText, withoutFormQuestions };
