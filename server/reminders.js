/**
 * Nội dung và lịch của các lời nhắc: uống nước, lời chúc / câu đùa / động lực, và các lời nhắc trong extraReminders
 * (nghỉ mắt & vận động, điểm danh thể chất, ghi cảm xúc, hạn chót công việc, mục tiêu có nguy cơ không kịp).
 * Dùng chung cho thông báo khi đã tắt app (server/push.js) và khi đang mở app (GET /api/reminders/message).
 *
 * Muốn cập nhật câu theo trend: sửa các danh sách dưới đây, mỗi câu là [tiếng Việt, English].
 * Chỉ dùng câu tích cực, không đùa về ngoại hình, tiền bạc, giới tính hay bệnh tật.
 * Hôm nay người dùng ghi căng thẳng cao hoặc tâm trạng xấu thì chỉ gửi câu dịu dàng (GENTLE), không gửi câu đùa.
 */

const crypto = require('node:crypto');
const P = require('./planning');

const GLASS_ML = 250;
const GOAL_ML = 2000;
const HARD_MOODS = ['Tired', 'Stressed', 'Sad', 'Anxious', 'Overwhelmed'];
// Nhịp nhắc cố định (đã bỏ lựa chọn "Tần suất thông báo" trong Cài đặt): nước 90 phút, nghỉ mắt 2 giờ, 3 lời chúc mỗi ngày
const PLAN = { water_minutes: 90, break_minutes: 120, cheer_times: ['08:30', '14:30', '20:00'] };
const CHEER_WINDOW = 30; // phút: gửi trễ tối đa 30 phút so với giờ hẹn, lỡ hơn thì bỏ qua

const WATER = [
  ['Cơm nước gì chưa? Cơm tính sau, nước thì uống luôn nha.', 'Food can wait a minute. Water can’t.'],
  ['+1 máy khát nước. Làm một cốc rồi mình chạy tiếp!', 'Feeling thirsty? Same. Have a glass and carry on!'],
  ['Cây trên bàn còn được tưới, bạn cũng vậy nha.', 'Even your desk plant gets watered. Your turn.'],
  ['Uống xong cốc này là thắng đời 1:0.', 'Finish this glass and it’s you 1, life 0.'],
  ['Não đang xin một cốc nước để chạy mượt hơn.', 'Your brain has requested one glass of water.'],
  ['Cà phê rất vui, nhưng nước lọc cũng muốn được chú ý.', 'Coffee is great, but plain water wants attention too.'],
  ['Uống nước, vươn vai, quay lại. Một combo 30 giây.', 'Sip, stretch, return. A 30-second combo.'],
  ['Fen ơi, cốc nước đang đợi kìa.', 'Hey friend, your glass is waiting.'],
  ['Nhiệm vụ phụ: uống một cốc nước. Phần thưởng: tỉnh táo hơn.', 'Side quest: drink a glass of water. Reward: feeling fresher.']
];

