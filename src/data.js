// createdAt: 2026-12-15 | createdBy: Mistral Vibe | updatedAt: 2026-12-15 | updatedBy: Mistral Vibe
// Data layer for the Lazy Learn UI port: static demo data + pure view helpers.
// Ported from docs/plan/lazy-learn-reference.html into an ES module.

export const routes = {
  overview: ['Tổng quan','dashboard'], vocabulary: ['Từ vựng','book_2'], mindmap: ['Sơ đồ chủ đề','account_tree'],
  practice: ['Bài tập','edit_note'], exercise: ['Làm bài','edit_note','practice'],
  ielts: ['IELTS','headphones'], reading: ['IELTS Reading','book_2','ielts'], listening: ['IELTS Listening','headphones','ielts'],
  chat: ['Hội thoại AI','chat_bubble'], reports: ['Báo cáo','bar_chart'], report: ['Chi tiết phiên','bar_chart','reports'],
  settings: ['Cài đặt','settings'], translate: ['Dịch nhanh','translate']
};
export const themes = {
  galaxy: ['Galaxy','#0D1020','#16192E','#B59CFF'],
  daylight: ['Daylight','#F6F5FB','#FFFFFF','#6344B8'],
  focus: ['Focus','#131821','#1B222E','#8DBFFF']
};
export const topics = ['Giao tiếp', 'Công việc', 'IELTS'];
export const dictionary = [
  {word:'confident', ipa:'/ˈkɒn.fɪ.dənt/',vi:'tự tin',en:'Certain about your own ability.',type:'Tính từ',topic:'Giao tiếp',example:'I feel more confident speaking English now.'},
  {word:'keep in touch', ipa:'/kiːp ɪn tʌtʃ/',vi:'giữ liên lạc',en:'To continue talking or writing to someone.',type:'Cụm từ',topic:'Giao tiếp',example:'Let’s keep in touch after the course.'},
  {word:'take notes',ipa:'/teɪk nəʊts/',vi:'ghi chú',en:'To write down important information.',type:'Cụm từ',topic:'Công việc',example:'I take notes during the meeting.'},
  {word:'deadline',ipa:'/ˈded.laɪn/',vi:'hạn chót',en:'The latest time something must be done.',type:'Danh từ',topic:'Công việc',example:'The deadline for this report is Friday.'},
  {word:'sustainable',ipa:'/səˈsteɪ.nə.bəl/',vi:'bền vững',en:'Able to continue without harming the environment.',type:'Tính từ',topic:'IELTS',example:'The city is investing in sustainable transport.'},
  {word:'community garden',ipa:'/kəˈmjuː.nə.ti ˈɡɑː.dən/',vi:'vườn cộng đồng',en:'A shared garden looked after by local people.',type:'Danh từ',topic:'IELTS',example:'The community garden is open on Saturdays.'},
  {word:'would you like',ipa:'/wʊd juː laɪk/',vi:'bạn có muốn',en:'A polite way to offer or ask about something.',type:'Cụm từ',topic:'Giao tiếp',example:'Would you like a cup of coffee?'}
];
export const exercises = [
  {title:'Tìm từ theo định nghĩa',type:'Điền từ',topic:'Giao tiếp',prompt:'Which word means “certain about your own ability”?',answers:['confident']},
  {title:'Một cuộc hẹn cuối tuần',type:'Điền chỗ trống',topic:'Công việc',prompt:'Let’s meet ___ Saturday morning.',answers:['on']},
  {title:'Luyện dịch câu',type:'Dịch câu',topic:'Giao tiếp',prompt:'Dịch sang tiếng Anh “Hãy giữ liên lạc nhé.”',answers:['let’s keep in touch',"let's keep in touch",'let us keep in touch']}
];
export const passage = [
  'In 2019, residents of Northbank turned an unused car park into a community garden. They wanted a place to grow fresh food and meet their neighbours. The local council donated tools, while nearby cafés supplied vegetable waste for compost.',
  'The garden now welcomes around eighty volunteers. Work begins at nine every Saturday, but there are no fixed shifts. New members can choose a simple task, such as watering plants, or shadow an experienced gardener.',
  'In its first survey, the garden received more praise for helping neighbours meet than for the amount of food it produced. As a result, the team added a shared table and started hosting free monthly workshops.'
];
export const listeningScript = 'Hello and welcome to the city library. The walking tour starts on Saturday at ten thirty. Please meet outside the main entrance on Market Street. The tour lasts for one hour and costs five pounds. You can pay at the front desk.';
export const tests = {
  reading:{title:'A garden for everyone',questions:[
    ['What was on the site before the garden?',['A café','A car park','A school'],1],
    ['Who provided the tools?',['The local council','New members','Nearby cafés'],0],
    ['What benefit did the survey highlight?',['Lower food prices','Longer opening hours','Meeting neighbours'],2]
  ]},
  listening:{title:'A city library tour',questions:[
    ['What time does the tour start?',['9:30','10:00','10:30'],2],
    ['Where should visitors meet?',['At the front desk','Outside the main entrance','Inside the library'],1],
    ['How much does the tour cost?',['£5','£10','£15'],0]
  ]}
};
export const chatPrompts = [
  'Hi there! What can I get for you today?',
  'Got it. Would you prefer a small or a large drink?',
  'Would you like anything else with that?',
  'How would you like to pay?',
  'That’s everything. Thanks for visiting!'
];
export const missionPool = ['Gọi một món bằng câu lịch sự', 'Nói rõ kích cỡ', 'Hỏi thêm một lựa chọn', 'Xác nhận cách thanh toán'];
export const sampleReport = {
  title:'Gọi món ở quán cà phê', date:'Phiên mẫu', level:'Dễ', provider:'Hội thoại mẫu',
  summary:'Bạn mở đầu lịch sự, gọi món rõ ràng và trả lời được câu hỏi về kích cỡ.',
  advice:'Thử thêm một yêu cầu cụ thể, chẳng hạn “Could I have that with oat milk?”',
  missions:['Chào hỏi và gọi một món','Trả lời câu hỏi về kích cỡ'],
  logs:[['assistant','Hi there! What can I get for you today?'],['user','I’d like a latte, please.'],['assistant','Of course. Would you like a small or a large latte?'],['user','A small one, please.']]
};
export const stars = [
  [18,29,4],[38,20,3],[58,12,4],[85,13,15],[90,38,6],[64,81,4],
  [80,78,10],[53,67,3],[92,68,5],[36,76,5],[73,20,3],[7,48,4],[20,13,9]
];

