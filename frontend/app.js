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
  const [, m, d] = iso.split('-').map(Number);
  return `${bn(d)} ${BN_MONTHS[m - 1]}`;
}

// Same rule as the server: one topic per line or comma.
function splitTopics(text) {
  return [...new Set(
    String(text || '')
      .split(/[\n,;]+/)
      .map((t) => t.trim().replace(/\s+/g, ' '))
      .filter((t) => t && t.length <= 200)
  )];
}

// ===================== state =====================
const $ = (id) => document.getElementById(id);
const page = $('page');
const viewport = $('viewport');
const statusEl = $('status');
const topicsView = $('topics-view');
const materialsView = $('materials-view');
const jobsView = $('jobs-view');
const jobprepView = $('jobprep-view');

// Two sections ("modes"), each with its own tabs.
const MODE_VIEWS = { bcs: ['week', 'topics', 'materials'], job: ['jobs', 'jobprep'] };
const MODE_TITLES = { bcs: 'বিসিএস প্রস্তুতি ট্র্যাকার', job: 'আইটি জব প্রস্তুতি ট্র্যাকার' };
const VIEWS = [...MODE_VIEWS.bcs, ...MODE_VIEWS.job];
const modeOf = (v) => (MODE_VIEWS.job.includes(v) ? 'job' : 'bcs');
let subjects = [];
let users = [];
let currentUser = localStorage.getItem('bcs-user') || '';
let view = VIEWS.includes(localStorage.getItem('bcs-view')) ? localStorage.getItem('bcs-view') : 'week';
let weekStart = startOfWeek(new Date());

const cache = new Map();       // "user|weekISO" -> Map("date|subject" -> cell text)
const topicStore = new Map();  // user -> Map("subject|name" -> topic {_id, name, subject, date, status})
const timers = new Map();      // "user|date|subject" -> { timer, topic }
let cellRenderers = [];        // repaint functions for the cells on screen
let inflight = 0;
let failed = false;
let busy = false;              // page animation running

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

async function loadTopicStore(user) {
  const list = await api(`/api/topics?user=${encodeURIComponent(user)}`);
  const store = new Map(list.map((t) => [`${t.subject}|${t.name}`, t]));
  topicStore.set(user, store);
  return store;
}
const ensureTopicStore = (user) =>
  topicStore.has(user) ? Promise.resolve(topicStore.get(user)) : loadTopicStore(user);

function mergeTopics(user, topics) {
  const store = topicStore.get(user);
  if (!store || !topics) return;
  for (const t of topics) {
    const k = `${t.subject}|${t.name}`;
    if (store.has(k)) Object.assign(store.get(k), t);
    else store.set(k, t);
  }
}

const statusOf = (t) => (t ? t.status || 'pending' : 'unknown');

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

// ---------- red / green ----------
async function toggleTopic(user, subject, name, date) {
  const store = topicStore.get(user);
  if (!store) return;
  const k = `${subject}|${name}`;
  const t = store.get(k);
  if (t) {
    const old = statusOf(t);
    t.status = old === 'done' ? 'pending' : 'done';
    repaintAll();
    try {
      await track(api(`/api/topics/${t._id}`, jsonOpts('PATCH', { status: t.status })));
    } catch (err) {
      t.status = old;
      repaintAll();
    }
  } else {
    // Topic was removed from the list earlier: add it back, marked done.
    try {
      const created = await track(api('/api/topics', jsonOpts('POST', { user, subject, name, date, status: 'done' })));
      store.set(k, created);
    } catch (err) {
      if (err.status === 409) await loadTopicStore(user);
    }
    repaintAll();
  }
}

function repaintAll() {
  cellRenderers.forEach((fn) => fn());
  updateCount();
}

// ---------- saving table cells ----------
function saveCell(fullKey, topic, final, keepalive = false) {
  const [user, date, subject] = fullKey.split('|');
  return track(api('/api/entry', jsonOpts('PUT', { user, date, subject, topic, final }, { keepalive })))
    .then((res) => { mergeTopics(user, res.topics); return res; })
    .catch((err) => { console.error(err); return null; });
}

function scheduleSave(fullKey, topic) {
  clearTimeout(timers.get(fullKey)?.timer);
  const timer = setTimeout(() => { timers.delete(fullKey); saveCell(fullKey, topic, false); }, 700);
  timers.set(fullKey, { timer, topic });
}