const MORNING = [
  ['Chào buổi sáng! Chúc bạn hôm nay thắng đời 1:0.', 'Good morning! May today be you 1, life 0.'],
  ['Hey Siri, tua về Chủ nhật! Không được thì mình bắt đầu bằng một việc nhỏ nha.', 'Hey Siri, rewind to Sunday! If not, let’s start with one small task.'],
  ['Hôm nay không cần hoàn hảo, chỉ cần bắt đầu. Đại đại đi!', 'Today doesn’t need to be perfect. Just start!'],
  ['Khởi động thôi! Chọn một việc quan trọng nhất và làm 10 phút trước đã.', 'Warm up: pick your most important task and give it 10 minutes.'],
  ['Cơm nước gì chưa? Ăn sáng rồi mình làm việc lớn nha.', 'Had breakfast yet? Eat first, then do great things.'],
  ['Một ngày mới, một cơ hội mới. Đi từng bước vừa sức là được.', 'New day, new chance. Steps that suit your pace are enough.'],
  ['Thiên nhiên buổi sáng: tuyệt đối điện ảnh. Ngó ra cửa sổ 1 phút nha.', 'The morning view is pure cinema. Look out of the window for a minute.']
];
const AFTERNOON = [
  ['+1 máy đang chờ tới giờ nghỉ. Thêm một việc nhỏ nữa thôi!', 'Waiting for a break? Same. Just one more small task!'],
  ['Buồn ngủ buổi chiều là kiếp nạn thứ 82. Đứng dậy vươn vai là qua ải.', 'The afternoon slump is the final boss. Stand up and stretch to beat it.'],
  ['Nửa ngày rồi đó. Bạn làm được nhiều hơn bạn nghĩ.', 'Half the day is done. You’ve done more than you think.'],
  ['Deadline đông nhưng mình làm từng cái một. Vuýp là ở chỗ đó!', 'Many deadlines, one at a time. That’s real VIP energy!'],
  ['Kế hoạch của bạn hay lắm, thua Gia Cát Lượng đúng cây quạt thôi.', 'Your plan is brilliant. Zhuge Liang only beats you by a fan.'],
  ['Vì sao cuốn lịch luôn tự tin? Vì ngày nào nó cũng có hẹn.', 'Why is a calendar so confident? Because its days are always booked.'],
  ['Chậm mà đều vẫn tới đích. Làm tiếp một chút nha!', 'Slow and steady still gets there. Keep going a little!']
];
const EVENING = [
  ['Em dành thời gian cho em đi em! Tối nay làm một điều mình thích nha.', 'Make some time for yourself! Do one thing you enjoy tonight.'],
  ['Hôm nay có thua đời 1:0 thì mai mình đá trận mới.', 'If life won 1–0 today, tomorrow is a new match.'],
  ['Kể một điều vui hôm nay đi, nhỏ xíu mà về kể không ai tin cũng được!', 'Name one good thing from today, even if nobody would believe it!'],
  ['Cả bạn và điện thoại đều cần sạc. Nhớ sạc cả hai nha.', 'You and your phone both need charging. Remember to do both.'],
  ['Cảm ơn bạn đã cố gắng hôm nay. Nghỉ ngơi cũng là một phần của kế hoạch.', 'Thank you for your effort today. Rest is part of the plan.'],
  ['Việc chưa xong có thể đợi tới mai. Chúc bạn một buổi tối thật nhẹ.', 'Unfinished tasks can wait. Have an easy evening.'],
  ['Một ngày dài rồi. Tự thưởng cho mình 10 phút thảnh thơi nha.', 'It’s been a long day. Treat yourself to 10 quiet minutes.']
];
const GENTLE = [
  ['Hôm nay có vẻ hơi nặng. Bạn có thể đi chậm lại, không sao cả.', 'Today seems heavy. It’s okay to slow down.'],
  ['Thử hít vào thật chậm, rồi thở ra dài hơn một chút nhé.', 'Try a slow breath in, then a slightly longer breath out.'],
  ['Chọn một việc nhỏ nhất thôi. Phần còn lại mình tính sau.', 'Pick just the smallest task. The rest can wait.'],
  ['Nếu thấy quá sức, hãy nhắn cho một người bạn tin tưởng nhé.', 'If it feels like too much, message someone you trust.'],
  ['Nghỉ một lát không làm bạn tụt lại. Cơ thể bạn đang cần điều đó.', 'A short rest won’t set you back. Your body may need it.'],
  ['Cảm ơn bạn vì vẫn đang cố gắng. Hãy nhẹ nhàng với mình nhé.', 'Thank you for keeping going. Be gentle with yourself.'],
  ['Bạn không cần giải quyết mọi thứ trong hôm nay.', 'You don’t have to solve everything today.']
];

