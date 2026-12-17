// ===================== Bangla helpers =====================
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
// Week starts on Saturday
const BN_DAYS = ['শনিবার', 'রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার'];
const BN_DAYS_SHORT = ['শনি', 'রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র'];

const bn = (n) => String(n).replace(/\d/g, (d) => BN_DIGITS[d]);

// ===================== date helpers (local time) =====================
const pad = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
function startOfWeek(d) {
  const back = (d.getDay() + 1) % 7; // Sat=0, Sun=1, ... Fri=6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
}
function rangeText(start) {
  const end = addDays(start, 6);
  const s = `${bn(start.getDate())} ${BN_MONTHS[start.getMonth()]}`;
  const e = `${bn(end.getDate())} ${BN_MONTHS[end.getMonth()]} ${bn(end.getFullYear())}`;
  return start.getFullYear() === end.getFullYear()
    ? `${s} – ${e}`
    : `${s} ${bn(start.getFullYear())} – ${e}`;
}
function shortDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${bn(d)} ${BN_MONTHS[m - 1]}`;
}

// ===================== state =====================
const $ = (id) => document.getElementById(id);
const page = $('page');
const viewport = $('viewport');
const statusEl = $('status');
const topicsView = $('topics-view');

let subjects = [];
let users = [];
let currentUser = localStorage.getItem('bcs-user') || '';
let view = localStorage.getItem('bcs-view') === 'topics' ? 'topics' : 'week';
let weekStart = startOfWeek(new Date());

const cache = new Map();   // "user|weekISO" -> Map("date|subject" -> topic)
const timers = new Map();  // "user|date|subject" -> { timer, topic }
let inflight = 0;
let failed = false;
let busy = false;          // page animation running

// ===================== API =====================
async function api(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}
const jsonOpts = (method, data, extra = {}) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
  ...extra,
});

async function fetchWeek(user, start) {
  const ck = `${user}|${toISO(start)}`;
  if (cache.has(ck)) return cache.get(ck);
  const data = await api(`/api/week?user=${encodeURIComponent(user)}&start=${toISO(start)}`);
  const map = new Map(data.entries.map((e) => [`${e.date}|${e.subject}`, e.topic]));
  cache.set(ck, map);
  return map;
}

function setStatus(text, cls = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + cls;
}

async function track(promise) {
  inflight++;
  setStatus('সংরক্ষণ হচ্ছে…');
  try {
    const r = await promise;
    failed = false;
    return r;
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    inflight--;
    if (inflight === 0) {
      failed ? setStatus('সংরক্ষণ ব্যর্থ! আবার চেষ্টা করুন', 'error') : setStatus('সংরক্ষিত ✓', 'ok');
    }
  }
}

// ---------- saving table cells ----------
function saveCell(fullKey, topic, final, keepalive = false) {
  const [user, date, subject] = fullKey.split('|');
  return track(api('/api/entry', jsonOpts('PUT', { user, date, subject, topic, final }, { keepalive })))
    .catch((err) => console.error(err));
}

function scheduleSave(fullKey, topic) {
  clearTimeout(timers.get(fullKey)?.timer);
  const timer = setTimeout(() => { timers.delete(fullKey); saveCell(fullKey, topic, false); }, 700);
  timers.set(fullKey, { timer, topic });
}

// Called when leaving a cell: save now and add its topics to the completed list.
function finishCell(fullKey, topic, changedSinceFocus) {
  const pending = timers.get(fullKey);
  if (pending) { clearTimeout(pending.timer); timers.delete(fullKey); }
  if (pending || changedSinceFocus) saveCell(fullKey, topic, true);
}

function flushAll(keepalive = false) {
  for (const [fullKey, { timer, topic }] of [...timers]) {
    clearTimeout(timer);
    timers.delete(fullKey);
    saveCell(fullKey, topic, true, keepalive);
  }
}
window.addEventListener('pagehide', () => flushAll(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(true); });

// ===================== weekly table =====================
function autosize(el) {
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

function updateCount(map) {
  const n = [...map.values()].filter(Boolean).length;
  $('week-count').textContent = n ? `এই সপ্তাহে ${bn(n)}টি ঘর পূরণ` : 'এই সপ্তাহে এখনো কিছু লেখা হয়নি';
}

function showMessage(target, text, isError = false) {
  target.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'message' + (isError ? ' error' : '');
  div.textContent = text;
  target.appendChild(div);
}

function groupClass(s) {
  if (s.group === 'বাংলা') return 'g-bangla';
  if (s.group === 'ইংরেজি') return 'g-english';
  return '';
}

function renderTable(user, start, map) {
  const todayISO = toISO(new Date());
  const days = [...Array(7)].map((_, i) => addDays(start, i));

  const table = document.createElement('table');
  const colgroup = document.createElement('colgroup');
  colgroup.innerHTML = '<col class="subj-col">' + '<col>'.repeat(7);
  table.appendChild(colgroup);

  // header: weekday names
  const hr = table.createTHead().insertRow();
  const corner = document.createElement('th');
  corner.className = 'corner';
  corner.textContent = 'বিষয়';
  hr.appendChild(corner);
  days.forEach((d, i) => {
    const th = document.createElement('th');
    if (toISO(d) === todayISO) th.classList.add('today');
    th.innerHTML =
      `<span class="long">${BN_DAYS[i]}</span><span class="short">${BN_DAYS_SHORT[i]}</span>` +
      `<span class="date">${bn(d.getDate())} ${BN_MONTHS[d.getMonth()]}</span>`;
    hr.appendChild(th);
  });

  // body: one row per subject
  const tbody = table.createTBody();
  for (const s of subjects) {
    const tr = tbody.insertRow();
    tr.className = groupClass(s);

    const th = document.createElement('th');
    th.textContent = s.name;
    tr.appendChild(th);

    days.forEach((d, i) => {
      const dISO = toISO(d);
      const key = `${dISO}|${s.id}`;
      const fullKey = `${user}|${key}`;
      const td = tr.insertCell();
      if (dISO === todayISO) td.classList.add('today');

      const ta = document.createElement('textarea');
      ta.rows = 1;
      ta.placeholder = '+';
      ta.value = map.get(key) || '';
      ta.setAttribute('aria-label', `${s.name} – ${BN_DAYS[i]}`);
      td.classList.toggle('filled', !!ta.value.trim());

      let valueAtFocus = ta.value;
      ta.addEventListener('focus', () => { valueAtFocus = ta.value; });
      ta.addEventListener('input', () => {
        autosize(ta);
        const v = ta.value;
        if (v.trim()) map.set(key, v); else map.delete(key);
        td.classList.toggle('filled', !!v.trim());
        updateCount(map);
        scheduleSave(fullKey, v);
      });
      ta.addEventListener('blur', () => finishCell(fullKey, ta.value, ta.value !== valueAtFocus));

      td.addEventListener('click', (e) => { if (e.target === td) ta.focus(); });
      td.appendChild(ta);
    });
  }

  page.innerHTML = '';
  page.appendChild(table);
  page.querySelectorAll('textarea').forEach(autosize);
  updateCount(map);
}

let loadToken = 0;
async function loadWeek() {
  const user = currentUser;
  const start = weekStart;
  const token = ++loadToken;
  $('range-text').textContent = rangeText(start);
  $('week-count').textContent = '';
  if (!cache.has(`${user}|${toISO(start)}`)) showMessage(page, 'লোড হচ্ছে…');
  try {
    const map = await fetchWeek(user, start);
    if (token !== loadToken) return;      // user already moved on
    renderTable(user, start, map);
    // warm up neighbours so swiping feels instant
    fetchWeek(user, addDays(start, 7)).catch(() => {});
    fetchWeek(user, addDays(start, -7)).catch(() => {});
  } catch (err) {
    if (token !== loadToken) return;
    console.error(err);
    showMessage(page, 'ডাটা লোড করা যায়নি। সার্ভার ও MongoDB চালু আছে কিনা দেখুন। (' + err.message + ')', true);
  }
}

// ===================== completed topics =====================
let topicsToken = 0;
async function loadTopics() {
  const user = currentUser;
  const token = ++topicsToken;
  showMessage(topicsView, 'লোড হচ্ছে…');
  try {
    const topics = await api(`/api/topics?user=${encodeURIComponent(user)}`);
    if (token !== topicsToken) return;
    renderTopics(user, topics);
  } catch (err) {
    if (token !== topicsToken) return;
    showMessage(topicsView, 'টপিক তালিকা লোড করা যায়নি। (' + err.message + ')', true);
  }
}

function renderTopics(user, topics) {
  const bySubject = new Map(subjects.map((s) => [s.id, []]));
  for (const t of topics) bySubject.get(t.subject)?.push(t);

  topicsView.innerHTML = '';
  const summary = document.createElement('p');
  summary.className = 'topics-summary';
  topicsView.appendChild(summary);
  const updateSummary = () => {
    const total = [...bySubject.values()].reduce((n, list) => n + list.length, 0);
    const name = users.find((u) => u.id === user)?.name || user;
    summary.innerHTML = `${name} — মোট <b>${bn(total)}</b>টি টপিক সম্পন্ন`;
  };
  updateSummary();

  const grid = document.createElement('div');
  grid.className = 'topic-grid';
  topicsView.appendChild(grid);

  for (const s of subjects) {
    const list = bySubject.get(s.id);
    const card = document.createElement('div');
    card.className = 'card ' + groupClass(s);

    const head = document.createElement('div');
    head.className = 'card-head';
    const title = document.createElement('span');
    title.textContent = s.name;
    const badge = document.createElement('span');
    head.append(title, badge);

    const ol = document.createElement('ol');
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'এখনো কোনো টপিক নেই';

    const refresh = () => {
      badge.textContent = `${bn(list.length)}টি`;
      badge.className = 'badge' + (list.length ? '' : ' zero');
      empty.hidden = list.length > 0;
      updateSummary();
    };

    const addItem = (t) => {
      const li = document.createElement('li');
      const input = document.createElement('input');
      input.value = t.name;
      input.maxLength = 200;
      input.setAttribute('aria-label', 'টপিকের নাম');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = shortDate(t.date);
      const del = document.createElement('button');
      del.className = 'del';
      del.title = 'মুছে ফেলুন';
      del.textContent = '×';

      const remove = async () => {
        try {
          await track(api(`/api/topics/${t._id}`, { method: 'DELETE' }));
          list.splice(list.indexOf(t), 1);
          li.remove();
          refresh();
        } catch (err) { console.error(err); }
      };

      del.addEventListener('click', () => {
        if (confirm(`"${t.name}" তালিকা থেকে মুছে ফেলবেন?`)) remove();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') { input.value = t.name; input.blur(); }
      });
      input.addEventListener('change', async () => {
        const name = input.value.trim().replace(/\s+/g, ' ');
        if (name === t.name) { input.value = t.name; return; }
        if (!name) {
          if (confirm(`"${t.name}" তালিকা থেকে মুছে ফেলবেন?`)) remove();
          else input.value = t.name;
          return;
        }
        try {
          await track(api(`/api/topics/${t._id}`, jsonOpts('PATCH', { name })));
          t.name = name;
          input.value = name;
        } catch (err) {
          if (err.status === 409) alert('এই টপিক আগেই তালিকায় আছে।');
          input.value = t.name;
        }
      });

      li.append(input, when, del);
      ol.appendChild(li);
    };

    list.forEach(addItem);

    const add = document.createElement('input');
    add.className = 'add';
    add.placeholder = '+ নতুন টপিক যোগ করুন (Enter)';
    add.maxLength = 200;
    add.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      const name = add.value.trim().replace(/\s+/g, ' ');
      if (!name) return;
      try {
        const t = await track(api('/api/topics', jsonOpts('POST', { user, subject: s.id, name })));
        list.push(t);
        addItem(t);
        add.value = '';
        refresh();
        ol.scrollTop = ol.scrollHeight;
      } catch (err) {
        if (err.status === 409) alert('এই টপিক আগেই তালিকায় আছে।');
      }
    });

    card.append(head, ol, empty, add);
    grid.appendChild(card);
    refresh();
  }
}

// ===================== person + view switching =====================
function renderUserSwitch() {
  const box = $('users');
  box.innerHTML = '';
  for (const u of users) {
    const b = document.createElement('button');
    b.textContent = u.name;
    b.setAttribute('role', 'tab');
    b.classList.toggle('active', u.id === currentUser);
    b.setAttribute('aria-selected', u.id === currentUser);
    b.addEventListener('click', () => switchUser(u.id));
    box.appendChild(b);
  }
}

function switchUser(id) {
  if (id === currentUser) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  flushAll();
  currentUser = id;
  localStorage.setItem('bcs-user', id);
  document.body.dataset.user = id;
  renderUserSwitch();
  showView();
}

function setView(v) {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  flushAll();
  view = v;
  localStorage.setItem('bcs-view', v);
  showView();
}

function showView() {
  document.body.classList.toggle('view-topics', view === 'topics');
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  topicsView.hidden = view !== 'topics';
  if (view === 'topics') {
    loadTopics();
  } else {
    loadWeek();
  }
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

// ===================== week navigation + swipe =====================
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function go(delta) {
  if (busy || view !== 'week') return;
  busy = true;
  if (document.activeElement?.tagName === 'TEXTAREA') document.activeElement.blur();

  // slide current page out
  page.classList.add('animate');
  page.style.transform = `translateX(${-delta * 100}%)`;
  page.style.opacity = '0';
  await wait(250);

  // load new week, place it on the other side, slide in
  weekStart = addDays(weekStart, delta * 7);
  page.classList.remove('animate');
  page.style.transform = `translateX(${delta * 100}%)`;
  await loadWeek();
  void page.offsetWidth; // reflow
  page.classList.add('animate');
  page.style.transform = 'translateX(0)';
  page.style.opacity = '1';
  await wait(250);
  page.classList.remove('animate');
  busy = false;
}

function goToday() {
  const target = startOfWeek(new Date());
  const diffWeeks = Math.round((target - weekStart) / (7 * 864e5));
  if (diffWeeks === 0) return;
  weekStart = addDays(target, -Math.sign(diffWeeks) * 7);
  go(Math.sign(diffWeeks));
}

$('prev').addEventListener('click', () => go(-1));
$('next').addEventListener('click', () => go(1));
$('today').addEventListener('click', goToday);

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT') return;
  if (e.key === 'ArrowLeft') go(-1);
  if (e.key === 'ArrowRight') go(1);
});

// touch swipe
let sx = 0, sy = 0, dx = 0, lock = null;
viewport.addEventListener('touchstart', (e) => {
  if (busy || e.touches.length !== 1) return;
  sx = e.touches[0].clientX;
  sy = e.touches[0].clientY;
  dx = 0;
  lock = null;
}, { passive: true });

viewport.addEventListener('touchmove', (e) => {
  if (busy || e.touches.length !== 1) return;
  const mx = e.touches[0].clientX - sx;
  const my = e.touches[0].clientY - sy;
  if (!lock && (Math.abs(mx) > 10 || Math.abs(my) > 10)) {
    lock = Math.abs(mx) > Math.abs(my) ? 'h' : 'v';
  }
  if (lock === 'h') {
    e.preventDefault();
    dx = mx;
    page.style.transform = `translateX(${dx}px)`;
    page.style.opacity = String(1 - Math.min(Math.abs(dx) / 600, 0.4));
  }
}, { passive: false });

viewport.addEventListener('touchend', () => {
  if (lock !== 'h') return;
  lock = null;
  if (Math.abs(dx) > 70) {
    go(dx < 0 ? 1 : -1);   // swipe left = next week
  } else {
    page.classList.add('animate');
    page.style.transform = 'translateX(0)';
    page.style.opacity = '1';
    setTimeout(() => page.classList.remove('animate'), 250);
  }
});

// ===================== start =====================
(async function init() {
  try {
    [subjects, users] = await Promise.all([api('/api/subjects'), api('/api/users')]);
  } catch (err) {
    showMessage(page, 'সার্ভারের সাথে সংযোগ করা যায়নি।', true);
    return;
  }
  if (!users.some((u) => u.id === currentUser)) currentUser = users[0].id;
  document.body.dataset.user = currentUser;
  renderUserSwitch();
  showView();
})();
