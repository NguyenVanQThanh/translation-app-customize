// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-16 | updatedBy: Antigravity
// UI routes, theme definitions, starfield backdrop, exercise type metadata, static exercise sessions, and pure DOM helpers.
// W-A: every exercise `hint` is now a meaning-based { vi, en } object (what the word/answer MEANS, not the first letter).
// Dynamic domain data (vocab, topics, DB exercises, IELTS tests, chat, reports, settings) comes from Postgres via Tauri IPC;
// the built-in `exercises` below are static multi-question sessions used by the exercise session flow.

export const routes = {
  overview: ['Tổng quan', 'dashboard'],
  vocabulary: ['Từ vựng', 'book_2'],
  mindmap: ['Sơ đồ chủ đề', 'account_tree'],
  practice: ['Bài tập', 'edit_note'],
  exercise: ['Làm bài', 'edit_note', 'practice'],
  ielts: ['IELTS', 'headphones'],
  reading: ['IELTS Reading', 'book_2', 'ielts'],
  listening: ['IELTS Listening', 'headphones', 'ielts'],
  chat: ['Hội thoại AI', 'chat_bubble'],
  reports: ['Báo cáo', 'bar_chart'],
  report: ['Chi tiết phiên', 'bar_chart', 'reports'],
  settings: ['Cài đặt', 'settings'],
  translate: ['Dịch nhanh', 'translate'],
};

export const themes = {
  galaxy: ['Galaxy', '#0D1020', '#16192E', '#B59CFF'],
  daylight: ['Daylight', '#F6F5FB', '#FFFFFF', '#6344B8'],
  focus: ['Focus', '#131821', '#1B222E', '#8DBFFF'],
};

export const stars = [
  [18, 29, 4], [38, 20, 3], [58, 12, 4], [85, 13, 15], [90, 38, 6], [64, 81, 4],
  [80, 78, 10], [53, 67, 3], [92, 68, 5], [36, 76, 5], [73, 20, 3], [7, 48, 4], [20, 13, 9],
];

const EXERCISE_TYPE_META = {
  fill_full_word: ['Điền từ', 'edit_note', ''],
  fill_blank: ['Điền chỗ trống', 'edit_note', 'mint'],
  translate_sentence: ['Dịch câu', 'translate', 'warm'],
  ai_conversation: ['Hội thoại AI', 'chat_bubble', ''],
  ielts_reading: ['IELTS Reading', 'book_2', ''],
  ielts_listening: ['IELTS Listening', 'headphones', 'mint'],
};

/** Map backend exercise type enums to Vietnamese labels, Material icon names, and tile tones. */
export function exerciseTypeMeta(type) {
  return EXERCISE_TYPE_META[type] || [String(type || 'Bài tập'), 'edit_note', ''];
}