// Nhắc lại khi việc đang diễn ra mà chưa xong / hỏi han khi đã hết giờ mà chưa xong.
// {task} = tên việc, {end} = giờ kết thúc. Giọng nhẹ nhàng, không trách móc; mỗi lần nhắc dùng một câu khác.
const NUDGE = [
  ['Có vẻ bạn đang bận nhỉ? "{task}" vẫn chưa xong, mình còn thời gian đến {end} nha.', 'Looks like you’re busy. "{task}" isn’t done yet, and there’s still time until {end}.'],
  ['"{task}" vẫn đang chờ bạn nè. Làm thử 5 phút trước nhé?', '"{task}" is still waiting. How about just 5 minutes to start?'],
  ['Bạn đang làm "{task}" tới đâu rồi? Xong thì đánh dấu giúp mình nha.', 'How is "{task}" going? Tick it off when you finish.'],
  ['Mình ghé hỏi thăm chút: "{task}" vẫn chưa xong. Cần nghỉ một lát rồi làm tiếp cũng được nha.', 'Just checking in: "{task}" isn’t done yet. It’s fine to take a short break first.'],
  ['"{task}" chưa hoàn thành, nhưng không sao. Từng chút một, đến {end} lận mà.', '"{task}" isn’t finished yet, and that’s okay. Little by little, you have until {end}.']
];
const MISSED = [
  ['Có vẻ bạn đang bận và bỏ lỡ "{task}" rồi nhỉ? Việc này vẫn chưa hoàn thành, mình dời sang giờ khác nhé?', 'Looks like you were busy and missed "{task}". It isn’t done yet. Shall we move it to another time?'],
  ['"{task}" vẫn chưa hoàn thành. Hôm nay của bạn ổn không? Nếu đã làm xong thì đánh dấu giúp mình nha.', '"{task}" isn’t done yet. Is your day going okay? If you did finish it, just tick it off.'],
  ['Lỡ "{task}" một lần cũng không sao đâu. Việc chưa hoàn thành, khi nào tiện mình xếp lại nhé.', 'Missing "{task}" once is okay. It isn’t done yet, so reschedule it whenever suits you.']
];
const BREAK = [
  ['Nhìn ra xa khoảng 20 giây cho mắt nghỉ, rồi xoay nhẹ vai nhé.', 'Look into the distance for about 20 seconds, then gently roll your shoulders.'],
  ['Đứng dậy vươn vai một chút nào. Cái ghế cũng cần nghỉ mà!', 'Stand up and stretch a little. Your chair needs a break too!'],
  ['Chớp mắt vài cái, thả lỏng cổ và vai rồi mình làm tiếp.', 'Blink a few times, relax your neck and shoulders, then carry on.'],
  ['Đi vài bước quanh phòng nhé, 1 phút thôi là đủ.', 'Take a short walk around the room. One minute is enough.'],
  ['Duỗi tay, duỗi chân, hít một hơi thật chậm. Combo hồi pin cho bạn!', 'Stretch your arms and legs and take a slow breath. Recharge combo!']
];
const HEALTH_LINES = [
  ['Hôm nay cơ thể bạn thế nào? Ghi nhanh giấc ngủ và năng lượng nhé.', 'How does your body feel today? Log your sleep and energy.'],
  ['Điểm danh thể chất chút nha. Vài giây thôi, để hiểu mình hơn.', 'Time for a quick physical check-in. It only takes a few seconds.'],
  ['Bạn chưa ghi sức khoẻ hôm nay. Khi nào tiện thì ghé qua nhé.', 'You haven’t logged your health today. Drop by when it suits you.']
];
const MOOD_LINES = [
  ['Hôm nay của bạn thế nào? Cảm xúc nào cũng đáng được lắng nghe.', 'How was your day? Every feeling deserves to be heard.'],
  ['Dành một phút ghi lại cảm xúc hôm nay nhé. Không có câu trả lời sai đâu.', 'Take a minute to note how you feel. There are no wrong answers.'],
  ['Trước khi nghỉ ngơi, bạn muốn kể hôm nay mình cảm thấy ra sao không?', 'Before you rest, would you like to note how you felt today?']
];
const MAX_MISSED = MISSED.length;  // hỏi han tối đa 3 lần sau khi hết giờ

// Khoảng cách (phút) giữa các lần nhắc một việc chưa xong. Người dùng chưa bấm "Đã xong" thường là đang bận:
// lần đầu nhắc lại khá sớm (5 phút, có thể chỉ là chưa thấy), sau đó giãn dần để không thành thúc ép.
// Phần tử cuối dùng cho mọi lần sau đó.
const NUDGE_GAPS = [5, 7, 10, 15, 20]; // trong giờ làm
const MISSED_GAPS = [15, 20];          // sau khi hết giờ (tối đa MAX_MISSED lần, trong 1 giờ)
/** Số phút chờ trước lần nhắc tiếp theo, khi đã nhắc `times` lần (>= 1) trong giai đoạn này. */
const taskGap = (ended, times) => {
  const gaps = ended ? MISSED_GAPS : NUDGE_GAPS;
  return gaps[Math.min(Math.max(1, times) - 1, gaps.length - 1)];
};

