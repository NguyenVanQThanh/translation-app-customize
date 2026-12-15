// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
// UI routes, theme definitions, starfield backdrop, exercise type metadata, static exercise sessions, and pure DOM helpers.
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
        hint: "The answer starts with the letter 'f'…",
        vocabId: 1,
      },
      {
        prompt: 'Choose the polite way to ask for the bill at a restaurant:',
        type: 'choice',
        options: ['The bill, please', 'Give me the money paper', 'Where is my invoice?', 'Pay now!'],
        answer: 'The bill, please',
        explanation: "'The bill, please' is natural and polite; the other options sound rude or unnatural.",
        hint: 'Chọn cách nói lịch sự nhất…',
        vocabId: 2,
      },
      {
        prompt: "Complete: \"I'd like to ____ a table for two, please.\"",
        type: 'fill',
        answer: ['book', 'reserve'],
        explanation: "'Book a table' (đặt bàn) is the common phrase; 'reserve a table' is also correct.",
        hint: "Động từ có nghĩa là 'đặt trước'…",
        vocabId: 3,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Bạn có thể giới thiệu một nhà hàng ngon không?"',
        type: 'translate',
        answer: 'Can you recommend a good restaurant?',
        explanation: "'Recommend' = giới thiệu (gợi ý), 'a good restaurant' = một nhà hàng ngon. Câu tự nhiên nhất bắt đầu bằng 'Can you…'.",
        hint: "Bắt đầu bằng 'Can you…'",
        vocabId: 4,
      },
      {
        prompt: "Choose the correct response: \"Thank you so much!\" — \"____.\"",
        type: 'choice',
        options: ["You're welcome", 'Yes', 'OK fine', 'No thanks'],
        answer: "You're welcome",
        explanation: "'You're welcome' is the standard reply to 'Thank you' in English.",
        hint: "Đáp án là cách đáp lại lời cảm ơn lịch sự…",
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
        hint: "Động từ 'hoãn' là 'postpone'…",
        vocabId: 6,
      },
      {
        prompt: "Complete the email: \"Please ____ the report by Friday.\"",
        type: 'fill',
        answer: ['send', 'submit'],
        explanation: "'Send/submit the report' = gửi/nộp báo cáo — cả hai đều dùng được trong email công việc.",
        hint: "Động từ có nghĩa là 'gửi'…",
        vocabId: 7,
      },
      {
        prompt: 'Choose the professional way to close a business email:',
        type: 'choice',
        options: ['Best regards,', 'See ya!', 'Cheers mate', 'Bye bye'],
        answer: 'Best regards,',
        explanation: "'Best regards' là cách kết thư trang trọng và phổ biến trong email công việc; các đáp án còn lại quá thân mật.",
        hint: 'Chọn cách kết thư trang trọng…',
        vocabId: 8,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Tôi cần được gia hạn thêm một tuần."',
        type: 'translate',
        answer: ['I need an extension of one more week', 'I need one more week extension', 'I need a one-week extension'],
        explanation: "'Extension' = sự gia hạn; 'one more week' = thêm một tuần nữa.",
        hint: "'Gia hạn' = 'extension'…",
        vocabId: 9,
      },
      {
        prompt: "Complete: \"Let's ____ a call tomorrow morning.\"",
        type: 'fill',
        answer: ['schedule', 'set up', 'arrange'],
        explanation: "'Schedule/set up a call' = lên lịch một cuộc gọi — đều là cách nói tự nhiên trong công việc.",
        hint: "Động từ có nghĩa là 'lên lịch'…",
        vocabId: 10,
      },
      {
        prompt: "Choose the closest synonym of 'deadline':",
        type: 'choice',
        options: ['time limit', 'holiday', 'salary', 'meeting room'],
        answer: 'time limit',
        explanation: "'Deadline' = hạn chót, tương đương 'time limit' (giới hạn thời gian).",
        hint: "'Deadline' nghĩa là 'hạn chót'…",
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
        hint: "Phân biệt với 'FALSE'…",
        vocabId: 12,
      },
      {
        prompt: "Complete: 'Many people ____ that climate change is urgent.'",
        type: 'fill',
        answer: 'believe',
        explanation: "'Believe that…' = tin rằng…; sau 'many people' cần một động từ ở số nhiều.",
        hint: "Động từ có nghĩa là 'tin rằng'…",
        vocabId: 13,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Theo đoạn văn, ô nhiễm không khí đang gia tăng."',
        type: 'translate',
        answer: ['According to the passage, air pollution is increasing', 'According to the text, air pollution is increasing'],
        explanation: "'According to the passage' = theo đoạn văn; 'is increasing' = đang gia tăng (hiện tại tiếp diễn).",
        hint: "'Theo đoạn văn' = 'According to the passage'…",
        vocabId: 14,
      },
      {
        prompt: "Choose the correct academic phrase: '____, the results show a clear trend.'",
        type: 'choice',
        options: ['In conclusion', 'By the way', 'To be honest', 'Anyway'],
        answer: 'In conclusion',
        explanation: "'In conclusion' = kết lại, dùng trong văn học thuật để mở đầu phần kết; các cụm còn lại mang tính khẩu ngữ.",
        hint: "Cụm dùng để 'kết lại' trong bài viết học thuật…",
        vocabId: 15,
      },
      {
        prompt: "Complete: 'The study ____ on a sample of 500 students.'",
        type: 'fill',
        answer: 'focused',
        explanation: "'Focus on' = tập trung vào; ở thì quá khứ đơn với chủ ngữ số ít là 'focused'.",
        hint: "Động từ ở thì quá khứ: 'focus' + …",
        vocabId: 16,
      },
      {
        prompt: 'IELTS Listening has ____ sections.',
        type: 'choice',
        options: ['4', '3', '5', '6'],
        answer: '4',
        explanation: 'Bài thi IELTS Listening gồm 4 sections (4 phần) với độ khó tăng dần.',
        hint: 'Số bé hơn 5…',
        vocabId: 17,
      },
      {
        prompt: 'Dịch sang tiếng Anh: "Kết quả cho thấy sự cải thiện đáng kể."',
        type: 'translate',
        answer: ['The results show a significant improvement', 'The findings show a significant improvement'],
        explanation: "'Show a significant improvement' = cho thấy sự cải thiện đáng kể — cụm thông dụng trong IELTS Writing Task 1.",
        hint: "'Đáng kể' = 'significant'…",
        vocabId: 18,
      },
    ],
  },
];

export const $ = (selector, parent = document) => parent.querySelector(selector);
export const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
export const h = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const icon = (name) => `<span class="icon" aria-hidden="true">${name}</span>`;
export const button = (label, { to, action, attr = '', symbol = '', style = '' } = {}) => {
  const face = `${symbol ? icon(symbol) : ''}${h(label)}`;
  return to
    ? `<a class="btn ${style}" href="#${to}" ${attr}>${face}</a>`
    : `<button type="button" class="btn ${style}" data-action="${action}" ${attr}>${face}</button>`;
};
export const iconButton = (name, label, action, attr = '') =>
  `<button class="btn icon-only quiet" type="button" title="${h(label)}" aria-label="${h(label)}" data-action="${action}" ${attr}>${icon(name)}</button>`;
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

export function sky() {
  const specks = stars.map(([x, y, s]) => `<i class="${s >= 9 ? 'sky-spark' : 'sky-dot'}" style="--x:${x}%;--y:${y}%;--s:${s}px"></i>`).join('');
  return `<div class="sky" aria-hidden="true"><i class="moon"></i><i class="planet"></i><i class="orbit"></i>${specks}</div>`;
}