// --- Built-in multi-question exercise sessions (ui-redesign-v3) ---
// Each exercise is a session of 5-7 questions. Question types: 'fill' (text input),
// 'choice' (radio options), 'translate' (free EN translation, text input).
// `answer` is a string or an array of accepted answers; `vocabId` optionally links
// the question to a dictionary entry for SRS point recording (record_answer_cmd).
export const exercises = [
  {
    id: 'ex-giao-tiep-hang-ngay',
    title: 'Giao tiếp hằng ngày',
    type: 'fill_blank',
    topic: 'Giao tiếp',
    level: 1,
    timePerQuestion: 60,
    questions: [
      {
        prompt: "Complete the dialogue: \"How are you?\" — \"I'm ____, thanks.\"",
        type: 'fill',
        answer: 'fine',
        explanation: "'I'm fine, thanks' is the standard polite reply to 'How are you?' in English.",
        hint: { vi: "Từ này nghĩa là 'khỏe, ổn' — câu trả lời lịch sự chuẩn cho 'How are you?'", en: "The word means 'healthy / well' — the standard polite reply to 'How are you?'" },
        vocabId: 1,
      },
      {
        prompt: 'Choose the polite way to ask for the bill at a restaurant:',
        type: 'choice',
        options: ['The bill, please', 'Give me the money paper', 'Where is my invoice?', 'Pay now!'],
        answer: 'The bill, please',
        explanation: "'The bill, please' is natural and polite; the other options sound rude or unnatural.",
        hint: { vi: "Nghĩa là 'the bill, please' — cách lịch sự để xin tính tiền ở nhà hàng.", en: "It means 'the bill, please' — the polite way to ask for the bill at a restaurant." },
        vocabId: 2,
      },
      {
        prompt: "Complete: \"I'd like to ____ a table for two, please.\"",
        type: 'fill',
        answer: ['book', 'reserve'],
        explanation: "'Book a table' (đặt bàn) is the common phrase; 'reserve a table' is also correct.",
        hint: { vi: "Động từ này nghĩa là 'đặt trước' (đặt bàn, đặt vé…).", en: "The verb means 'to reserve in advance' (a table, a ticket…)." },
        vocabId: 3,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Bạn có thể giới thiệu một nhà hàng ngon không?"',
        type: 'translate',
        answer: 'Can you recommend a good restaurant?',
        explanation: "'Recommend' = giới thiệu (gợi ý), 'a good restaurant' = một nhà hàng ngon. Câu tự nhiên nhất bắt đầu bằng 'Can you…'.",
        hint: { vi: "'Giới thiệu' = 'recommend'; câu tự nhiên là 'Bạn có thể giới thiệu…?' (Can you recommend…?).", en: "'Recommend' means 'to suggest something good'; the natural phrase is 'Can you recommend…?'" },
        vocabId: 4,
      },
      {
        prompt: "Choose the correct response: \"Thank you so much!\" — \"____.\"",
        type: 'choice',
        options: ["You're welcome", 'Yes', 'OK fine', 'No thanks'],
        answer: "You're welcome",
        explanation: "'You're welcome' is the standard reply to 'Thank you' in English.",
        hint: { vi: "Nghĩa là 'không có gì / đừng khách sáo' — lời đáp chuẩn cho 'Thank you'.", en: "It means 'you are welcome' — the standard reply to 'Thank you'." },
        vocabId: 5,
      },
    ],
  },
  {
    id: 'ex-tieng-anh-cong-viec',
    title: 'Tiếng Anh công việc',
    type: 'translate_sentence',
    topic: 'Công việc',
    level: 2,
    timePerQuestion: 90,
    questions: [
      {
        prompt: 'Dịch sang tiếng Anh: "Cuộc họp bị hoãn đến thứ Sáu."',
        type: 'translate',
        answer: ['The meeting has been postponed until Friday', 'The meeting was postponed to Friday'],
        explanation: "'Postpone' = hoãn; 'has been postponed until Friday' dùng thì hiện tại hoàn thành để nhấn mạnh kết quả ở hiện tại.",
        hint: { vi: "'Hoãn' = 'postpone'; cả câu có nghĩa là 'Cuộc họp bị hoãn đến thứ Sáu'.", en: "'Postpone' means 'to delay'; the sentence means 'The meeting has been moved to Friday'." },
        vocabId: 6,
      },
      {
        prompt: "Complete the email: \"Please ____ the report by Friday.\"",
        type: 'fill',
        answer: ['send', 'submit'],
        explanation: "'Send/submit the report' = gửi/nộp báo cáo — cả hai đều dùng được trong email công việc.",
        hint: { vi: "Động từ này nghĩa là 'gửi / nộp' (báo cáo) trong email công việc.", en: "The verb means 'to send / submit' (the report) in a business email." },
        vocabId: 7,
      },
      {
        prompt: 'Choose the professional way to close a business email:',
        type: 'choice',
        options: ['Best regards,', 'See ya!', 'Cheers mate', 'Bye bye'],
        answer: 'Best regards,',
        explanation: "'Best regards' là cách kết thư trang trọng và phổ biến trong email công việc; các đáp án còn lại quá thân mật.",
        hint: { vi: "'Best regards' nghĩa là 'trân trọng' — cách kết thư trang trọng trong email công việc.", en: "'Best regards' means 'with best wishes' — the professional way to close a business email." },
        vocabId: 8,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Tôi cần được gia hạn thêm một tuần."',
        type: 'translate',
        answer: ['I need an extension of one more week', 'I need one more week extension', 'I need a one-week extension'],
        explanation: "'Extension' = sự gia hạn; 'one more week' = thêm một tuần nữa.",
        hint: { vi: "'Gia hạn' = 'extension'; 'thêm một tuần' = 'one more week'.", en: "'Extension' means 'extra time granted'; 'one more week' means 'an additional week'." },
        vocabId: 9,
      },
      {
        prompt: "Complete: \"Let's ____ a call tomorrow morning.\"",
        type: 'fill',
        answer: ['schedule', 'set up', 'arrange'],
        explanation: "'Schedule/set up a call' = lên lịch một cuộc gọi — đều là cách nói tự nhiên trong công việc.",
        hint: { vi: "Động từ này nghĩa là 'sắp xếp / lên lịch' một cuộc gọi.", en: "The verb means 'to arrange / schedule' a call." },
        vocabId: 10,
      },
      {
        prompt: "Choose the closest synonym of 'deadline':",
        type: 'choice',
        options: ['time limit', 'holiday', 'salary', 'meeting room'],
        answer: 'time limit',
        explanation: "'Deadline' = hạn chót, tương đương 'time limit' (giới hạn thời gian).",
        hint: { vi: "'Deadline' nghĩa là 'hạn chót' — giới hạn thời gian để hoàn thành việc gì đó.", en: "'Deadline' means 'the latest time by which something must be done' — a time limit." },
        vocabId: 11,
      },
    ],
  },
  {
    id: 'ex-ielts-co-ban',
    title: 'IELTS cơ bản',
    type: 'fill_blank',
    topic: 'IELTS',
    level: 3,
    timePerQuestion: 60,
    questions: [
      {
        prompt: "In IELTS Reading, 'NOT GIVEN' means…",
        type: 'choice',
        options: ['The information is not stated in the passage', 'The answer is false', "You don't know", 'Skip the question'],
        answer: 'The information is not stated in the passage',
        explanation: "'NOT GIVEN' nghĩa là thông tin đó không được nhắc đến trong bài đọc — không phải 'sai' (FALSE).",
        hint: { vi: "'NOT GIVEN' nghĩa là thông tin không được nhắc đến trong bài đọc — khác với 'FALSE' (thông tin sai).", en: "'NOT GIVEN' means the information is not mentioned in the passage — unlike 'FALSE' (the information contradicts it)." },
        vocabId: 12,
      },
      {
        prompt: "Complete: 'Many people ____ that climate change is urgent.'",
        type: 'fill',
        answer: 'believe',
        explanation: "'Believe that…' = tin rằng…; sau 'many people' cần một động từ ở số nhiều.",
        hint: { vi: "Động từ này nghĩa là 'tin rằng' điều gì đó là đúng.", en: "The verb means 'to believe' — to accept that something is true." },
        vocabId: 13,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Theo đoạn văn, ô nhiễm không khí đang gia tăng."',
        type: 'translate',
        answer: ['According to the passage, air pollution is increasing', 'According to the text, air pollution is increasing'],
        explanation: "'According to the passage' = theo đoạn văn; 'is increasing' = đang gia tăng (hiện tại tiếp diễn).",
        hint: { vi: "'Theo đoạn văn' = 'According to the passage'; 'đang gia tăng' = 'is increasing'.", en: "'According to the passage' means 'as stated in the text'; 'is increasing' means 'is getting larger'." },
        vocabId: 14,
      },
      {
        prompt: "Choose the correct academic phrase: '____, the results show a clear trend.'",
        type: 'choice',
        options: ['In conclusion', 'By the way', 'To be honest', 'Anyway'],
        answer: 'In conclusion',
        explanation: "'In conclusion' = kết lại, dùng trong văn học thuật để mở đầu phần kết; các cụm còn lại mang tính khẩu ngữ.",
        hint: { vi: "'In conclusion' nghĩa là 'kết lại' — cụm mở đầu phần kết trong bài viết học thuật.", en: "'In conclusion' means 'to sum up' — the standard opening for the conclusion of an academic essay." },
        vocabId: 15,
      },
      {
        prompt: "Complete: 'The study ____ on a sample of 500 students.'",
        type: 'fill',
        answer: 'focused',
        explanation: "'Focus on' = tập trung vào; ở thì quá khứ đơn với chủ ngữ số ít là 'focused'.",
        hint: { vi: "'Focus on' nghĩa là 'tập trung vào'; ở thì quá khứ đơn là 'focused'.", en: "'Focus on' means 'to concentrate on'; the past tense form is 'focused'." },
        vocabId: 16,
      },
      {
        prompt: 'IELTS Listening has ____ sections.',
        type: 'choice',
        options: ['4', '3', '5', '6'],
        answer: '4',
        explanation: 'Bài thi IELTS Listening gồm 4 sections (4 phần) với độ khó tăng dần.',
        hint: { vi: "IELTS Listening gồm 4 phần (sections) với độ khó tăng dần.", en: "The IELTS Listening test has 4 sections with increasing difficulty." },
        vocabId: 17,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Kết quả cho thấy sự cải thiện đáng kể."',
        type: 'translate',
        answer: ['The results show a significant improvement', 'The findings show a significant improvement'],
        explanation: "'Show a significant improvement' = cho thấy sự cải thiện đáng kể — cụm thông dụng trong IELTS Writing Task 1.",
        hint: { vi: "'Đáng kể' = 'significant' — một sự thay đổi lớn, rõ rệt.", en: "'Significant' means 'large or important enough to be noticed' — a considerable change." },
        vocabId: 18,
      },
    ],
  },
];