const taskLine = (list, times, task, en) => list[times % list.length][en ? 1 : 0]
  .replace(/\{(task|end)\}/g, (_, k) => (k === 'task' ? task.title : task.end));

/** Nội dung nhắc một công việc. times = số lần đã nhắc trong giai đoạn này; end = giờ kết thúc "HH:MM". */
function taskMessage({ task, ended, times }) {
  return en => {
    if (ended) return { title: en ? '💙 Looks like you were busy?' : '💙 Có vẻ bạn đang bận nhỉ?', body: taskLine(MISSED, times, task, en) };
    if (times) return { title: en ? '⏰ Not done yet' : '⏰ Việc chưa hoàn thành', body: taskLine(NUDGE, times - 1, task, en) };
    return { title: en ? "⏰ It's time" : '⏰ Đến giờ thực hiện', body: `${task.title} (${task.start}–${task.end})` };
  };
}

const isOff = v => v !== null && v !== undefined && v !== '' && Number(v) === 0; // cột mới chưa có giá trị = đang bật
const planFor = () => PLAN;
/** Phần trình duyệt cần để nhắc giống hệt máy chủ khi đang mở app. */
const clientPlan = () => ({ ...PLAN, nudge: NUDGE, missed: MISSED, nudge_gaps: NUDGE_GAPS, missed_gaps: MISSED_GAPS });
const seed = text => crypto.createHash('sha256').update(String(text)).digest().readUInt16BE(0);
const dayNumber = date => Math.round(Date.parse(date + 'T00:00:00Z') / 86400000);

/**
 * Giờ yên tĩnh trong Cài đặt, áp dụng cho MỌI lời nhắc. Chưa có cài đặt: mặc định 22:00–07:00 (như trên màn hình Cài đặt).
 * Người dùng xoá trống một trong hai ô = không dùng giờ yên tĩnh. Trả về { from, to } (phút) hoặc null.
 */
function quietHours(settings) {
  const value = (key, fallback) => {
    const v = settings ? settings[key] : null;
    return v === null || v === undefined ? fallback : v;
  };
  const from = value('quiet_hours_start', '22:00');
  const to = value('quiet_hours_end', '07:00');
  return P.isTime(from) && P.isTime(to) && from !== to ? { from: P.toMin(from), to: P.toMin(to) } : null;
}

function inQuiet(settings, nowMin) {
  const q = quietHours(settings);
  if (!q) return false;
  return q.from < q.to ? nowMin >= q.from && nowMin < q.to : nowMin >= q.from || nowMin < q.to;
}

/** Số giây thông báo được phép chờ máy có mạng lại, luôn hết hạn TRƯỚC khi vào giờ yên tĩnh. */
function pushTtl(settings, nowMin, max = 1800) {
  const q = quietHours(settings);
  if (!q) return max;
  const minutesLeft = (q.from - nowMin + 1440) % 1440;
  return Math.max(0, Math.min(max, (minutesLeft - 1) * 60)); // trừ 1 phút vì không tính số giây lẻ
}

/** Khung giờ được nhắc nhẹ (phút trong ngày), theo giờ dậy / ngủ đã lưu. Giống Water.wakeWindow() ở trình duyệt. */
function wakeWindow(user) {
  const i = P.readIntake(user) || {};
  const wake = P.toMin(P.isTime(i.wake) ? i.wake : '07:00');
  const sleep = P.toMin(P.isTime(i.sleep) ? i.sleep : '22:00');
  return { start: wake + 30, end: (sleep > wake ? sleep : 1440) - 60 };
}

/** Giờ hẹn lời chúc đang tới lượt ("08:30"...), hoặc null. */
function cheerSlot(settings, user, nowMin) {
  if (settings && isOff(settings.remind_cheer)) return null;
  const w = wakeWindow(user);
  return planFor(settings).cheer_times.find(t => {
    const at = P.toMin(t);
    return at >= w.start && at <= w.end && nowMin >= at && nowMin < at + CHEER_WINDOW;
  }) || null;
}

