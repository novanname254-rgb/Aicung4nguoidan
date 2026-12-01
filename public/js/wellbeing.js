/**
 * Điểm "Thân & tâm hôm nay" (0–100). Chỉ là gợi ý để tự chăm sóc, không phải đánh giá y khoa.
 *
 * - Bốn chỉ số có trọng số bằng nhau, mỗi chỉ số quy ra 0–100: giấc ngủ, năng lượng, căng thẳng (đảo ngược), tâm trạng.
 *   Chỉ tính những gì đã ghi HÔM NAY; chỉ số chưa ghi được bỏ ra, không tự đặt số.
 * - Số việc hoàn thành KHÔNG làm tăng điểm: làm được nhiều việc không có nghĩa là đang khoẻ.
 * - Có dấu hiệu cần chú ý thì điểm bị giới hạn, nên chỉ số tốt không thể che dấu hiệu xấu:
 *   1 dấu hiệu: tối đa 74 · 2 dấu hiệu: tối đa 59 · từ 3 dấu hiệu, hoặc căng thẳng 5/5, hoặc "Quá tải": tối đa 44.
 */
const Wellbeing = (() => {
  const MOOD_POINTS = { Happy: 100, Excited: 95, Relaxed: 100, Normal: 70, Tired: 35, Stressed: 25, Sad: 30, Anxious: 25, Overwhelmed: 10 };
  const HARD_MOODS = ['Tired', 'Stressed', 'Sad', 'Anxious', 'Overwhelmed'];
  const TOTAL = 4;
  const scale = v => { const n = Number(v); return n >= 1 && n <= 5 ? n : null; };
  const sleepPoints = h => (h < 5 ? 15 : h < 6 ? 40 : h < 7 ? 70 : h <= 9 ? 100 : h <= 10 ? 80 : 60);

  /** { sleep, energy, stress, mood } → { score, level, parts, signals, cap }. score = null khi chưa ghi gì. */
  function assess({ sleep, energy, stress, mood }) {
    const hours = Number(sleep) > 0 ? Number(sleep) : null;
    const e = scale(energy), s = scale(stress);
    const m = Object.prototype.hasOwnProperty.call(MOOD_POINTS, mood) ? mood : null;
    const parts = {
      sleep: hours === null ? null : sleepPoints(hours),
      energy: e === null ? null : (e - 1) * 25,
      stress: s === null ? null : (5 - s) * 25,
      mood: m === null ? null : MOOD_POINTS[m]
    };
    const known = Object.values(parts).filter(v => v !== null);
    if (!known.length) return { score: null, level: 'none', parts, signals: [], cap: 100, known: 0, total: TOTAL };

    const signals = [];
    if (s !== null && s >= 4) signals.push('stress');
    if (m && HARD_MOODS.includes(m)) signals.push('mood');
    if (e !== null && e <= 2) signals.push('energy');
    if (hours !== null && hours < 6) signals.push('sleep');
    const severe = signals.length >= 3 || s === 5 || m === 'Overwhelmed';
    const cap = severe ? 44 : signals.length === 2 ? 59 : signals.length === 1 ? 74 : 100;
    const average = Math.round(known.reduce((a, b) => a + b, 0) / known.length);
    const score = Math.min(average, cap);
    const level = score < 45 ? 'overload' : score < 60 ? 'rest' : score < 75 ? 'watch' : known.length < 3 ? 'partial' : 'good';
    return { score, average, level, parts, signals, cap, known: known.length, total: TOTAL };
  }

  return { assess };
})();
if (typeof module !== 'undefined') module.exports = Wellbeing;