export const $ = (selector, parent = document) => parent.querySelector(selector);
export const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
export const h = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const SVG_ICONS = {
  panel_close: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18M15 9l-3 3 3 3"/>',
  menu_open: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18M15 9l-3 3 3 3"/>',
  panel_open: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18M13 9l3 3-3 3"/>',
  menu: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18M13 9l3 3-3 3"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14ZM10 11v6M14 11v6"/>',
  delete: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14ZM10 11v6M14 11v6"/>',
  trending_up: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  lightbulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6M10 22h4"/>',
  psychology: '<path d="M9.5 2A4.5 4.5 0 0 0 5 6.5c0 .4.05.8.15 1.17A4.5 4.5 0 0 0 6 16.5V19a2 2 0 0 0 2 2h4v-3.5"/><path d="M14.5 2A4.5 4.5 0 0 1 19 6.5c0 .4-.05.8-.15 1.17A4.5 4.5 0 0 1 18 16.5V19a2 2 0 0 1-2 2h-4"/><path d="M12 2v15.5"/>',
  schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  timer: '<path d="M10 2h4M12 14l3-3"/><circle cx="12" cy="14" r="8"/>',
  quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.5-2.5 2-2.5 3.5M12 16.5h.01"/>',
  play_arrow: '<polygon points="7 5 19 12 7 19 7 5"/>',
  replay: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  photo_camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3"/>',
  check_circle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 5-5"/>',
  percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  emoji_events: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  auto_awesome: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16ZM5 3l.7 1.8L7.5 5.5 5.7 6.2 5 8l-.7-1.8L2.5 5.5l1.8-.7L5 3Z"/>',
};
export const icon = (name) =>
  Object.hasOwn(SVG_ICONS, name)
    ? `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${SVG_ICONS[name]}</svg>`
    : `<span class="icon" aria-hidden="true">${name}</span>`;