/** Cần nhắc uống nước không: trong giờ thức, chưa đủ mục tiêu và chưa đi trước tiến độ trong ngày. */
function waterNeeded(settings, user, nowMin, ml) {
  if (settings && isOff(settings.remind_water)) return false;
  const w = wakeWindow(user);
  if (nowMin < w.start || nowMin > w.end || ml >= GOAL_ML) return false;
  const expected = Math.min(GOAL_ML, Math.round(((nowMin - w.start) / Math.max(60, w.end - w.start)) * GOAL_ML));
  return ml < expected + GLASS_ML;
}

async function waterToday(db, userId, date) {
  const row = await db.prepare('SELECT water_ml FROM health_checkins WHERE user_id = ? AND checkin_date = ?').get(userId, date);
  return Number(row && row.water_ml) || 0;
}

/** Hôm nay người dùng đã ghi là đang khó khăn (căng thẳng cao hoặc tâm trạng xấu). */
async function isHardDay(db, userId, date) {
  const m = await db.prepare('SELECT mood, stress_level FROM mood_checkins WHERE user_id = ? AND checkin_date = ?').get(userId, date);
  return Boolean(m && (Number(m.stress_level) >= 4 || HARD_MOODS.includes(m.mood)));
}

/** Nội dung nhắc nước: mỗi lần trong ngày một câu khác. Trả về hàm chọn theo ngôn ngữ. */
function waterMessage({ userId, date, nowMin, ml, gentle }) {
  const line = gentle ? ['Một cốc nước nhỏ, chậm rãi thôi nhé.', 'A small glass of water, nice and slow.']
    : WATER[(dayNumber(date) * 5 + Math.floor(nowMin / 60) + seed(userId)) % WATER.length];
  return en => ({
    title: en ? '💧 Time for water' : '💧 Đến giờ uống nước',
    body: `${line[en ? 1 : 0]} (${ml}/${GOAL_ML} ml)`
  });
}

/** Lời chúc / câu đùa / động lực cho một giờ hẹn. Cùng ngày cùng giờ luôn ra cùng một câu, hôm sau đổi câu khác. */
function cheerMessage({ userId, date, slot, gentle }) {
  const at = P.toMin(slot);
  const [pool, vi, en] = at < 720 ? [MORNING, '☀️ Chào ngày mới', '☀️ Good morning'] : at < 1080 ? [AFTERNOON, '✨ Tiếp năng lượng', '✨ Energy boost'] : [EVENING, '🌙 Buổi tối nhẹ nhàng', '🌙 Easy evening'];
  const list = gentle ? GENTLE : pool;
  // Hai giờ hẹn trong cùng một buổi (hoặc cùng danh sách GENTLE) lấy hai câu cách xa nhau
  const step = PLAN.cheer_times.indexOf(slot);
  const line = list[(dayNumber(date) + Math.max(0, step) * 3 + seed(userId)) % list.length];
  return isEn => ({ title: gentle ? (isEn ? '💙 A gentle note' : '💙 Nhắn nhẹ cho bạn') : (isEn ? en : vi), body: line[isEn ? 1 : 0] });
}

// ---------------------------------------------------------------- nghỉ mắt, điểm danh, cảm xúc, hạn chót, mục tiêu
const STUDENT_ROLES = ['student', 'university'];
const BREAK_OFF_BLOCKS = ['sleep', 'meal', 'exercise', 'leisure', 'rest', 'hobby', 'commute'];
const RISK_ORDER = ['overdue', 'infeasible', 'impossible', 'behind', 'needs_scheduling'];
const pickLine = (list, userId, date) => list[(dayNumber(date) + seed(userId)) % list.length];