// --- View helpers ---

export const $ = (selector, parent = document) => parent.querySelector(selector);
export const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
export const h = (text) => String(text ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export const icon = name => `<span class="icon" aria-hidden="true">${name}</span>`;
export const button = (label, {to, action, attr='', symbol='', style=''}={}) => {
  const face = `${symbol ? icon(symbol) : ''}${h(label)}`;
  return to ? `<a class="btn ${style}" href="#${to}" ${attr}>${face}</a>` :
    `<button type="button" class="btn ${style}" data-action="${action}" ${attr}>${face}</button>`;
};
export const iconButton = (name, label, action, attr='') =>
  `<button class="btn icon-only quiet" type="button" title="${h(label)}" aria-label="${h(label)}" data-action="${action}" ${attr}>${icon(name)}</button>`;
export const tile = (name,tone='') => `<span class="tile-icon ${tone}">${icon(name)}</span>`;
export const badge = (value,variant='') => `<span class="badge ${variant}">${h(value)}</span>`;
export const header = (title,subtitle='',right='') =>
  `<div class="page-head"><div><h1 id="page-title" tabindex="-1">${h(title)}</h1>${subtitle ? `<p class="muted">${h(subtitle)}</p>` : ''}</div>${right}</div>`;
export const back = (to, label='Quay lại') => button(label, {to,symbol:'arrow_back',style:'quiet'});
export const empty = text => `<p class="empty">${h(text)}</p>`;
export const wordIndex = item => dictionary.indexOf(item);

export function readStorage(key,fallback) {
  try { return JSON.parse(localStorage.getItem('lazy-learn-demo:'+key)) ?? fallback; }
  catch { return fallback; }
}
export function writeStorage(key,value) {
  try { localStorage.setItem('lazy-learn-demo:'+key,JSON.stringify(value)); } catch { /* The prototype remains usable in this session. */ }
}

let toastTimer;
export function toast(message) {
  const status = $('#toast');
  if (!status) return;
  status.hidden = false;
  status.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden=true; },3200);
}

export function sky() {
  const specks = stars.map(([x,y,s]) => `<i class="${s>=9?'sky-spark':'sky-dot'}" style="--x:${x}%;--y:${y}%;--s:${s}px"></i>`).join('');
  return `<div class="sky" aria-hidden="true"><i class="moon"></i><i class="planet"></i><i class="orbit"></i>${specks}</div>`;
}
