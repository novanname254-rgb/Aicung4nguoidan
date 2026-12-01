/**
 * Mẫu thời gian biểu theo nghề ("Thiết lập nhanh một lần").
 * - JOB_TEMPLATES: nghề -> các mẫu { key, name: [tiếng Việt, English], blocks }. Mẫu đầu tiên là mẫu mặc định.
 * - Mục "Khác (tự điền giờ)" không nằm ở đây: xem customTemplate trong server/planning.js.
 * Mỗi mẫu phải không trùng giờ, ngủ từ 7 giờ và không có ngày nào học / làm quá 10 giờ.
 * Thêm nhãn mới thì thêm bản tiếng Anh vào public/js/i18n-auto.js.
 */

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKEND = ['sat', 'sun'];
const MON_SAT = [...WEEKDAYS, 'sat'];
const ALL = [...WEEKDAYS, ...WEEKEND];
const ODD = ['mon', 'wed', 'fri'];
const EVEN = ['tue', 'thu', 'sat'];
const b = (block_type, label, start_time, end_time, days = ALL) => ({ block_type, label, start_time, end_time, days });

const JOB_TEMPLATES = {
  student: [
    { key: 'student', name: ['Học buổi sáng', 'Morning classes'], blocks: [
      b('sleep', 'Ngủ', '22:30', '06:00'), b('meal', 'Ăn sáng', '06:15', '06:45'),
      b('school', 'Học trên lớp', '07:00', '11:30', WEEKDAYS), b('meal', 'Ăn trưa & nghỉ', '11:30', '13:00'),
      b('exercise', 'Vận động', '16:30', '17:15', [...ODD, 'sat']), b('extra_class', 'Học thêm', '17:30', '19:00', ['tue', 'thu']),
      b('meal', 'Ăn tối', '19:00', '19:45'), b('study', 'Tự học', '20:00', '21:30', [...WEEKDAYS, 'sun']), b('leisure', 'Giải trí', '21:30', '22:15')
    ] },
    { key: 'student_afternoon', name: ['Học buổi chiều', 'Afternoon classes'], blocks: [
      b('sleep', 'Ngủ', '22:30', '06:30'), b('meal', 'Ăn sáng', '06:45', '07:15'), b('study', 'Tự học', '08:00', '10:00', MON_SAT),
      b('meal', 'Ăn trưa & nghỉ', '11:15', '12:30'), b('school', 'Học trên lớp', '13:00', '17:15', WEEKDAYS),
      b('exercise', 'Vận động', '17:30', '18:15'), b('meal', 'Ăn tối', '18:45', '19:30'), b('leisure', 'Giải trí', '20:30', '21:45')
    ] },
    { key: 'student_fullday', name: ['Học cả ngày (bán trú)', 'Full-day school'], blocks: [
      b('sleep', 'Ngủ', '22:00', '06:00'), b('meal', 'Ăn sáng', '06:15', '06:45'),
      b('school', 'Học trên lớp', '07:15', '11:15', WEEKDAYS), b('meal', 'Ăn trưa & nghỉ', '11:15', '13:15'),
      b('school', 'Học buổi chiều', '13:30', '16:30', WEEKDAYS), b('exercise', 'Vận động', '17:00', '17:45', [...ODD, 'sun']),
      b('meal', 'Ăn tối', '18:30', '19:15'), b('study', 'Tự học', '19:30', '20:45', WEEKDAYS), b('leisure', 'Giải trí', '21:00', '21:45')
    ] }
  ],
  university: [
    { key: 'university', name: ['Học buổi sáng', 'Morning classes'], blocks: [
      b('sleep', 'Ngủ', '23:30', '07:00'), b('meal', 'Ăn sáng', '07:15', '07:45'), b('school', 'Lên lớp', '08:00', '11:30', WEEKDAYS),
      b('meal', 'Ăn trưa', '11:45', '12:45'), b('exercise', 'Tập luyện', '17:30', '18:30', ODD), b('meal', 'Ăn tối', '18:45', '19:30'),
      b('study', 'Tự học', '19:45', '22:00'), b('leisure', 'Giải trí', '22:00', '23:00')
    ] },
    { key: 'university_parttime', name: ['Vừa học vừa làm thêm', 'Study with a part-time job'], blocks: [
      b('sleep', 'Ngủ', '23:15', '06:45'), b('meal', 'Ăn sáng', '07:00', '07:30'), b('school', 'Lên lớp', '07:45', '11:30', WEEKDAYS),
      b('meal', 'Ăn trưa', '11:45', '12:45'), b('study', 'Tự học', '14:00', '16:00', WEEKDAYS), b('meal', 'Ăn tối', '17:00', '17:40'),
      b('work', 'Làm thêm', '18:00', '21:30', ODD), b('work', 'Ca làm cuối tuần', '13:00', '16:45', ['sat']),
      b('exercise', 'Tập luyện', '18:00', '19:00', ['tue', 'thu', 'sun']), b('leisure', 'Giải trí', '22:00', '23:00')
    ] }
  ],
  worker: [
    { key: 'worker', name: ['Giờ hành chính', 'Office hours'], blocks: [
      b('sleep', 'Ngủ', '23:00', '06:30'), b('meal', 'Ăn sáng', '06:45', '07:15'), b('commute', 'Đi làm', '07:30', '08:00', WEEKDAYS),
      b('work', 'Làm việc buổi sáng', '08:00', '12:00', WEEKDAYS), b('meal', 'Ăn trưa & nghỉ', '12:00', '13:00'),
      b('work', 'Làm việc buổi chiều', '13:00', '17:00', WEEKDAYS), b('commute', 'Về nhà', '17:00', '17:30', WEEKDAYS),
      b('exercise', 'Tập luyện', '17:45', '18:30', EVEN), b('meal', 'Ăn tối', '18:30', '19:15'),
      b('study', 'Học / phát triển bản thân', '20:00', '21:15', ['mon', 'wed']), b('leisure', 'Giải trí & gia đình', '21:30', '22:45')
    ] },
    { key: 'worker_morning', name: ['Ca sáng (6:00–14:00)', 'Morning shift (6:00–14:00)'], blocks: [
      b('sleep', 'Ngủ', '21:15', '04:45'), b('meal', 'Ăn sáng', '05:00', '05:25'), b('commute', 'Đi làm', '05:30', '06:00', MON_SAT),
      b('work', 'Ca sáng', '06:00', '10:30', MON_SAT), b('meal', 'Ăn giữa ca', '10:30', '11:00'), b('work', 'Ca sáng (tiếp)', '11:00', '14:00', MON_SAT),
      b('commute', 'Về nhà', '14:00', '14:30', MON_SAT), b('rest', 'Nghỉ ngơi', '14:45', '15:30'), b('exercise', 'Tập luyện', '16:30', '17:15', ODD),
      b('meal', 'Ăn tối', '18:00', '18:45'), b('leisure', 'Giải trí & gia đình', '19:15', '20:45')
    ] },
    { key: 'worker_afternoon', name: ['Ca chiều (14:00–22:00)', 'Afternoon shift (14:00–22:00)'], blocks: [
      b('sleep', 'Ngủ', '23:45', '07:45'), b('meal', 'Ăn sáng', '08:00', '08:30'), b('exercise', 'Tập luyện', '09:00', '09:45', ODD),
      b('housework', 'Việc nhà', '10:00', '11:00', EVEN), b('meal', 'Ăn trưa & nghỉ', '12:00', '13:15'),
      b('commute', 'Đi làm', '13:30', '14:00', MON_SAT), b('work', 'Ca chiều', '14:00', '18:00', MON_SAT), b('meal', 'Ăn giữa ca', '18:00', '18:30'),
      b('work', 'Ca chiều (tiếp)', '18:30', '22:00', MON_SAT), b('commute', 'Về nhà', '22:00', '22:30', MON_SAT), b('leisure', 'Giải trí', '22:45', '23:30')
    ] },
    { key: 'worker_parent', name: ['Đi làm và có con nhỏ', 'Working with young children'], blocks: [
      b('sleep', 'Ngủ', '22:30', '05:45'), b('family', 'Chuẩn bị cho con', '05:45', '06:30', WEEKDAYS), b('meal', 'Ăn sáng', '06:30', '07:00'),
      b('commute', 'Đưa con & đi làm', '07:15', '08:00', WEEKDAYS), b('work', 'Làm việc buổi sáng', '08:00', '12:00', WEEKDAYS),
      b('meal', 'Ăn trưa & nghỉ', '12:00', '13:00'), b('work', 'Làm việc buổi chiều', '13:00', '16:45', WEEKDAYS),
      b('commute', 'Đón con & về nhà', '16:45', '17:30', WEEKDAYS), b('meal', 'Ăn tối', '18:30', '19:15'),
      b('family', 'Chăm con buổi tối', '19:30', '20:30'), b('leisure', 'Thời gian cho mình', '21:00', '22:00'),
      b('exercise', 'Vận động cùng gia đình', '08:00', '09:00', WEEKEND)
    ] }
  ],
  freelancer: [
    { key: 'freelancer', name: ['Làm việc ban ngày', 'Daytime work'], blocks: [
      b('sleep', 'Ngủ', '23:30', '07:00'), b('meal', 'Ăn sáng', '07:30', '08:00'), b('work', 'Làm dự án chính', '09:00', '12:00', WEEKDAYS),
      b('meal', 'Ăn trưa & nghỉ', '12:00', '13:30'), b('work', 'Khách hàng & email', '14:00', '15:15', WEEKDAYS), b('rest', 'Nghỉ giải lao', '15:15', '15:45', WEEKDAYS),
      b('work', 'Hoàn thiện dự án', '15:45', '17:15', WEEKDAYS), b('exercise', 'Tập luyện', '17:30', '18:15', ODD), b('meal', 'Ăn tối', '18:45', '19:30'),
      b('study', 'Nâng cao kỹ năng', '20:00', '21:15', ['tue', 'thu']), b('leisure', 'Giải trí & gia đình', '21:30', '22:45')
    ] },
    { key: 'freelancer_evening', name: ['Làm việc buổi chiều và tối', 'Afternoon and evening work'], blocks: [
      b('sleep', 'Ngủ', '01:00', '08:45'), b('meal', 'Ăn sáng', '09:15', '09:45'), b('exercise', 'Tập luyện', '10:15', '11:00', [...ODD, 'sat']),
      b('meal', 'Ăn trưa & nghỉ', '12:15', '13:30'), b('work', 'Khách hàng & email', '14:00', '15:30', WEEKDAYS),
      b('work', 'Làm dự án chính', '16:00', '18:30', WEEKDAYS), b('meal', 'Ăn tối', '18:45', '19:30'),
      b('work', 'Hoàn thiện dự án', '20:30', '22:30', WEEKDAYS), b('leisure', 'Giải trí', '23:00', '23:59')
    ] },
    { key: 'freelancer_seller', name: ['Bán hàng online', 'Online seller'], blocks: [
      b('sleep', 'Ngủ', '23:30', '07:00'), b('meal', 'Ăn sáng', '07:15', '07:45'), b('work', 'Trả lời khách & chốt đơn', '08:30', '10:30', MON_SAT),
      b('work', 'Đóng gói & gửi hàng', '10:45', '12:00', MON_SAT), b('meal', 'Ăn trưa & nghỉ', '12:00', '13:30'),
      b('work', 'Chụp ảnh & đăng bài', '14:30', '16:30', MON_SAT), b('exercise', 'Vận động', '17:15', '18:00', [...ODD, 'sun']),
      b('meal', 'Ăn tối', '18:30', '19:15'), b('work', 'Livestream / tư vấn khách', '20:00', '21:30', ['tue', 'thu', 'sat']), b('leisure', 'Giải trí & gia đình', '22:00', '23:00')
    ] }
  ],
  shift: [
    { key: 'shift', name: ['Ca 22:00–6:00', '22:00–6:00 shift'], blocks: [
      b('work', 'Ca đêm', '22:00', '06:00', WEEKDAYS), b('meal', 'Ăn nhẹ sau ca', '06:30', '07:00'), b('sleep', 'Ngủ ban ngày', '07:30', '15:00'),
      b('meal', 'Bữa chính trong ngày', '15:15', '15:45'), b('exercise', 'Vận động', '16:30', '17:15', [...ODD, 'sat']),
      b('meal', 'Ăn tối', '18:30', '19:15'), b('leisure', 'Giải trí & gia đình', '19:30', '20:45'), b('commute', 'Đi làm', '21:15', '22:00', WEEKDAYS)
    ] },
    { key: 'shift_evening', name: ['Ca 18:00–2:00', '18:00–2:00 shift'], blocks: [
      b('work', 'Ca tối', '18:00', '02:00', MON_SAT), b('sleep', 'Ngủ', '03:15', '10:45'), b('meal', 'Bữa đầu ngày', '11:00', '11:30'),
      b('exercise', 'Vận động', '12:30', '13:15', ODD), b('housework', 'Việc nhà', '13:30', '14:30', EVEN), b('leisure', 'Giải trí & gia đình', '14:45', '16:00'),
      b('meal', 'Ăn trước ca', '16:30', '17:15'), b('commute', 'Đi làm', '17:25', '18:00', MON_SAT)
    ] },
    { key: 'shift_security', name: ['Ca 23:00–7:00', '23:00–7:00 shift'], blocks: [
      b('work', 'Ca đêm', '23:00', '07:00', ['mon', 'tue', 'thu', 'fri', 'sat']), b('meal', 'Ăn nhẹ sau ca', '07:30', '08:00'), b('sleep', 'Ngủ ban ngày', '08:30', '16:00'),
      b('meal', 'Bữa chính trong ngày', '16:15', '17:00'), b('exercise', 'Vận động', '17:30', '18:15'), b('family', 'Dành cho gia đình', '18:45', '19:45'),
      b('meal', 'Ăn tối', '19:45', '20:30'), b('leisure', 'Giải trí', '20:45', '21:45'), b('commute', 'Đi làm', '22:20', '23:00', ['mon', 'tue', 'thu', 'fri', 'sat'])
    ] }
  ],
  homemaker: [
    { key: 'homemaker', name: ['Con đã đi học', 'Children at school'], blocks: [
      b('sleep', 'Ngủ', '22:30', '05:45'), b('housework', 'Nấu bữa sáng', '05:50', '06:25'), b('meal', 'Ăn sáng', '06:30', '07:00'),
      b('family', 'Đưa con đi học', '07:00', '07:30', WEEKDAYS), b('housework', 'Đi chợ & dọn dẹp', '08:00', '10:00'),
      b('housework', 'Nấu bữa trưa', '10:15', '11:15'), b('meal', 'Ăn trưa', '11:30', '12:15'), b('rest', 'Nghỉ trưa', '12:15', '13:15'),
      b('hobby', 'Sở thích của mình', '14:00', '15:15', ODD), b('family', 'Đón con & học cùng con', '16:30', '17:30', WEEKDAYS),
      b('housework', 'Nấu bữa tối', '17:30', '18:30'), b('meal', 'Ăn tối', '18:45', '19:30'), b('exercise', 'Đi bộ', '19:45', '20:15', [...ODD, 'sun']), b('leisure', 'Giải trí & gia đình', '20:30', '22:00')
    ] },
    { key: 'homemaker_baby', name: ['Chăm con nhỏ ở nhà', 'Young child at home'], blocks: [
      b('sleep', 'Ngủ', '21:30', '05:30'), b('family', 'Chăm con buổi sáng', '06:00', '07:00'), b('meal', 'Ăn sáng', '07:00', '07:30'),
      b('housework', 'Việc nhà nhẹ', '08:00', '09:00'), b('family', 'Chơi và đọc sách cùng con', '09:30', '10:30'), b('meal', 'Ăn trưa', '11:15', '12:00'),
      b('rest', 'Nghỉ khi con ngủ trưa', '12:30', '14:00'), b('family', 'Chăm con buổi chiều', '15:00', '16:00'), b('exercise', 'Vận động nhẹ', '16:30', '17:00', ODD),
      b('meal', 'Ăn tối', '18:00', '18:45'), b('family', 'Tắm và cho con ngủ', '19:00', '20:00'), b('leisure', 'Thời gian cho mình', '20:15', '21:15')
    ] }
  ],
  retired: [
    { key: 'retired', name: ['Nhẹ nhàng mỗi ngày', 'Gentle days'], blocks: [
      b('sleep', 'Ngủ', '21:30', '05:00'), b('exercise', 'Tập dưỡng sinh / đi bộ', '05:30', '06:15'), b('meal', 'Ăn sáng', '06:45', '07:15'),
      b('hobby', 'Chăm cây, đọc báo', '08:30', '10:00'), b('meal', 'Ăn trưa', '11:15', '12:00'), b('rest', 'Nghỉ trưa', '12:30', '13:30'),
      b('housework', 'Việc nhà nhẹ', '15:00', '16:00', ODD), b('meal', 'Ăn tối', '18:00', '18:45'), b('leisure', 'Giải trí & gia đình', '19:00', '20:45')
    ] },
    { key: 'retired_grandkids', name: ['Phụ chăm cháu', 'Helping with grandchildren'], blocks: [
      b('sleep', 'Ngủ', '21:30', '05:00'), b('exercise', 'Đi bộ', '05:15', '06:00'), b('meal', 'Ăn sáng', '06:15', '06:45'),
      b('family', 'Đưa cháu đi học', '07:00', '07:30', WEEKDAYS), b('rest', 'Nghỉ ngơi', '08:00', '09:00'), b('housework', 'Nấu bữa trưa', '10:00', '11:00'),
      b('meal', 'Ăn trưa', '11:15', '12:00'), b('rest', 'Nghỉ trưa', '12:30', '14:00'), b('family', 'Đón và chơi với cháu', '16:30', '17:30', WEEKDAYS),
      b('meal', 'Ăn tối', '18:00', '18:45'), b('leisure', 'Giải trí & gia đình', '19:00', '20:45')
    ] },
    { key: 'retired_active', name: ['Năng động, nhiều sở thích', 'Active with hobbies'], blocks: [
      b('sleep', 'Ngủ', '22:00', '05:15'), b('exercise', 'Tập dưỡng sinh / đi bộ', '05:30', '06:30'), b('meal', 'Ăn sáng', '06:45', '07:15'),
      b('hobby', 'Sinh hoạt câu lạc bộ', '08:30', '10:30', ODD), b('hobby', 'Học điều mới', '08:30', '10:00', ['tue', 'thu']),
      b('meal', 'Ăn trưa', '11:15', '12:00'), b('rest', 'Nghỉ trưa', '12:30', '13:30'), b('hobby', 'Gặp gỡ bạn bè', '15:00', '16:30', ['tue', 'sat']),
      b('meal', 'Ăn tối', '18:00', '18:45'), b('leisure', 'Giải trí & gia đình', '19:15', '21:15')
    ] }
  ]
};

/** Tra theo key: { student: [...khung giờ], student_afternoon: [...], ... } */
const ROUTINE_TEMPLATES = Object.fromEntries(Object.values(JOB_TEMPLATES).flat().map(t => [t.key, t.blocks]));

module.exports = { JOB_TEMPLATES, ROUTINE_TEMPLATES };