export const button = (label, { to, action, attr = '', symbol = '', style = '' } = {}) => {
  const face = `${symbol ? icon(symbol) : ''}${h(label)}`;
  return to
    ? `<a class="btn ${style}" href="#${to}" ${attr}>${face}</a>`
    : `<button type="button" class="btn ${style}" data-action="${action}" ${attr}>${face}</button>`;
};
export const iconButton = (name, label, action, attr = '', extraClass = '') =>
  `<button class="btn icon-only quiet${extraClass ? ' ' + extraClass : ''}" type="button" title="${h(label)}" aria-label="${h(label)}" data-action="${action}" ${attr}>${icon(name)}</button>`;
export const tile = (name, tone = '') => `<span class="tile-icon ${tone}">${icon(name)}</span>`;
export const badge = (value, variant = '') => `<span class="badge ${variant}">${h(value)}</span>`;
export const header = (title, subtitle = '', right = '') =>
  `<div class="page-head"><div><h1 id="page-title" tabindex="-1">${h(title)}</h1>${subtitle ? `<p class="muted">${h(subtitle)}</p>` : ''}</div>${right}</div>`;
export const back = (to, label = 'Quay lại') => button(label, { to, symbol: 'arrow_back', style: 'quiet' });
export const empty = (text) => `<p class="empty">${h(text)}</p>`;

export function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('lazy-learn-ui:' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem('lazy-learn-ui:' + key, JSON.stringify(value));
  } catch {
    /* ignore storage quota errors */
  }
}

let toastTimer;
export function toast(message) {
  const status = $('#toast');
  if (!status) return;
  status.hidden = false;
  status.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    status.hidden = true;
  }, 3200);
}

/// Custom in-app confirm dialog (replaces native window.confirm so it matches the app UI).
/// Returns a Promise<boolean>: true = OK, false = Cancel / overlay click / Escape.
export function confirmDialog(message, { title = "Xác nhận", okLabel = "OK", cancelLabel = "Huỷ", danger = false } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `<div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-label="${h(title)}">
      <h2>${h(title)}</h2><p>${h(message)}</p>
      <div class="row">
        <button type="button" class="btn" data-cancel>${h(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? "danger" : "primary"}" data-ok>${h(okLabel)}</button>
      </div></div>`;
    document.body.appendChild(overlay);
    const done = (val) => { overlay.remove(); document.removeEventListener("keydown", onKey, true); resolve(val); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    overlay.querySelector("[data-ok]").addEventListener("click", () => done(true));
    overlay.querySelector("[data-cancel]").addEventListener("click", () => done(false));
    overlay.addEventListener("click", (e) => { if (e.target === overlay) done(false); });
    document.addEventListener("keydown", onKey, true);
    overlay.querySelector("[data-ok]").focus();
  });
}

export function sky() {
  const specks = stars.map(([x, y, s]) => `<i class="${s >= 9 ? 'sky-spark' : 'sky-dot'}" style="--x:${x}%;--y:${y}%;--s:${s}px"></i>`).join('');
  return `<div class="sky" aria-hidden="true"><i class="moon"></i><i class="planet"></i><i class="orbit"></i>${specks}</div>`;
}