// Called when leaving a cell: save now and add its topics to the list.
function finishCell(fullKey, topic, changedSinceFocus) {
  const pending = timers.get(fullKey);
  if (pending) { clearTimeout(pending.timer); timers.delete(fullKey); }
  if (pending || changedSinceFocus) return saveCell(fullKey, topic, true);
  return Promise.resolve(null);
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

let currentWeekMap = null;
function updateCount() {
  if (!currentWeekMap) return;
  const store = topicStore.get(currentUser);
  let total = 0, done = 0;
  for (const [key, text] of currentWeekMap) {
    const subject = key.split('|')[1];
    for (const name of splitTopics(text)) {
      total++;
      if (statusOf(store?.get(`${subject}|${name}`)) === 'done') done++;
    }
  }
  $('week-count').textContent = total
    ? `এই সপ্তাহে ${bn(total)}টি টপিক · ${bn(done)}টি সম্পন্ন`
    : 'এই সপ্তাহে এখনো কিছু লেখা হয়নি';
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

function makeCell(td, user, s, dISO, dayIndex, map) {
  const key = `${dISO}|${s.id}`;
  const fullKey = `${user}|${key}`;

  const chips = document.createElement('div');
  chips.className = 'chips';

  const editBtn = document.createElement('button');
  editBtn.className = 'edit-btn';
  editBtn.title = 'লিখুন / সম্পাদনা';
  editBtn.textContent = '✎';

  const ta = document.createElement('textarea');
  ta.rows = 1;
  ta.hidden = true;
  ta.setAttribute('aria-label', `${s.name} – ${BN_DAYS[dayIndex]}`);

  const renderChips = () => {
    chips.innerHTML = '';
    const names = splitTopics(map.get(key));
    if (!names.length) {
      const ph = document.createElement('span');
      ph.className = 'placeholder';
      ph.textContent = '+';
      chips.appendChild(ph);
      return;
    }
    const store = topicStore.get(user);
    for (const name of names) {
      const st = statusOf(store?.get(`${s.id}|${name}`));
      const chip = document.createElement('button');
      chip.className = 'chip ' + st;
      chip.textContent = name;
      chip.title = st === 'done' ? 'সম্পন্ন — ট্যাপ করে "বাকি" করুন' : 'বাকি — ট্যাপ করে "সম্পন্ন" করুন';
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTopic(user, s.id, name, dISO);
      });
      chips.appendChild(chip);
    }
  };

  let valueAtFocus = '';
  const startEdit = () => {
    if (td.classList.contains('editing')) return;
    td.classList.add('editing');
    ta.value = map.get(key) || '';
    ta.hidden = false;
    autosize(ta);
    ta.focus();
    valueAtFocus = ta.value;
  };

  ta.addEventListener('input', () => {
    autosize(ta);
    const v = ta.value;
    if (v.trim()) map.set(key, v); else map.delete(key);
    updateCount();
    scheduleSave(fullKey, v);
  });
  ta.addEventListener('blur', async () => {
    td.classList.remove('editing');
    ta.hidden = true;
    renderChips();
    await finishCell(fullKey, ta.value, ta.value !== valueAtFocus);
    repaintAll();
  });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') ta.blur(); });

  td.addEventListener('click', (e) => {
    if (e.target.closest('.chip')) return;
    startEdit();
  });
  editBtn.addEventListener('click', (e) => { e.stopPropagation(); startEdit(); });

  td.append(chips, editBtn, ta);
  renderChips();
  cellRenderers.push(renderChips);
}

function renderTable(user, start, map) {
  const todayISO = toISO(new Date());
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  cellRenderers = [];
  currentWeekMap = map;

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
      const td = tr.insertCell();
      if (dISO === todayISO) td.classList.add('today');
      makeCell(td, user, s, dISO, i, map);
    });
  }

  page.innerHTML = '';
  page.appendChild(table);
  updateCount();
}

