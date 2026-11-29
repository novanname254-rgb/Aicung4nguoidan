/**
 * Kiểm tra mục tiêu có thực tế không, bằng luật cố định (không phụ thuộc AI).
 * - impossible: vượt thang điểm (IELTS 10.0, TOEIC 1000, JLPT N0...). Không lập lịch cho mục tiêu này.
 * - unrealistic: làm được nhưng quá nhanh so với thời hạn (giảm 10 kg trong 2 tuần, IELTS 5.0 → 8.0 trong 1 tháng).
 * Trả về null nếu không thấy vấn đề. AI vẫn tự xét thêm những trường hợp luật không bắt được.
 */

const DAY = 86400000;

// Thang điểm các kỳ thi phổ biến: max, bước điểm, mức tăng hợp lý mỗi tuần khi học đều
const EXAMS = {
  ielts: { name: 'IELTS', re: /\bielts\b/, min: 0, max: 9, step: 0.5, perWeek: 0.5 / 6, fmt: n => n.toFixed(1) },
  toeic: { name: 'TOEIC', re: /\btoeic\b/, min: 10, max: 990, step: 5, perWeek: 25, fmt: n => String(n) },
  toefl: { name: 'TOEFL iBT', re: /\btoefl\b/, min: 0, max: 120, step: 1, perWeek: 2, fmt: n => String(n) },
  sat: { name: 'SAT', re: /\bsat\b/, min: 400, max: 1600, step: 10, perWeek: 15, fmt: n => String(n) }
};

const roundTo = (n, step) => Math.round(n / step) * step;