/** Không nhắc nghỉ khi đang ngủ, ăn, tập, giải trí, nghỉ (vốn đã là nghỉ) hay đang di chuyển, hoặc khi học sinh / sinh viên đang trong giờ học. */
async function busyForBreak(db, user, date, nowMin, tz) {
  const role = (P.readIntake(user) || {}).role;
  const off = STUDENT_ROLES.includes(role) ? [...BREAK_OFF_BLOCKS, 'school', 'extra_class'] : BREAK_OFF_BLOCKS;
  let blocks = await P.activeBlocks(db, user.id, tz);
  if (!blocks.length) blocks = P.intakeBlocks(P.readIntake(user));
  if (P.blocksForDate(blocks, date).some(b => off.includes(b.block_type) && nowMin >= b.start && nowMin < b.end)) return true;
  const tasks = await db.prepare("SELECT start_time, end_time FROM tasks WHERE user_id = ? AND date = ? AND status != 'completed' AND category IN ('Rest', 'Exercise')").all(user.id, date);
  return tasks.some(t => P.isTime(t.start_time) && P.isTime(t.end_time) && nowMin >= P.toMin(t.start_time) && nowMin < P.toMin(t.end_time));
}

/** Công việc chưa xong có hạn chót hôm nay hoặc ngày mai; các buổi của cùng một việc lặp lại chỉ tính một lần. */
async function dueSoon(db, userId, settings, dates) {
  const muted = mutedTasks(settings);
  const rows = await db.prepare(`SELECT id, title, deadline, series_id FROM tasks WHERE user_id = ? AND status != 'completed' AND deadline IN (${dates.map(() => '?').join(', ')}) ORDER BY deadline, title`).all(userId, ...dates);
  const seen = new Set();
  return rows.filter(t => {
    const key = `${t.series_id || t.title}|${t.deadline}`;
    if (muted.has(t.id) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function deadlineMessage(tasks, today) {
  return en => {
    const part = (list, vi, enText) => {
      if (!list.length) return '';
      const names = list.slice(0, 2).map(t => `"${t.title.slice(0, 60)}"`).join(', ');
      const more = list.length > 2 ? (en ? ` and ${list.length - 2} more` : ` và ${list.length - 2} việc khác`) : '';
      return `${en ? enText : vi}: ${names}${more}.`;
    };
    return {
      title: en ? '📅 Deadlines coming up' : '📅 Sắp đến hạn chót',
      body: [part(tasks.filter(t => t.deadline === today), 'Hạn hôm nay', 'Due today'), part(tasks.filter(t => t.deadline !== today), 'Hạn ngày mai', 'Due tomorrow')].filter(Boolean).join(' ')
    };
  };
}

/** Mục tiêu đáng lo nhất (đang làm, chưa khả thi); null nếu mọi mục tiêu đều ổn. */
async function goalAtRisk(db, userId, tz) {
  const goals = (await P.goalsWithProgress(db, userId, tz, { includeDone: false }))
    .filter(g => g.status === 'active' && RISK_ORDER.includes(g.progress.feasibility.level))
    .sort((a, b) => RISK_ORDER.indexOf(a.progress.feasibility.level) - RISK_ORDER.indexOf(b.progress.feasibility.level));
  if (!goals.length) return null;
  const { progress, ...goal } = goals[0];
  const english = await P.goalProgress(db, userId, goal, tz, 'en');
  return en => ({
    title: en ? '🎯 A goal needs attention' : '🎯 Mục tiêu cần bạn để ý',
    body: `${goal.title.slice(0, 80)}: ${(en ? english : progress).feasibility.message}`
  });
}

/**
 * Các lời nhắc đang ở đúng khung giờ. Mỗi mục: { id, view, every, max, once, load }.
 * - id: khoá trong ngày; every / max: khoảng cách (phút) và số lần tối đa; view: trang mở khi bấm vào.
 * - load(): trả về hàm nội dung theo ngôn ngữ, hoặc null nếu không cần nhắc. Chỉ gọi khi tới lượt (tính mục tiêu khá nặng).
 * - once: kiểm tra một lần mỗi ngày là đủ, kể cả khi không có gì để nhắc.
 * grace (phút): bắt đầu muộn hơn, để app đang mở nhường máy chủ nhắc trước. Nơi gọi phải tự kiểm tra giờ yên tĩnh.
 */
function extraReminders(db, user, settings, { date, nowMin, tz, grace = 0 }) {
  const w = wakeWindow(user);
  const quiet = quietHours(settings);
  // Giờ yên tĩnh bắt đầu vào buổi tối thì các lời nhắc cuối ngày được đưa lên trước giờ đó
  const end = quiet && quiet.from >= 17 * 60 && quiet.from > w.start ? Math.min(w.end, quiet.from - 15) : w.end;
  const on = key => !(settings && isOff(settings[key]));
  const within = (from, to) => nowMin >= from + grace && nowMin <= to;
  const list = [];

  if (on('remind_break') && within(w.start + 75, end)) {
    list.push({
      id: 'break', view: 'dashboard', every: planFor(settings).break_minutes, max: 16,
      load: async () => {
        if (await busyForBreak(db, user, date, nowMin, tz)) return null;
        const line = BREAK[(dayNumber(date) * 3 + Math.floor(nowMin / 60) + seed(user.id)) % BREAK.length];
        return en => ({ title: en ? '🧘 Rest your eyes and stretch' : '🧘 Nghỉ mắt, duỗi người chút nhé', body: line[en ? 1 : 0] });
      }
    });
  }
  if (on('remind_health') && within(Math.max(w.start, Math.min(19 * 60, end - 120)), end)) {
    list.push({
      id: 'health', view: 'physical', every: 0, max: 1,
      load: async () => {
        // Chỉ bấm "Đã uống nước" thì chưa tính là điểm danh
        const row = await db.prepare('SELECT sleep_duration, energy_level, physical_condition FROM health_checkins WHERE user_id = ? AND checkin_date = ?').get(user.id, date);
        if (row && (row.sleep_duration || row.energy_level || row.physical_condition)) return null;
        const line = pickLine(HEALTH_LINES, user.id, date);
        return en => ({ title: en ? '💪 Physical check-in' : '💪 Điểm danh thể chất', body: line[en ? 1 : 0] });
      }
    });
  }
  if (on('remind_mood') && within(Math.max(w.start, Math.min(20 * 60 + 30, end - 30)), end)) {
    list.push({
      id: 'mood', view: 'mental', every: 0, max: 1,
      load: async () => {
        if (await db.prepare('SELECT id FROM mood_checkins WHERE user_id = ? AND checkin_date = ?').get(user.id, date)) return null;
        const line = pickLine(MOOD_LINES, user.id, date);
        return en => ({ title: en ? '💭 How do you feel today?' : '💭 Hôm nay bạn cảm thấy thế nào?', body: line[en ? 1 : 0] });
      }
    });
  }
  if (on('remind_tasks')) {
    const morning = w.start + 30;
    const evening = Math.max(morning + 270, Math.min(18 * 60, end - 90));
    const deadlines = (id, dates) => list.push({
      id, view: 'planner', every: 0, max: 1,
      load: async () => {
        const tasks = await dueSoon(db, user.id, settings, dates);
        return tasks.length ? deadlineMessage(tasks, date) : null;
      }
    });
    if (within(morning, Math.min(end, morning + 240))) deadlines('deadline-am', [date, P.addDays(date, 1)]);
    if (within(evening, end)) deadlines('deadline-pm', [date]);
  }
  if (on('remind_overdue') && within(w.start + 120, end)) {
    list.push({ id: 'goal', view: 'goals', every: 0, max: 1, once: true, load: () => goalAtRisk(db, user.id, tz) });
  }
  return list;
}

/** Khoá ghi nhận đã gửi (bảng push_sent) của một lời nhắc trong extraReminders. */
const extraKey = (id, userId, date) => `extra-${id}|${userId}|${date}`;

/** Mã các công việc người dùng đã bỏ tích trong danh sách nhắc. */
function mutedTasks(settings) {
  try {
    const ids = JSON.parse((settings && settings.remind_off) || '[]');
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

module.exports = { extraReminders, extraKey, mutedTasks, NUDGE, MISSED, MAX_MISSED, NUDGE_GAPS, MISSED_GAPS, taskGap, taskMessage, inQuiet, pushTtl, GLASS_ML, GOAL_ML, PLAN, CHEER_WINDOW, isOff, planFor, clientPlan, wakeWindow, cheerSlot, waterNeeded, waterToday, isHardDay, waterMessage, cheerMessage };