let loadToken = 0;
async function loadWeek() {
  const user = currentUser;
  const start = weekStart;
  const token = ++loadToken;
  $('range-text').textContent = rangeText(start);
  $('week-count').textContent = '';
  currentWeekMap = null;
  if (!cache.has(`${user}|${toISO(start)}`) || !topicStore.has(user)) showMessage(page, 'লোড হচ্ছে…');
  try {
    const [map] = await Promise.all([fetchWeek(user, start), ensureTopicStore(user)]);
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

// ===================== topic list =====================
let topicsToken = 0;
async function loadTopics() {
  const user = currentUser;
  const token = ++topicsToken;
  showMessage(topicsView, 'লোড হচ্ছে…');
  try {
    const store = await loadTopicStore(user);
    if (token !== topicsToken) return;
    renderTopics(user, store);
  } catch (err) {
    if (token !== topicsToken) return;
    showMessage(topicsView, 'টপিক তালিকা লোড করা যায়নি। (' + err.message + ')', true);
  }
}

function renderTopics(user, store) {
  const bySubject = new Map(subjects.map((s) => [s.id, []]));
  const sorted = [...store.values()].sort((a, b) =>
    (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
  for (const t of sorted) bySubject.get(t.subject)?.push(t);

  topicsView.innerHTML = '';
  const summary = document.createElement('p');
  summary.className = 'topics-summary';
  topicsView.appendChild(summary);
  const updateSummary = () => {
    const all = [...store.values()];
    const done = all.filter((t) => statusOf(t) === 'done').length;
    const name = users.find((u) => u.id === user)?.name || user;
    summary.innerHTML =
      `${name} — মোট <b>${bn(all.length)}</b>টি টপিক · ` +
      `<span class="sum-done">✓ ${bn(done)}টি সম্পন্ন</span> · ` +
      `<span class="sum-pending">✗ ${bn(all.length - done)}টি বাকি</span>`;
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
      const done = list.filter((t) => statusOf(t) === 'done').length;
      badge.textContent = `${bn(done)}/${bn(list.length)} সম্পন্ন`;
      badge.className = 'badge' + (list.length ? '' : ' zero');
      sideCount.textContent = bn(list.length);
      sideCount.className = 'badge' + (list.length ? '' : ' zero');
      empty.hidden = list.length > 0;
      updateSummary();
    };

    const addItem = (t) => {
      const li = document.createElement('li');
      const stBtn = document.createElement('button');
      stBtn.className = 'st';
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

      const paint = () => {
        const st = statusOf(t);
        li.className = st;
        stBtn.textContent = st === 'done' ? '✓' : '✗';
        stBtn.title = st === 'done' ? 'সম্পন্ন — ক্লিক করে "বাকি" করুন' : 'বাকি — ক্লিক করে "সম্পন্ন" করুন';
      };
      paint();

      stBtn.addEventListener('click', async () => {
        const old = statusOf(t);
        t.status = old === 'done' ? 'pending' : 'done';
        paint(); refresh();
        try {
          await track(api(`/api/topics/${t._id}`, jsonOpts('PATCH', { status: t.status })));
        } catch (err) {
          t.status = old;
          paint(); refresh();
        }
      });

      const remove = async () => {
        try {
          await track(api(`/api/topics/${t._id}`, { method: 'DELETE' }));
          list.splice(list.indexOf(t), 1);
          store.delete(`${t.subject}|${t.name}`);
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
          store.delete(`${t.subject}|${t.name}`);
          t.name = name;
          store.set(`${t.subject}|${t.name}`, t);
          input.value = name;
        } catch (err) {
          if (err.status === 409) alert('এই টপিক আগেই তালিকায় আছে।');
          input.value = t.name;
        }
      });

      li.append(stBtn, input, when, del);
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
        store.set(`${t.subject}|${t.name}`, t);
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

// ===================== study materials =====================
let materialsToken = 0;
async function loadMaterials() {
  const user = currentUser;
  const token = ++materialsToken;
  showMessage(materialsView, 'লোড হচ্ছে…');
  try {
    const list = await api(`/api/materials?user=${encodeURIComponent(user)}`);
    if (token !== materialsToken) return;
    renderMaterials(user, list);
  } catch (err) {
    if (token !== materialsToken) return;
    showMessage(materialsView, 'ম্যাটেরিয়াল লোড করা যায়নি। (' + err.message + ')', true);
  }
}

function renderMaterials(user, all) {
  const bySubject = new Map(subjects.map((s) => [s.id, []]));
  for (const m of all) bySubject.get(m.subject)?.push(m);

  materialsView.innerHTML = '';
  const summary = document.createElement('p');
  summary.className = 'topics-summary';
  materialsView.appendChild(summary);
  const updateSummary = () => {
    const total = [...bySubject.values()].reduce((n, l) => n + l.length, 0);
    const name = users.find((u) => u.id === user)?.name || user;
    summary.innerHTML = `${name} — মোট <b>${bn(total)}</b>টি ম্যাটেরিয়াল`;
  };
  updateSummary();

  // left sidebar of subjects; the right side shows the selected subject's card
  const layout = document.createElement('div');
  layout.className = 'mat-layout';
  const side = document.createElement('nav');
  side.className = 'mat-side';
  const main = document.createElement('div');
  main.className = 'mat-main';
  layout.append(side, main);
  materialsView.appendChild(layout);

  const sideBtns = new Map();
  const cards = new Map();
  let selected = localStorage.getItem('bcs-mat-subject');
  if (!bySubject.has(selected)) selected = subjects[0]?.id;
  const select = (id) => {
    selected = id;
    localStorage.setItem('bcs-mat-subject', id);
    for (const [sid, b] of sideBtns) b.classList.toggle('active', sid === id);
    for (const [sid, c] of cards) c.hidden = sid !== id;
    const b = sideBtns.get(id);
    if (b && side.scrollWidth > side.clientWidth) side.scrollLeft = b.offsetLeft - side.offsetLeft - 20; // phone strip
  };

  for (const s of subjects) {
    const list = bySubject.get(s.id);
    const card = document.createElement('div');
    card.className = 'card ' + groupClass(s);
    cards.set(s.id, card);

    const sideBtn = document.createElement('button');
    sideBtn.className = 'mat-side-btn ' + groupClass(s);
    const sideName = document.createElement('span');
    sideName.textContent = s.name;
    const sideCount = document.createElement('span');
    sideBtn.append(sideName, sideCount);
    sideBtn.addEventListener('click', () => select(s.id));
    sideBtns.set(s.id, sideBtn);
    side.appendChild(sideBtn);

    const head = document.createElement('div');
    head.className = 'card-head';
    const title = document.createElement('span');
    title.textContent = s.name;
    const badge = document.createElement('span');
    head.append(title, badge);

    const ol = document.createElement('ol');
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'এখনো কোনো ম্যাটেরিয়াল নেই';

    const refresh = () => {
      badge.textContent = `${bn(list.length)}টি`;
      badge.className = 'badge' + (list.length ? '' : ' zero');
      sideCount.textContent = bn(list.length);
      sideCount.className = 'badge' + (list.length ? '' : ' zero');
      empty.hidden = list.length > 0;
      updateSummary();
    };

    const addItem = (m) => {
      const li = document.createElement('li');
      // a link opens in a new tab; plain text is just shown
      let label;
      if (m.link) {
        label = document.createElement('a');
        label.className = 'mat-link';
        label.href = m.link;
        label.target = '_blank';
        label.rel = 'noopener noreferrer';
        label.title = m.link;
        label.textContent = '🔗 ' + m.name;
      } else {
        label = document.createElement('span');
        label.className = 'mat-text';
        label.textContent = m.name;
      }
      const del = document.createElement('button');
      del.className = 'del';
      del.title = 'মুছে ফেলুন';
      del.textContent = '×';

      const remove = async () => {
        try {
          await track(api(`/api/materials/${m._id}`, { method: 'DELETE' }));
          list.splice(list.indexOf(m), 1);
          li.remove();
          refresh();
        } catch (err) { console.error(err); }
      };
      del.addEventListener('click', () => {
        if (confirm(`"${m.name}" মুছে ফেলবেন?`)) remove();
      });

      li.append(label, del);
      ol.appendChild(li);
    };

    list.forEach(addItem);

    // add new: one box — a http(s) link becomes clickable, anything else is plain text
    const addName = document.createElement('input');
    addName.className = 'add';
    addName.placeholder = '+ নতুন ম্যাটেরিয়াল বা লিংক — তারপর Enter';
    addName.maxLength = 500;

    const submit = async () => {
      const text = addName.value.trim().replace(/\s+/g, ' ');
      if (!text) return;
      const isLink = /^https?:\/\/\S+$/i.test(text);
      const link = isLink ? text : '';
      const name = text.slice(0, 200);
      try {
        const m = await track(api('/api/materials', jsonOpts('POST', { user, subject: s.id, name, link })));
        list.push(m);
        addItem(m);
        addName.value = '';
        refresh();
        ol.scrollTop = ol.scrollHeight;
        addName.focus();
      } catch (err) {
        alert('যোগ করা যায়নি। (' + err.message + ')');
      }
    };
    addName.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    card.append(head, ol, empty, addName);
    main.appendChild(card);
    refresh();
  }
  select(selected);
}

// ===================== IT job: job tracker =====================
const JOB_STATUS = [
  { id: 'saved',     name: 'আবেদন বাকি' },
  { id: 'applied',   name: 'আবেদন করেছি' },
  { id: 'exam',      name: 'পরীক্ষা' },
  { id: 'interview', name: 'ইন্টারভিউ' },
  { id: 'offer',     name: 'অফার পেয়েছি' },
  { id: 'rejected',  name: 'বাদ পড়েছি' },
];
const LINK_RE = /^https?:\/\/\S+$/i;
const longDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${bn(d)} ${BN_MONTHS[m - 1]} ${bn(y)}`;
};
// Whole days from today (local) to an ISO date; negative = already past.
const daysUntil = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  return Math.round((new Date(y, m - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

let jobsToken = 0;
let jobFilter = 'all';
async function loadJobs() {
  const user = currentUser;
  const token = ++jobsToken;
  showMessage(jobsView, 'লোড হচ্ছে…');
  try {
    const list = await api(`/api/jobs?user=${encodeURIComponent(user)}`);
    if (token !== jobsToken) return;
    renderJobs(user, list);
  } catch (err) {
    if (token !== jobsToken) return;
    showMessage(jobsView, 'জব তালিকা লোড করা যায়নি। (' + err.message + ')', true);
  }
}

// Upcoming deadlines first (soonest on top), then no deadline, then past deadlines, rejected last.
function jobRank(j) {
  if (j.status === 'rejected') return [3, 0];
  if (!j.deadline) return [1, 0];
  const d = daysUntil(j.deadline);
  return d >= 0 ? [0, d] : [2, -d];
}

function renderJobs(user, list) {
  jobsView.innerHTML = '';
  const wrap = el('div', 'job-wrap');
  jobsView.appendChild(wrap);

  const summary = el('p', 'topics-summary');
  wrap.appendChild(summary);

  // ---- add / edit form ----
  const form = el('form', 'card job-form');
  form.noValidate = true;
  const formTitle = el('div', 'job-form-title', '+ নতুন জব পোস্ট');
  const fTitle = el('input');
  fTitle.placeholder = 'পদের নাম * (যেমন: Junior Software Engineer)';
  fTitle.maxLength = 200;
  const fCompany = el('input');
  fCompany.placeholder = 'প্রতিষ্ঠান';
  fCompany.maxLength = 200;
  const fLink = el('input');
  fLink.type = 'url';
  fLink.placeholder = '🔗 বিজ্ঞপ্তির লিংক (ঐচ্ছিক)';
  fLink.maxLength = 500;
  const fDeadlineLabel = el('label', 'job-date');
  const fDeadline = el('input');
  fDeadline.type = 'date';
  fDeadlineLabel.append(el('span', '', 'শেষ তারিখ'), fDeadline);
  const fNote = el('textarea');
  fNote.placeholder = 'নোট (ঐচ্ছিক) — যোগ্যতা, বেতন, পরীক্ষার তারিখ…';
  fNote.maxLength = 2000;
  fNote.rows = 2;
  const fSubmit = el('button', 'pill', 'যোগ করুন');
  fSubmit.type = 'submit';
  const fCancel = el('button', 'pill ghost', 'বাতিল');
  fCancel.type = 'button';
  fCancel.hidden = true;
  const row1 = el('div', 'job-row');
  row1.append(fTitle, fCompany);
  const row2 = el('div', 'job-row');
  row2.append(fLink, fDeadlineLabel);
  const btns = el('div', 'job-btns');
  btns.append(fCancel, fSubmit);
  form.append(formTitle, row1, row2, fNote, btns);
  wrap.appendChild(form);

  let editing = null;
  const resetForm = () => {
    editing = null;
    form.reset();
    formTitle.textContent = '+ নতুন জব পোস্ট';
    fSubmit.textContent = 'যোগ করুন';
    fCancel.hidden = true;
    form.classList.remove('editing');
  };
  const startEdit = (j) => {
    editing = j;
    fTitle.value = j.title;
    fCompany.value = j.company || '';
    fLink.value = j.link || '';
    fDeadline.value = j.deadline || '';
    fNote.value = j.note || '';
    formTitle.textContent = '✎ জব পোস্ট সম্পাদনা';
    fSubmit.textContent = 'সংরক্ষণ করুন';
    fCancel.hidden = false;
    form.classList.add('editing');
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    fTitle.focus({ preventScroll: true });
  };
  fCancel.addEventListener('click', resetForm);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      title: fTitle.value.trim().replace(/\s+/g, ' '),
      company: fCompany.value.trim().replace(/\s+/g, ' '),
      link: fLink.value.trim(),
      deadline: fDeadline.value,
      note: fNote.value.trim(),
    };
    if (!data.title) { fTitle.focus(); return; }
    if (data.link && !LINK_RE.test(data.link)) {
      alert('লিংক অবশ্যই http:// বা https:// দিয়ে শুরু হতে হবে।');
      fLink.focus();
      return;
    }
    fSubmit.disabled = true;
    try {
      if (editing) {
        const saved = await track(api(`/api/jobs/${editing._id}`, jsonOpts('PATCH', data)));
        Object.assign(editing, saved);
      } else {
        const saved = await track(api('/api/jobs', jsonOpts('POST', { user, ...data })));
        list.push(saved);
        if (jobFilter !== 'all' && jobFilter !== saved.status) jobFilter = 'all';
      }
      resetForm();
      paint();
    } catch (err) {
      alert('সংরক্ষণ করা যায়নি। (' + err.message + ')');
    } finally {
      fSubmit.disabled = false;
    }
  });

  // ---- filter by status ----
  const filters = el('div', 'job-filters');
  wrap.appendChild(filters);
  const grid = el('div', 'job-grid');
  wrap.appendChild(grid);

  const jobCard = (j) => {
    const card = el('div', 'job-card st-' + j.status);
    const top = el('div', 'job-top');
    top.appendChild(el('div', 'job-title', j.title));
    const sel = el('select', 'job-status');
    sel.setAttribute('aria-label', 'অবস্থা');
    for (const st of JOB_STATUS) {
      const o = el('option', '', st.name);
      o.value = st.id;
      sel.appendChild(o);
    }
    sel.value = j.status;
    sel.addEventListener('change', async () => {
      const old = j.status;
      j.status = sel.value;
      try {
        await track(api(`/api/jobs/${j._id}`, jsonOpts('PATCH', { status: j.status })));
      } catch (err) {
        j.status = old;
        alert('অবস্থা বদলানো যায়নি।');
      }
      paint();
    });
    top.appendChild(sel);
    card.appendChild(top);

    if (j.company) card.appendChild(el('div', 'job-company', '🏢 ' + j.company));
    if (j.deadline) {
      const d = daysUntil(j.deadline);
      const waiting = j.status === 'saved';
      let left = '';
      let cls = 'job-deadline';
      if (d < 0) { left = 'সময় শেষ'; cls += ' over'; }
      else if (d === 0) { left = 'আজই শেষ দিন!'; if (waiting) cls += ' soon'; }
      else { left = `আর ${bn(d)} দিন বাকি`; if (waiting && d <= 3) cls += ' soon'; }
      card.appendChild(el('div', cls, `⏰ শেষ তারিখ: ${longDate(j.deadline)} · ${left}`));
    }
    if (j.note) card.appendChild(el('div', 'job-note', j.note));

    const actions = el('div', 'job-actions');
    if (j.link) {
      const a = el('a', 'job-link', '🔗 বিজ্ঞপ্তি দেখুন');
      a.href = j.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = j.link;
      actions.appendChild(a);
    }
    actions.appendChild(el('span', 'spacer'));
    const edit = el('button', 'job-btn', '✎ সম্পাদনা');
    edit.addEventListener('click', () => startEdit(j));
    const del = el('button', 'job-btn danger', '× মুছুন');
    del.addEventListener('click', async () => {
      if (!confirm(`"${j.title}" মুছে ফেলবেন?`)) return;
      try {
        await track(api(`/api/jobs/${j._id}`, { method: 'DELETE' }));
        list.splice(list.indexOf(j), 1);
        if (editing === j) resetForm();
        paint();
      } catch (err) {
        alert('মুছে ফেলা যায়নি।');
      }
    });
    actions.append(edit, del);
    card.appendChild(actions);
    return card;
  };

  function paint() {
    const name = users.find((u) => u.id === user)?.name || user;
    const applied = list.filter((j) => j.status !== 'saved').length;
    summary.innerHTML = `${name} — মোট <b>${bn(list.length)}</b>টি জব পোস্ট · ${bn(applied)}টিতে আবেদন করা হয়েছে`;

    filters.innerHTML = '';
    for (const f of [{ id: 'all', name: 'সব' }, ...JOB_STATUS]) {
      const n = f.id === 'all' ? list.length : list.filter((j) => j.status === f.id).length;
      if (f.id !== 'all' && !n && jobFilter !== f.id) continue;
      const b = el('button', 'job-filter st-' + f.id + (jobFilter === f.id ? ' active' : ''), `${f.name} (${bn(n)})`);
      b.addEventListener('click', () => { jobFilter = f.id; paint(); });
      filters.appendChild(b);
    }

    grid.innerHTML = '';
    const shown = list
      .filter((j) => jobFilter === 'all' || j.status === jobFilter)
      .sort((a, b) => {
        const [ra, da] = jobRank(a), [rb, db] = jobRank(b);
        return ra - rb || da - db || String(b.createdAt).localeCompare(String(a.createdAt));
      });
    if (!shown.length) {
      grid.appendChild(el('div', 'message', list.length ? 'এই অবস্থায় কোনো জব নেই' : 'এখনো কোনো জব পোস্ট যোগ করা হয়নি — উপরের ফর্মে যোগ করুন'));
      return;
    }
    for (const j of shown) grid.appendChild(jobCard(j));
  }
  paint();
}

// ===================== IT job: preparation topics =====================
const prepTimers = new Map(); // topic id -> { timer, save }
function flushPrep() {
  for (const [id, p] of [...prepTimers]) {
    clearTimeout(p.timer);
    prepTimers.delete(id);
    p.save();
  }
}
window.addEventListener('pagehide', flushPrep);

let prepToken = 0;
async function loadPrep() {
  const user = currentUser;
  const token = ++prepToken;
  showMessage(jobprepView, 'লোড হচ্ছে…');
  try {
    const list = await api(`/api/prep?user=${encodeURIComponent(user)}`);
    if (token !== prepToken) return;
    renderPrep(user, list);
  } catch (err) {
    if (token !== prepToken) return;
    showMessage(jobprepView, 'টপিক লোড করা যায়নি। (' + err.message + ')', true);
  }
}

function renderPrep(user, list) {
  jobprepView.innerHTML = '';
  const wrap = el('div', 'prep-wrap');
  jobprepView.appendChild(wrap);

  const summary = el('p', 'topics-summary');
  wrap.appendChild(summary);
  const updateSummary = () => {
    const name = users.find((u) => u.id === user)?.name || user;
    const done = list.filter((t) => t.status === 'done').length;
    summary.innerHTML = `${name} — মোট <b>${bn(list.length)}</b>টি টপিক · `
      + `<span class="sum-done">${bn(done)}টি সম্পন্ন</span> · <span class="sum-pending">${bn(list.length - done)}টি বাকি</span>`;
  };
  // Old topics have no date: use the day they were created.
  const dateOf = (t) => t.date || (t.createdAt ? toISO(new Date(t.createdAt)) : '');

  // ---- add form ----
  const form = el('form', 'card job-form');
  const fName = el('input');
  fName.placeholder = 'টপিকের নাম * (যেমন: Data Structures, SQL Joins)';
  fName.maxLength = 200;
  const fDesc = el('textarea');
  fDesc.placeholder = 'বিবরণ (ঐচ্ছিক) — কী পড়বেন, রিসোর্স, নোট…';
  fDesc.maxLength = 5000;
  fDesc.rows = 3;
  const fDateLabel = el('label', 'job-date');
  const fDate = el('input');
  fDate.type = 'date';
  fDate.value = toISO(new Date());
  fDate.required = true;
  fDateLabel.append(el('span', '', 'তারিখ'), fDate);
  const fSubmit = el('button', 'pill', 'যোগ করুন');
  fSubmit.type = 'submit';
  const btns = el('div', 'job-btns prep-btns');
  btns.append(fDateLabel, fSubmit);
  form.append(el('div', 'job-form-title', '+ নতুন টপিক'), fName, fDesc, btns);
  wrap.appendChild(form);

  const ol = el('div', 'prep-list');
  wrap.appendChild(ol);
  const empty = el('div', 'message', 'এখনো কোনো টপিক নেই — উপরের ফর্মে যোগ করুন');
  wrap.appendChild(empty);
  const refresh = () => {
    empty.hidden = list.length > 0;
    updateSummary();
  };

  const cards = new Map(); // topic -> card element
  // Newest date first; same date: newest added first.
  const order = () => {
    const sorted = [...list].sort((a, b) =>
      dateOf(b).localeCompare(dateOf(a)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    for (const t of sorted) ol.appendChild(cards.get(t));
  };

  const prepCard = (t) => {
    const card = el('div', 'card prep-card');
    const head = el('div', 'prep-head');
    const st = el('button', 'st');
    const name = el('input', 'prep-name');
    name.value = t.name;
    name.maxLength = 200;
    name.setAttribute('aria-label', 'টপিকের নাম');
    const date = el('span', 'prep-date', dateOf(t) ? '📅 ' + longDate(dateOf(t)) : '');
    const del = el('button', 'del', '×');
    del.title = 'মুছে ফেলুন';
    head.append(st, name, date, del);

    // red = not done, green = done; tap ✓/✗ to switch
    const paint = () => {
      const done = t.status === 'done';
      card.classList.toggle('done', done);
      card.classList.toggle('pending', !done);
      st.textContent = done ? '✓' : '✗';
      st.title = done ? 'সম্পন্ন — বাকি করতে চাপুন' : 'বাকি — সম্পন্ন করতে চাপুন';
    };
    paint();
    st.addEventListener('click', async () => {
      const old = t.status;
      t.status = old === 'done' ? 'pending' : 'done';
      paint();
      refresh();
      try {
        await track(api(`/api/prep/${t._id}`, jsonOpts('PATCH', { status: t.status })));
      } catch (err) {
        t.status = old;
        paint();
        refresh();
      }
    });
    const desc = el('textarea', 'prep-desc');
    desc.value = t.description || '';
    desc.placeholder = 'বিবরণ লিখুন…';
    desc.maxLength = 5000;
    desc.rows = 1;
    card.append(head, desc);

    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') name.blur();
      if (e.key === 'Escape') { name.value = t.name; name.blur(); }
    });
    name.addEventListener('change', async () => {
      const v = name.value.trim().replace(/\s+/g, ' ');
      if (!v || v === t.name) { name.value = t.name; return; }
      try {
        await track(api(`/api/prep/${t._id}`, jsonOpts('PATCH', { name: v })));
        t.name = v;
        name.value = v;
      } catch (err) {
        name.value = t.name;
      }
    });

    // description saves itself while typing (debounced) and when leaving the box
    const saveDesc = () => {
      const v = desc.value.trim();
      if (v === (t.description || '')) return;
      const old = t.description;
      t.description = v;
      track(api(`/api/prep/${t._id}`, jsonOpts('PATCH', { description: v }, { keepalive: true })))
        .catch(() => { t.description = old; });
    };
    desc.addEventListener('input', () => {
      autosize(desc);
      clearTimeout(prepTimers.get(t._id)?.timer);
      prepTimers.set(t._id, { timer: setTimeout(() => { prepTimers.delete(t._id); saveDesc(); }, 800), save: saveDesc });
    });
    desc.addEventListener('blur', () => {
      clearTimeout(prepTimers.get(t._id)?.timer);
      prepTimers.delete(t._id);
      saveDesc();
    });

    del.addEventListener('click', async () => {
      if (!confirm(`"${t.name}" মুছে ফেলবেন?`)) return;
      clearTimeout(prepTimers.get(t._id)?.timer);
      prepTimers.delete(t._id);
      try {
        await track(api(`/api/prep/${t._id}`, { method: 'DELETE' }));
        list.splice(list.indexOf(t), 1);
        cards.delete(t);
        card.remove();
        refresh();
      } catch (err) {
        alert('মুছে ফেলা যায়নি।');
      }
    });
    cards.set(t, card);
    return card;
  };

  for (const t of list) prepCard(t);
  order();
  ol.querySelectorAll('.prep-desc').forEach(autosize);
  refresh();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameV = fName.value.trim().replace(/\s+/g, ' ');
    if (!nameV) { fName.focus(); return; }
    fSubmit.disabled = true;
    try {
      const date = fDate.value || toISO(new Date());
      const t = await track(api('/api/prep', jsonOpts('POST', { user, name: nameV, description: fDesc.value.trim(), date })));
      list.push(t);
      const card = prepCard(t);
      order();
      autosize(card.querySelector('.prep-desc'));
      fName.value = '';
      fDesc.value = '';
      refresh();
      fName.focus();
    } catch (err) {
      alert('যোগ করা যায়নি। (' + err.message + ')');
    } finally {
      fSubmit.disabled = false;
    }
  });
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

function blurActive() {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}

function switchUser(id) {
  if (id === currentUser) return;
  blurActive();
  flushAll();
  flushPrep();
  currentUser = id;
  localStorage.setItem('bcs-user', id);
  document.body.dataset.user = id;
  renderUserSwitch();
  showView();
}

function setView(v) {
  blurActive();
  flushAll();
  flushPrep();
  view = v;
  localStorage.setItem('bcs-view', v);
  localStorage.setItem('bcs-view-' + modeOf(v), v);
  showView();
}

// Switch between the BCS section and the IT-job section; opens that section's last tab.
function setMode(m) {
  if (modeOf(view) === m) return;
  const last = localStorage.getItem('bcs-view-' + m);
  setView(MODE_VIEWS[m].includes(last) ? last : MODE_VIEWS[m][0]);
}

function showView() {
  const mode = modeOf(view);
  document.body.dataset.mode = mode;
  document.body.classList.toggle('view-list', view !== 'week');
  $('title').textContent = MODE_TITLES[mode];
  document.title = MODE_TITLES[mode];
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  document.querySelectorAll('.tab').forEach((t) => {
    t.hidden = t.dataset.for !== mode;
    t.classList.toggle('active', t.dataset.view === view);
  });
  topicsView.hidden = view !== 'topics';
  materialsView.hidden = view !== 'materials';
  jobsView.hidden = view !== 'jobs';
  jobprepView.hidden = view !== 'jobprep';
  if (view === 'topics') loadTopics();
  else if (view === 'materials') loadMaterials();
  else if (view === 'jobs') loadJobs();
  else if (view === 'jobprep') loadPrep();
  else loadWeek();
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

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