/** Gợi ý giữ nguyên câu người dùng gõ, chỉ thay con số: "Luyện IELTS lên 10" → "Luyện IELTS lên 7.0". */
function swapNumber(original, from, to, after = 0) {
  const src = String(original || '').trim();
  const re = new RegExp(String(from).replace('.', '[.,]') + '(?![\\d.,])', 'g');
  let last = null, m;
  while ((m = re.exec(src))) if (m.index >= after) last = m;
  return last ? src.slice(0, last.index) + to + src.slice(last.index + last[0].length) : null;
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/**
 * Điểm ngay sau tên kỳ thi: "ielts 7.0" → [7]; "ielts 5.5 lên 7.0" / "ielts từ 5.5 → 7" → [5.5, 7];
 * "luyện ielts lên 10" → [10]. Không lấy các số ở xa (ngày tháng, số phút...).
 */
function numbersAfter(s, re) {
  const m = s.match(re);
  if (!m) return [];
  const tail = s.slice(m.index + m[0].length, m.index + m[0].length + 60);
  const n = '(\\d+(?:\\.\\d+)?)';
  const r = tail.match(new RegExp(`^[^\\d/]{0,14}?${n}(?:\\s*(?:lên|->|→|to|đến|tới|–|-)\\s*(?:band\\s*)?${n})?(?![\\d/])`));
  if (!r) return [];
  // "học IELTS mỗi ngày 60 phút": số đi kèm đơn vị thời gian / lượng thì không phải điểm
  const after = tail.slice(r.index + r[0].length);
  if (/^\s*(phút|giờ|tiếng|ngày|tuần|tháng|năm|buổi|lần|bài|đề|câu|từ|min|hour|day|week|month|year|time|test|%|kg)/.test(after)) return [];
  return [r[1], r[2]].filter(Boolean).map(Number);
}

function weeksUntil(deadline, today) {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return null;
  const days = (Date.parse(deadline) - Date.parse(today)) / DAY;
  return days > 0 ? days / 7 : null;
}

function durationWeeks(s) {
  const m = s.match(/(?:trong|sau|within|in)\s*(\d+(?:\.\d+)?)\s*(ngày|tuần|tháng|days?|weeks?|months?)/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2];
  return /ngày|day/.test(unit) ? n / 7 : /tháng|month/.test(unit) ? n * 4.3 : n;
}

const timeText = (weeks, en) => {
  if (weeks >= 8) { const mo = Math.round(weeks / 4.3); return en ? `${mo} month${mo > 1 ? 's' : ''}` : `${mo} tháng`; }
  if (weeks >= 2) { const w = Math.round(weeks); return en ? `${w} weeks` : `${w} tuần`; }
  const d = Math.max(1, Math.round(weeks * 7)); return en ? `${d} day${d > 1 ? 's' : ''}` : `${d} ngày`;
};

/**
 * @param {object} p
 * @param {string} p.text     mục tiêu người dùng gõ (VD "IELTS 10.0", "giảm 10kg trong 2 tuần")
 * @param {string} [p.current] trình độ hiện tại (VD "5.5")
 * @param {string} [p.deadline] YYYY-MM-DD
 * @param {string} p.today    YYYY-MM-DD
 * @param {string} [p.language] vi | en
 * @returns {null | { level: 'impossible'|'unrealistic', message: string, suggestions: string[] }}
 */
function checkGoal({ text, current = '', deadline = '', today, language = 'vi' } = {}) {
  const en = language === 'en';
  const s = String(text || '').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
  if (!s.trim()) return null;
  const weeks = weeksUntil(deadline, today) ?? durationWeeks(s);

  // ---- Kỳ thi có thang điểm
  for (const ex of Object.values(EXAMS)) {
    if (!ex.re.test(s)) continue;
    const nums = numbersAfter(s, ex.re);
    if (!nums.length) continue;
    const target = nums[nums.length - 1];
    const rawTarget = (String(text).replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?/g) || []).reverse().find(x => Number(x) === target) || String(target);
    const cur = Number(String(current).replace(',', '.').match(/\d+(?:\.\d+)?/)?.[0] ?? (nums.length > 1 ? nums[0] : NaN));
    if (target > ex.max) {
      const best = Number.isFinite(cur) && cur < ex.max ? clamp(roundTo(cur + (weeks ? ex.perWeek * weeks : ex.perWeek * 12), ex.step), cur + ex.step, ex.max) : null;
      const picks = [...new Set([best, roundTo(ex.max * 0.78, ex.step), roundTo(ex.max * 0.83, ex.step), ex.max].filter(n => n != null))].slice(0, 3);
      return {
        level: 'impossible',
        message: en
          ? `${ex.name} only goes up to ${ex.fmt(ex.max)}, so ${ex.fmt(target)} doesn't exist. Pick a target on the real scale.`
          : `${ex.name} cao nhất là ${ex.fmt(ex.max)}, không có mức ${ex.fmt(target)}. Bạn chọn một mục tiêu trong thang điểm thật nhé.`,
        suggestions: picks.map(n => swapNumber(text, rawTarget, ex.fmt(n)) || `${ex.name} ${ex.fmt(n)}`)
      };
    }
    if (ex.name === 'IELTS' && Math.abs(roundTo(target, 0.5) - target) > 1e-9) {
      const lo = Math.floor(target * 2) / 2, hi = Math.ceil(target * 2) / 2;
      return {
        level: 'impossible',
        message: en
          ? `IELTS bands go in steps of 0.5, so there is no ${target}. Did you mean ${lo.toFixed(1)} or ${hi.toFixed(1)}?`
          : `IELTS chấm theo bước 0.5 nên không có mức ${target}. Ý bạn là ${lo.toFixed(1)} hay ${hi.toFixed(1)}?`,
        suggestions: [lo, hi].filter(n => n <= 9).map(n => swapNumber(text, rawTarget, n.toFixed(1)) || `IELTS ${n.toFixed(1)}`)
      };
    }
    if (target < ex.min) continue;
    // Tăng quá nhanh so với thời hạn (chỉ xét khi biết trình độ hiện tại và thời hạn)
    if (Number.isFinite(cur) && weeks && target > cur) {
      const realistic = clamp(roundTo(cur + ex.perWeek * weeks, ex.step), cur + ex.step, ex.max);
      if (target > realistic + ex.step / 2 && target - cur > ex.perWeek * weeks * 1.5) {
        return {
          level: 'unrealistic',
          message: en
            ? `From ${ex.fmt(cur)} to ${ex.fmt(target)} in ${timeText(weeks, true)} is too fast for most learners. About ${ex.fmt(realistic)} is realistic in that time; aim higher with a later deadline.`
            : `Từ ${ex.fmt(cur)} lên ${ex.fmt(target)} trong ${timeText(weeks)} là quá nhanh với đa số người học. Trong thời gian đó, khoảng ${ex.fmt(realistic)} là thực tế; muốn cao hơn thì lùi hạn chót.`,
          suggestions: [swapNumber(text, rawTarget, ex.fmt(realistic)) || `${ex.name} ${ex.fmt(realistic)}`]
        };
      }
    }
  }

  // ---- JLPT N1–N5, HSK 1–9
  const jlpt = s.match(/\bjlpt\s*n?\s*(\d+)|\bn(\d+)\b(?=[^a-z]*jlpt)/);
  if (jlpt) {
    const lvl = Number(jlpt[1] ?? jlpt[2]);
    if (lvl < 1 || lvl > 5) return {
      level: 'impossible',
      message: en ? `JLPT has levels N5 (easiest) to N1 (hardest); there is no N${lvl}.` : `JLPT chỉ có từ N5 (dễ nhất) đến N1 (khó nhất), không có N${lvl}.`,
      suggestions: ['JLPT N4', 'JLPT N3', 'JLPT N2']
    };
  }
  const hsk = s.match(/\bhsk\s*(\d+)/);
  if (hsk && (Number(hsk[1]) < 1 || Number(hsk[1]) > 9)) return {
    level: 'impossible',
    message: en ? `HSK has levels 1 to 9; there is no HSK ${hsk[1]}.` : `HSK chỉ có cấp 1 đến 9, không có HSK ${hsk[1]}.`,
    suggestions: ['HSK 3', 'HSK 4', 'HSK 5']
  };

  // ---- Điểm thi thang 10 (thi tổ hợp / xét tuyển thì tối đa 30)
  const goalVerb = /(đạt|lên|được|mục tiêu|muốn|target|get|reach|score)/.test(s);
  const examName = Object.values(EXAMS).some(ex => ex.re.test(s)) || /\b(jlpt|hsk|gpa|vstep)\b/.test(s);
  const pts = s.match(/(\d+(?:\.\d+)?)\s*(?:điểm|đ\b|\/\s*10\b)/);
  if (goalVerb && !examName && pts) {
    const n = Number(pts[1]);
    const combo = /(khối|tổ hợp|xét tuyển|tổng|3 môn|ba môn)/.test(s);
    const max = combo ? 30 : 10;
    if (n > max) return {
      level: 'impossible',
      message: en
        ? `${combo ? 'A three-subject total' : 'A test on the 10-point scale'} can't go above ${max}, so ${n} isn't possible.`
        : `${combo ? 'Tổng điểm 3 môn' : 'Điểm thi thang 10'} tối đa là ${max}, không thể đạt ${n} điểm.`,
      suggestions: (combo ? [24, 27] : [8, 9]).map(v => swapNumber(text, pts[1], String(v)) || (en ? `Score ${v}` : `Đạt ${v} điểm`))
    };
  }

  // ---- Giảm cân: an toàn khoảng 0,5–1 kg mỗi tuần
  const kg = s.match(/(?:giảm|bớt|lose|drop)\s*(?:cân\s*)?(\d+(?:\.\d+)?)\s*(?:kg|ký|kí|cân)/);
  if (kg && weeks) {
    const amount = Number(kg[1]);
    if (amount / weeks > 1.2) {
      const safe = Math.max(0.5, Math.round(weeks * 1 * 2) / 2);
      const need = Math.ceil(amount);
      return {
        level: 'unrealistic',
        message: en
          ? `Losing ${amount} kg in ${timeText(weeks, true)} is too fast to be safe. About 0.5–1 kg a week is healthy: around ${safe} kg in that time, or ${need} weeks for ${amount} kg.`
          : `Giảm ${amount} kg trong ${timeText(weeks)} là quá nhanh và không an toàn. Mức lành mạnh là 0,5–1 kg mỗi tuần: khoảng ${safe} kg trong thời gian đó, hoặc cần ${need} tuần cho ${amount} kg.`,
        suggestions: [swapNumber(text, kg[1], String(safe)) || (en ? `Lose ${safe} kg` : `Giảm ${safe} kg`)]
      };
    }
  }

  // ---- "Thành thạo / lưu loát" một ngôn ngữ trong vài tuần
  if (/(thành thạo|thông thạo|lưu loát|trôi chảy|fluent)/.test(s) && weeks && weeks < 12) {
    return {
      level: 'unrealistic',
      message: en
        ? `Becoming fluent takes many months, not ${timeText(weeks, true)}. In that time a clear, smaller target works better, like holding a 5-minute conversation on daily topics.`
        : `Để nói lưu loát cần nhiều tháng, không phải ${timeText(weeks)}. Trong thời gian này nên đặt mục tiêu nhỏ và đo được, ví dụ nói chuyện 5 phút về chủ đề hằng ngày.`,
      suggestions: en ? ['Hold a 5-minute conversation on daily topics'] : ['Nói chuyện 5 phút về chủ đề hằng ngày']
    };
  }

  return null;
}

module.exports = { checkGoal };
