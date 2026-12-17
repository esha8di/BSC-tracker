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

const VIEWS = ['week', 'topics', 'materials'];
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

// Ask for a link; returns the cleaned link, '' to remove, or null if cancelled / invalid.
function askLink(current = '') {
  const v = prompt('লিংক দিন (https://… ) — মুছতে ফাঁকা রাখুন:', current);
  if (v === null) return null;
  const link = v.trim();
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    alert('লিংক অবশ্যই http:// বা https:// দিয়ে শুরু হতে হবে।');
    return null;
  }
  return link;
}

function renderMaterials(user, all) {
  const bySubject = new Map(subjects.map((s) => [s.id, []]));
  for (const m of all) bySubject.get(m.subject)?.push(m);

  materialsView.innerHTML = '';
  const summary = document.createElement('p');
  summary.className = 'topics-summary';
  materialsView.appendChild(summary);
  const updateSummary = () => {
    const items = [...bySubject.values()].flat();
    const done = items.filter((m) => statusOf(m) === 'done').length;
    const name = users.find((u) => u.id === user)?.name || user;
    summary.innerHTML =
      `${name} — মোট <b>${bn(items.length)}</b>টি ম্যাটেরিয়াল · ` +
      `<span class="sum-done">✓ ${bn(done)}টি শেষ</span> · ` +
      `<span class="sum-pending">✗ ${bn(items.length - done)}টি বাকি</span>`;
  };
  updateSummary();

  const grid = document.createElement('div');
  grid.className = 'topic-grid';
  materialsView.appendChild(grid);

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
    empty.textContent = 'এখনো কোনো ম্যাটেরিয়াল নেই';

    const refresh = () => {
      const done = list.filter((m) => statusOf(m) === 'done').length;
      badge.textContent = `${bn(done)}/${bn(list.length)} শেষ`;
      badge.className = 'badge' + (list.length ? '' : ' zero');
      empty.hidden = list.length > 0;
      updateSummary();
    };

    const patch = (m, data) => track(api(`/api/materials/${m._id}`, jsonOpts('PATCH', data)));

    const addItem = (m) => {
      const li = document.createElement('li');
      const stBtn = document.createElement('button');
      stBtn.className = 'st';
      const input = document.createElement('input');
      input.value = m.name;
      input.maxLength = 200;
      input.setAttribute('aria-label', 'ম্যাটেরিয়ালের নাম');
      const linkA = document.createElement('a');
      linkA.className = 'link-a';
      linkA.target = '_blank';
      linkA.rel = 'noopener noreferrer';
      linkA.textContent = '🔗';
      linkA.title = 'লিংক খুলুন';
      const linkBtn = document.createElement('button');
      linkBtn.className = 'link-btn';
      const del = document.createElement('button');
      del.className = 'del';
      del.title = 'মুছে ফেলুন';
      del.textContent = '×';

      const paint = () => {
        const st = statusOf(m);
        li.className = st;
        stBtn.textContent = st === 'done' ? '✓' : '✗';
        stBtn.title = st === 'done' ? 'শেষ — ক্লিক করে "বাকি" করুন' : 'বাকি — ক্লিক করে "শেষ" করুন';
        linkA.hidden = !m.link;
        if (m.link) linkA.href = m.link; else linkA.removeAttribute('href');
        linkBtn.textContent = m.link ? '✎' : '+🔗';
        linkBtn.title = m.link ? 'লিংক বদলান' : 'লিংক যোগ করুন';
      };
      paint();

      stBtn.addEventListener('click', async () => {
        const old = statusOf(m);
        m.status = old === 'done' ? 'pending' : 'done';
        paint(); refresh();
        try { await patch(m, { status: m.status }); }
        catch (err) { m.status = old; paint(); refresh(); }
      });

      linkBtn.addEventListener('click', async () => {
        const link = askLink(m.link || '');
        if (link === null || link === (m.link || '')) return;
        const old = m.link;
        m.link = link;
        paint();
        try { await patch(m, { link }); }
        catch (err) { m.link = old; paint(); alert('লিংক সংরক্ষণ করা যায়নি।'); }
      });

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

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') { input.value = m.name; input.blur(); }
      });
      input.addEventListener('change', async () => {
        const name = input.value.trim().replace(/\s+/g, ' ');
        if (name === m.name) { input.value = m.name; return; }
        if (!name) {
          if (confirm(`"${m.name}" মুছে ফেলবেন?`)) remove();
          else input.value = m.name;
          return;
        }
        try {
          await patch(m, { name });
          m.name = name;
          input.value = name;
        } catch (err) {
          input.value = m.name;
        }
      });

      li.append(stBtn, input, linkA, linkBtn, del);
      ol.appendChild(li);
    };

    list.forEach(addItem);

    // add new: name + optional link
    const addRow = document.createElement('div');
    addRow.className = 'add-row';
    const addName = document.createElement('input');
    addName.className = 'add';
    addName.placeholder = '+ নতুন ম্যাটেরিয়াল (বই, PDF, ভিডিও…)';
    addName.maxLength = 200;
    const addLink = document.createElement('input');
    addLink.className = 'add';
    addLink.type = 'url';
    addLink.placeholder = '🔗 লিংক (ঐচ্ছিক) — তারপর Enter';
    addLink.maxLength = 500;
    addRow.append(addName, addLink);

    const submit = async () => {
      const name = addName.value.trim().replace(/\s+/g, ' ');
      const link = addLink.value.trim();
      if (!name) { addName.focus(); return; }
      if (link && !/^https?:\/\/\S+$/i.test(link)) {
        alert('লিংক অবশ্যই http:// বা https:// দিয়ে শুরু হতে হবে।');
        return;
      }
      try {
        const m = await track(api('/api/materials', jsonOpts('POST', { user, subject: s.id, name, link })));
        list.push(m);
        addItem(m);
        addName.value = '';
        addLink.value = '';
        refresh();
        ol.scrollTop = ol.scrollHeight;
        addName.focus();
      } catch (err) {
        alert('যোগ করা যায়নি। (' + err.message + ')');
      }
    };
    addName.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    addLink.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    card.append(head, ol, empty, addRow);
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

function blurActive() {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}

function switchUser(id) {
  if (id === currentUser) return;
  blurActive();
  flushAll();
  currentUser = id;
  localStorage.setItem('bcs-user', id);
  document.body.dataset.user = id;
  renderUserSwitch();
  showView();
}

function setView(v) {
  blurActive();
  flushAll();
  view = v;
  localStorage.setItem('bcs-view', v);
  showView();
}

function showView() {
  document.body.classList.toggle('view-list', view !== 'week');
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  topicsView.hidden = view !== 'topics';
  materialsView.hidden = view !== 'materials';
  if (view === 'topics') loadTopics();
  else if (view === 'materials') loadMaterials();
  else loadWeek();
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
