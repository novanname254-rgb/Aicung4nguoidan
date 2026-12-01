/**
 * Giao diện cảm xúc: bộ 9 khuôn mặt vẽ riêng (SVG phẳng), thang điểm 1–5 và biểu đồ xu hướng 7 ngày.
 * Mã cảm xúc (Happy, Tired...) là dữ liệu chính; emoji vẫn được lưu kèm để tương thích dữ liệu cũ nhưng không hiển thị.
 * Màu của từng cảm xúc nằm ở style.css ([data-mood-color]). Dùng L, tr, escapeHTML... của app.js.
 */
const MoodUI = (() => {
  const EMOJI = { Happy: '😊', Excited: '✨', Relaxed: '😌', Normal: '🙂', Tired: '🥱', Stressed: '😣', Sad: '😢', Anxious: '😰', Overwhelmed: '🌪️' };

  // ------------------------------------------------------------ khuôn mặt (khung 48×48, cùng nét 2.4, cùng mắt/má)
  const dots = '<circle class="mf-ink" cx="17" cy="20" r="2.5"/><circle class="mf-ink" cx="31" cy="20" r="2.5"/>';
  const cheeks = '<ellipse class="mf-cheek" cx="12.5" cy="27" rx="3.2" ry="2"/><ellipse class="mf-cheek" cx="35.5" cy="27" rx="3.2" ry="2"/>';
  const line = d => `<path class="mf-line" d="${d}"/>`;
  const mirror = part => part + `<g transform="translate(48 0) scale(-1 1)">${part}</g>`;
  const star = '<path class="mf-ink" d="M16 14.5l1.6 3.4 3.7.5-2.7 2.6.7 3.7-3.3-1.8-3.3 1.8.7-3.7-2.7-2.6 3.7-.5z"/>';
  const PARTS = {
    Happy: dots + cheeks + '<path class="mf-ink" d="M15 27.5h18c0 6-4 10-9 10s-9-4-9-10z"/><path class="mf-tongue" d="M18.5 35c1.5-2 3.4-2.8 5.5-2.8s4 .8 5.5 2.8c-1.5 1.6-3.400 2.500-5.500 2.500s-4-.9-5.500-2.500z"/>',
    Excited: mirror(star) + cheeks + '<path class="mf-ink" d="M14 28h20c0 6.500-4.500 11-10 11s-10-4.500-10-11z"/><path class="mf-white" d="M16 28h16v2.600H16z"/>',
    Relaxed: mirror(line('M13 19.500q4 4.500 8 0')) + cheeks + line('M17.500 30q6.500 5.500 13 0'),
    Normal: dots + line('M18 31.500q6 1.500 12 0'),
    Tired: mirror(line('M12.500 19.500h8.500') + '<path class="mf-ink" d="M14 20.500h5.500a2.750 2.750 0 0 1-5.500 0z"/>' + line('M14 25.500q2.750 1.500 5.500 0')) + '<ellipse class="mf-ink" cx="24" cy="33.500" rx="4" ry="4.800"/>',
    Stressed: mirror(line('M13.500 16.500l6.500 3.750-6.500 3.750')) + line('M15 34l3-3.500 3 3.500 3-3.500 3 3.500 3-3.500 3 3.500'),
    Sad: dots + mirror(line('M13 15.500q3-.5 6-3')) + line('M17.500 35q6.500-7 13 0') + '<path class="mf-drop" d="M34 24c2 3 3 4.500 3 6a3 3 0 0 1-6 0c0-1.500 1-3 3-6z"/>',
    Anxious: mirror('<circle class="mf-white" cx="16.500" cy="21" r="4.400"/><circle class="mf-ink" cx="17.200" cy="21.500" r="1.900"/>' + line('M12 14.500q3.500-.500 6.500-3')) + line('M16 33.500q2.700-3.500 5.400 0t5.400 0 5.200 0') + '<path class="mf-drop" d="M39 9c2 3 3 4.500 3 6a3 3 0 0 1-6 0c0-1.500 1-3 3-6z"/>',
    Overwhelmed: mirror('<path class="mf-line thin" d="M16 20.500a1.200 1.200 0 0 1 2.400 0a2.600 2.600 0 0 1-5.200 0a4 4 0 0 1 8 0a5 5 0 0 1-5 5"/>') + '<path class="mf-ink" d="M18 34.500c0-3.500 2.500-5 6-5s6 1.500 6 5c0 2-1.500 2.500-3 1.700-2-1-4-1-6 0-1.500.800-3 .300-3-1.700z"/>' + mirror(line('M12 13.500q3-2.500 6.500-1.500'))
  };

  function face(mood, size = 20) {
    const key = Object.hasOwn(PARTS, mood) ? mood : 'Normal';
    return `<svg class="mood-face" data-mood-color="${key}" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle class="mf-base" cx="24" cy="24" r="22"/><path class="mf-shine" d="M9 18C11 11 17 6.500 24 6.500"/>${PARTS[key]}</svg>`;
  }

  /** Tên cảm xúc, dùng đúng chữ trong phiếu chọn ở mọi trang. */
  const name = mood => (Object.hasOwn(PARTS, mood) ? t(`mood${mood}`) : tr(mood));

  /** Nhãn cảm xúc: khuôn mặt + tên. */
  const label = (mood, size = 18) => `<span class="mood-label">${face(mood, size)}<span>${escapeHTML(name(mood))}</span></span>`;

  /** Một chỉ số thang 5 trong danh sách lịch sử; bỏ trống thì ghi rõ "Chưa đánh giá". */
  const stat = (title, value) => `<div><dt>${title}</dt>${value ? `<dd>${Number(value)}/5</dd>` : `<dd class="stat-missing">${L('Chưa đánh giá', 'Not rated')}</dd>`}</div>`;

  /** Nảy nhẹ khi người dùng chọn (không chạy lúc tự điền dữ liệu cũ). */
  function bindPicker(grid) {
    grid.addEventListener('change', e => {
      const card = e.target.closest('.mood-option-btn');
      if (!card) return;
      grid.querySelectorAll('.pop').forEach(el => el.classList.remove('pop'));
      void card.offsetWidth; // chạy lại hiệu ứng nếu chọn lại cùng một thẻ
      card.classList.add('pop');
    });
    grid.addEventListener('animationend', e => e.target.closest('.mood-option-btn')?.classList.remove('pop'));
  }

  /** Thang 1–5: bấm lại số đang chọn (hoặc phím Delete / Backspace) để bỏ trống. */
  function bindScales(form, onChange) {
    form.querySelectorAll('.score-scale input').forEach(input => {
      let wasChecked = false;
      const clear = () => { input.checked = false; onChange(input.name); };
      input.closest('label').addEventListener('pointerdown', () => { wasChecked = input.checked; });
      input.addEventListener('click', () => { if (wasChecked) clear(); wasChecked = false; });
      input.addEventListener('change', () => onChange(input.name));
      input.addEventListener('keydown', e => {
        wasChecked = false;
        if ((e.key === 'Delete' || e.key === 'Backspace') && input.checked) { e.preventDefault(); clear(); }
      });
    });
  }

  // ------------------------------------------------------------ xu hướng 7 ngày: căng thẳng & động lực
  const SERIES = [
    { key: 'stress_level', cls: 'stress', name: () => L('Căng thẳng', 'Stress') },
    { key: 'motivation_level', cls: 'motivation', name: () => L('Động lực', 'Motivation') }
  ];
  const HEIGHT = 176;
  let trendDays = null;
  let trendWidth = 0;
  let observer = null;

  const score = v => { const n = Number(v); return n >= 1 && n <= 5 ? n : null; };

  function renderTrend(records) {
    const box = document.getElementById('moodTrend');
    if (!box) return;
    const byDate = new Map(records.map(r => [r.checkin_date, r]));
    const today = todayLocal();
    trendDays = Array.from({ length: 7 }, (_, i) => {
      const date = addDaysStr(today, i - 6);
      const r = byDate.get(date);
      return { date, stress_level: r ? score(r.stress_level) : null, motivation_level: r ? score(r.motivation_level) : null };
    });
    if (!observer && 'ResizeObserver' in window) {
      observer = new ResizeObserver(() => { if (box.clientWidth && box.clientWidth !== trendWidth) drawTrend(box); });
      observer.observe(box);
    }
    drawTrend(box);
  }

  function drawTrend(box) {
    if (!trendDays) return;
    trendWidth = box.clientWidth;
    const days = trendDays;
    const logged = days.filter(d => d.stress_level || d.motivation_level).length;
    if (!logged) {
      box.innerHTML = `<div class="trend-empty">${face('Normal', 40)}<p>${L('7 ngày qua chưa có điểm nào. Chấm điểm căng thẳng và động lực để thấy xu hướng.', 'No scores in the last 7 days. Rate your stress and motivation to see a trend.')}</p></div>`;
      return;
    }
    const W = Math.max(240, trendWidth || 360);
    const left = 22, right = 76, top = 12, bottom = 26;
    const x = i => left + 8 + (i * (W - left - right - 8)) / 6;
    const y = v => top + ((5 - v) * (HEIGHT - top - bottom)) / 4;
    const at = (s, i) => days[i][s.key];
    const tie = i => at(SERIES[0], i) !== null && at(SERIES[0], i) === at(SERIES[1], i);

    const grid = [1, 2, 3, 4, 5].map(v => `<line class="trend-grid" x1="${left}" x2="${W - right + 8}" y1="${y(v)}" y2="${y(v)}"/><text class="trend-text" x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
    const ticks = days.map((d, i) => `<text class="trend-text" x="${x(i)}" y="${HEIGHT - 6}" text-anchor="middle">${W < 340 ? d.date.slice(8) : fmtDM(d.date)}</text>`).join('');
    // Ngày không có điểm để trống, không nối qua. Đoạn hai đường trùng nhau: đường trên vẽ nét đứt để vẫn thấy đường dưới.
    const lines = SERIES.map((s, n) => days.slice(1).map((_, i) => (at(s, i) === null || at(s, i + 1) === null ? ''
      : `<line class="trend-line ${s.cls}${n && tie(i) && tie(i + 1) ? ' shared' : ''}" x1="${x(i)}" y1="${y(at(s, i))}" x2="${x(i + 1)}" y2="${y(at(s, i + 1))}"/>`)).join('')).join('');
    // Hai điểm trùng nhau: vòng ngoài là động lực, chấm trong là căng thẳng
    const marks = days.map((_, i) => (tie(i)
      ? `<circle class="trend-dot motivation" cx="${x(i)}" cy="${y(at(SERIES[1], i))}" r="7"/><circle class="trend-dot stress" cx="${x(i)}" cy="${y(at(SERIES[0], i))}" r="4"/>`
      : SERIES.map(s => (at(s, i) === null ? '' : `<circle class="trend-dot ${s.cls}" cx="${x(i)}" cy="${y(at(s, i))}" r="4.5"/>`)).join(''))).join('');
    // Tên ở cuối đường, chỉ khi cả hai cùng kết thúc một ngày và không đè nhau (không thì đã có chú giải)
    const lastOf = s => days.reduce((m, d, i) => (d[s.key] === null ? m : i), -1);
    const [endA, endB] = SERIES.map(lastOf);
    const endLabels = endA === endB && endA >= 0 && !tie(endA)
      ? SERIES.map(s => `<text class="trend-text strong" x="${x(endA) + 11}" y="${y(at(s, endA)) + 4}">${s.name()}</text>`).join('') : '';

    const average = s => {
      const values = days.map(d => d[s.key]).filter(v => v !== null);
      return values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null;
    };
    const valueText = v => (v === null ? L('Chưa đánh giá', 'Not rated') : `${v}/5`);
    const legend = SERIES.map(s => {
      const avg = average(s);
      return `<span><i class="trend-key ${s.cls}"></i>${s.name()} <b>${avg === null ? valueText(null) : `${L('TB', 'avg')} ${avg}`}</b></span>`;
    }).join('');

    box.innerHTML = `
      <div class="trend-legend">${legend}</div>
      <div class="trend-plot" tabindex="0" role="group" aria-label="${L('Biểu đồ căng thẳng và động lực trong 7 ngày qua. Dùng phím mũi tên trái, phải để xem từng ngày.', 'Stress and motivation over the last 7 days. Use the left and right arrow keys to read each day.')}">
        <svg width="${W}" height="${HEIGHT}" viewBox="0 0 ${W} ${HEIGHT}" aria-hidden="true">${grid}${ticks}<line class="trend-cross" y1="${top}" y2="${HEIGHT - bottom}" visibility="hidden"/>${lines}${marks}${endLabels}</svg>
        <div class="trend-tip" role="status" hidden></div>
      </div>
      ${logged < 2 ? `<p class="trend-note">${L('Mới có điểm của 1 ngày. Ghi thêm để thấy xu hướng.', 'Only 1 day has scores so far. Add more to see a trend.')}</p>` : ''}
      <details class="trend-table">
        <summary>${L('Xem bảng số liệu', 'View as table')}</summary>
        <table>
          <thead><tr><th scope="col">${L('Ngày', 'Date')}</th>${SERIES.map(s => `<th scope="col">${s.name()}</th>`).join('')}</tr></thead>
          <tbody>${days.map(d => `<tr><th scope="row">${fmtDM(d.date)}</th>${SERIES.map(s => `<td class="${d[s.key] === null ? 'stat-missing' : ''}">${valueText(d[s.key])}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </details>`;

    const plot = box.querySelector('.trend-plot');
    const tip = box.querySelector('.trend-tip');
    const cross = box.querySelector('.trend-cross');
    let current = -1;
    const show = i => {
      if (i === current) return;
      current = i;
      cross.setAttribute('x1', x(i));
      cross.setAttribute('x2', x(i));
      cross.setAttribute('visibility', 'visible');
      tip.innerHTML = `<strong>${fmtDMY(days[i].date)}</strong>` + SERIES.map(s => `<span><i class="trend-key ${s.cls}"></i><b>${valueText(days[i][s.key])}</b> ${s.name()}</span>`).join('');
      tip.hidden = false;
      const w = tip.offsetWidth;
      const gap = 12;
      tip.style.left = `${Math.max(0, x(i) + gap + w <= plot.clientWidth ? x(i) + gap : x(i) - gap - w)}px`;
    };
    const hide = () => { current = -1; tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    const onPointer = e => {
      const px = e.clientX - plot.getBoundingClientRect().left;
      show(Math.max(0, Math.min(6, Math.round(((px - x(0)) / (x(6) - x(0))) * 6))));
    };
    plot.addEventListener('pointermove', onPointer);
    plot.addEventListener('pointerdown', onPointer);
    plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
    plot.addEventListener('focus', () => { if (current < 0 && plot.matches(':focus-visible')) show(6); });
    plot.addEventListener('blur', hide);
    plot.addEventListener('keydown', e => {
      if (e.key === 'Escape') return hide();
      const next = { ArrowLeft: current < 0 ? 6 : current - 1, ArrowRight: current < 0 ? 6 : current + 1, Home: 0, End: 6 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      show(Math.max(0, Math.min(6, next)));
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-mood-face]').forEach(el => { el.innerHTML = face(el.dataset.moodFace, Number(el.dataset.size) || 44); });
    document.querySelectorAll('.mood-picker-grid').forEach(bindPicker);
  });

  return { EMOJI, face, name, label, stat, bindScales, renderTrend };
})();
