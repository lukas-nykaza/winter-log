(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const PLAN = window.PLAN;

  const ITEMS = [
    { key: 'run',     label: 'Run' },
    { key: 'core',    label: 'Core' },
    { key: 'drills',  label: 'Form drills' },
    { key: 'strides', label: 'Strides' },
    { key: 'lifting', label: 'Lifting' },
    { key: 'xt',      label: 'Cross-training' },
  ];
  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const ERRORS = {
    bad_pin: 'Wrong PIN.',
    locked: 'Too many wrong PINs. Try again in 10 minutes.',
    future: "You can't log future days.",
    bad_item: 'Unknown item.',
    invalid: 'PIN must be 4 digits.',
  };

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Dates (local time, 'YYYY-MM-DD' strings) ----------
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = () => ymd(new Date());
  const fmt = (s, opts) => parse(s).toLocaleDateString(undefined, opts);
  const weekDays = (w) => Array.from({ length: 7 }, (_, i) => addDays(w.start, i));
  const weekEnd = (w) => addDays(w.start, 6);

  PLAN.weeks.forEach((w, i) => { if (!w.id) w.id = 'week' + (i + 1); });

  // ---------- State ----------
  const state = {
    people: [],
    logs: new Map(),   // personId -> Map(day -> Set(item))
    me: loadMe(),      // { id, pin }
    view: location.hash === '#board' ? 'board' : 'log',
    weekIdx: 0,
    day: null,
    lastToday: today(),
    loaded: false,
    pending: 0,
    updatedAt: null,
  };

  function loadMe() {
    try { return JSON.parse(localStorage.getItem('wl_me')); } catch { return null; }
  }
  function saveMe() {
    if (state.me) localStorage.setItem('wl_me', JSON.stringify(state.me));
    else localStorage.removeItem('wl_me');
  }
  const myName = () => state.people.find((p) => p.id === state.me?.id)?.name || '';

  const has = (p, d, item) => state.logs.get(p)?.get(d)?.has(item) || false;
  function setLocal(p, d, item, on) {
    if (!state.logs.has(p)) state.logs.set(p, new Map());
    const m = state.logs.get(p);
    if (!m.has(d)) m.set(d, new Set());
    if (on) m.get(d).add(item); else m.get(d).delete(item);
  }
  const anyLogged = (p, d) => (state.logs.get(p)?.get(d)?.size || 0) > 0;

  // ---------- Supabase REST ----------
  const configured = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY &&
    !CFG.SUPABASE_URL.includes('YOUR-') && !CFG.SUPABASE_KEY.includes('YOUR-'));

  async function api(path, opts = {}) {
    const headers = { apikey: CFG.SUPABASE_KEY, 'Content-Type': 'application/json' };
    // Legacy anon keys are JWTs and also go in Authorization; new sb_publishable_ keys don't.
    if (!CFG.SUPABASE_KEY.startsWith('sb_')) headers.Authorization = 'Bearer ' + CFG.SUPABASE_KEY;
    const res = await fetch(CFG.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/' + path, { ...opts, headers });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error((data && data.message) || `Server error (${res.status})`);
    return data;
  }
  const rpc = (fn, args) => api('rpc/' + fn, { method: 'POST', body: JSON.stringify(args) });

  async function fetchLogs() {
    const first = PLAN.weeks[0].start;
    const last = weekEnd(PLAN.weeks[PLAN.weeks.length - 1]);
    const out = [];
    for (let off = 0; ; off += 1000) {
      const page = await api(`logs?select=person_id,day,item&day=gte.${first}&day=lte.${last}` +
        `&order=day.asc,person_id.asc,item.asc&limit=1000&offset=${off}`);
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  }

  async function refresh() {
    if (state.pending) return;
    try {
      const [people, logs] = await Promise.all([api('people?select=id,name&order=sort.asc,name.asc'), fetchLogs()]);
      if (state.pending) return; // a toggle started meanwhile; don't clobber it
      state.people = people;
      state.logs = new Map();
      for (const r of logs) setLocal(r.person_id, r.day, r.item, true);
      state.loaded = true;
      state.updatedAt = new Date();
      if (state.me && !people.some((p) => p.id === state.me.id)) { state.me = null; saveMe(); }
      banner('');
    } catch (e) {
      banner("Couldn't reach the server: " + e.message);
    }
    render();
  }

  // ---------- Scoring ----------
  function targetsFor(pid, w) {
    const o = (PLAN.overrides || {})[pid] || {};
    return { ...PLAN.defaultTargets, ...(w.targets || {}), ...(o.all || {}), ...(o[w.id] || {}) };
  }

  function scoreWeek(pid, w, t = today()) {
    const days = weekDays(w);
    const over = t > weekEnd(w);
    const tg = targetsFor(pid, w);
    let earned = 0, missed = 0;
    for (const it of ITEMS) {
      const n = tg[it.key] || 0;
      if (!n) continue;
      const done = Math.min(days.filter((d) => has(pid, d, it.key)).length, n);
      earned += done;
      if (n >= 7) missed += days.filter((d) => d < t && !has(pid, d, it.key)).length; // daily: live
      else if (over) missed += n - done;                                               // weekly: at week end
    }
    for (const wo of w.workouts || []) {
      if (days.some((d) => has(pid, d, wo.id))) earned++;
      else if (over) missed++;
    }
    return { earned, missed, net: earned - missed };
  }

  function scoreTotal(pid) {
    const t = today();
    let earned = 0, missed = 0;
    for (const w of PLAN.weeks) {
      if (w.start > t) continue;
      const s = scoreWeek(pid, w, t);
      earned += s.earned; missed += s.missed;
    }
    return { earned, missed, net: earned - missed };
  }

  const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0');

  // ---------- Position (which week/day is shown) ----------
  function initPosition() {
    const t = today();
    let i = PLAN.weeks.findIndex((w) => t >= w.start && t <= weekEnd(w));
    if (i < 0) i = t < PLAN.weeks[0].start ? 0 : PLAN.weeks.length - 1;
    selectWeek(i);
  }
  function selectWeek(i) {
    state.weekIdx = i;
    const w = PLAN.weeks[i], t = today();
    state.day = t >= w.start && t <= weekEnd(w) ? t : t < w.start ? w.start : weekEnd(w);
  }

  // ---------- Rendering ----------
  function render() {
    $('#view-log').hidden = state.view !== 'log';
    $('#view-board').hidden = state.view !== 'board';
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
    $('#userBtn').textContent = state.me ? (myName() || 'Account') : 'Log in';
    if (state.view === 'log') renderLog(); else renderBoard();
  }

  function itemRow({ key, label, sub, on, disabled, workout, complete }) {
    return `<button class="item ${on ? 'on' : ''} ${complete ? 'complete' : ''}" data-item="${esc(key)}"
      ${workout ? 'data-workout="1"' : ''} ${disabled ? 'disabled' : ''} aria-pressed="${on}">
      <span class="txt"><span class="name">${esc(label)}</span><span class="sub">${esc(sub)}</span></span>
      <span class="check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
    </button>`;
  }

  function renderLog() {
    const el = $('#view-log');
    if (!state.me) {
      el.innerHTML = `<div class="empty">
        <div class="snow">❄</div>
        <p>Log in to record your training.</p>
        <button class="primary" id="goLogin">Log in</button>
        <p class="muted">Or check the <a href="#" id="goBoard">leaderboard</a>.</p>
      </div>`;
      $('#goLogin').onclick = openLogin;
      $('#goBoard').onclick = (e) => { e.preventDefault(); state.view = 'board'; render(); };
      return;
    }
    if (!state.loaded) { el.innerHTML = `<div class="empty"><p class="muted">Loading…</p></div>`; return; }

    const pid = state.me.id, t = today();
    const w = PLAN.weeks[state.weekIdx], days = weekDays(w);
    const tg = targetsFor(pid, w);
    const sc = scoreWeek(pid, w, t);
    const future = state.day > t;
    const short = { month: 'short', day: 'numeric' };

    let h = `
      <div class="weeknav">
        <button class="icon" id="prevW" ${state.weekIdx === 0 ? 'disabled' : ''} aria-label="Previous week">‹</button>
        <div class="wk"><div class="title">${esc(w.label)}</div>
          <div class="sub">${fmt(w.start, short)} – ${fmt(weekEnd(w), short)}</div></div>
        <button class="icon" id="nextW" ${state.weekIdx === PLAN.weeks.length - 1 ? 'disabled' : ''} aria-label="Next week">›</button>
      </div>
      <div class="days">${days.map((d, i) => `
        <button class="day ${d === state.day ? 'sel' : ''} ${d === t ? 'today' : ''} ${anyLogged(pid, d) ? 'dot' : ''}"
          data-day="${d}" ${d > t ? 'data-future="1"' : ''}>
          <span>${DAY_NAMES[i]}</span><b>${parse(d).getDate()}</b></button>`).join('')}
      </div>
      <div class="score">
        <div><span class="big">${signed(sc.net)}</span><span class="lbl">pts this week</span></div>
        <div class="pm"><span class="plus">+${sc.earned}</span><span class="minus">−${sc.missed}</span></div>
      </div>`;

    if (t < PLAN.weeks[0].start) h += `<p class="note">Training starts ${fmt(PLAN.weeks[0].start, { weekday: 'long', month: 'short', day: 'numeric' })}.</p>`;
    else if (future) h += `<p class="note">This day hasn't happened yet.</p>`;

    h += `<h3>${state.day === t ? 'Today · ' : ''}${fmt(state.day, { weekday: 'long', month: 'short', day: 'numeric' })}</h3><div class="list">`;
    for (const it of ITEMS) {
      const n = tg[it.key] || 0;
      if (!n) continue;
      const cnt = days.filter((d) => has(pid, d, it.key)).length;
      h += itemRow({
        key: it.key, label: it.label,
        sub: n >= 7 ? `${cnt}/7 · every day` : `${Math.min(cnt, n)}/${n} this week${cnt > n ? ' (target hit)' : ''}`,
        on: has(pid, state.day, it.key), disabled: future, complete: cnt >= n,
      });
    }
    h += `</div>`;

    if (w.workouts && w.workouts.length) {
      h += `<h3>Workouts this week</h3><div class="list">`;
      for (const wo of w.workouts) {
        const doneDays = days.filter((d) => has(pid, d, wo.id));
        const on = doneDays.length > 0;
        const sub = !on ? 'Not done yet'
          : doneDays.includes(state.day) ? 'Done this day'
          : `Done ${fmt(doneDays[0], { weekday: 'long' })}`;
        h += itemRow({ key: wo.id, label: wo.name, sub, on, disabled: future && !on, workout: true, complete: on });
      }
      h += `</div>`;
    }
    if (w.notes) h += `<p class="note">${esc(w.notes)}</p>`;

    el.innerHTML = h;
    $('#prevW').onclick = () => { selectWeek(state.weekIdx - 1); render(); };
    $('#nextW').onclick = () => { selectWeek(state.weekIdx + 1); render(); };
    el.querySelectorAll('.day').forEach((b) => b.onclick = () => { state.day = b.dataset.day; render(); });
    el.querySelectorAll('.item').forEach((b) => b.onclick = () => toggle(b.dataset.item, !!b.dataset.workout));
  }

  function renderBoard() {
    const el = $('#view-board');
    if (!state.loaded) { el.innerHTML = `<div class="empty"><p class="muted">Loading…</p></div>`; return; }
    const rows = state.people.map((p) => ({ ...p, ...scoreTotal(p.id) }))
      .sort((a, b) => b.net - a.net || a.missed - b.missed || a.name.localeCompare(b.name));
    let rank = 0, prev = null;
    rows.forEach((r, i) => { if (r.net !== prev) { rank = i + 1; prev = r.net; } r.rank = rank; });

    const t = today();
    const cur = PLAN.weeks.find((w) => t >= w.start && t <= weekEnd(w));
    const sub = t < PLAN.weeks[0].start
      ? `Starts ${fmt(PLAN.weeks[0].start, { weekday: 'short', month: 'short', day: 'numeric' })}`
      : cur ? `${cur.label} in progress` : 'Final standings';

    el.innerHTML = `
      <div class="boardhead">
        <div><h2>${esc(PLAN.season || 'Standings')}</h2><div class="sub">${esc(sub)}</div></div>
        <button class="icon" id="refreshBtn" aria-label="Refresh">↻</button>
      </div>
      <ol class="board">${rows.map((r) => `
        <li class="${r.id === state.me?.id ? 'me' : ''} ${r.rank <= 3 && r.net > 0 ? 'r' + r.rank : ''}">
          <span class="rank">${r.rank}</span>
          <span class="who">${esc(r.name)}</span>
          <span class="pm"><span class="plus">+${r.earned}</span><span class="minus">−${r.missed}</span></span>
          <span class="pts">${signed(r.net)}</span>
        </li>`).join('')}
      </ol>
      ${rows.length ? '' : '<p class="muted center">No one here yet.</p>'}
      <p class="muted center small">Updated ${state.updatedAt ? state.updatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'}</p>`;
    $('#refreshBtn').onclick = refresh;
  }

  // ---------- Actions ----------
  async function toggle(item, isWorkout) {
    const pid = state.me.id;
    const w = PLAN.weeks[state.weekIdx];
    let changes;
    if (isWorkout) {
      const doneDays = weekDays(w).filter((d) => has(pid, d, item));
      changes = doneDays.length ? doneDays.map((d) => ({ day: d, done: false }))
                                : [{ day: state.day, done: true }];
    } else {
      changes = [{ day: state.day, done: !has(pid, state.day, item) }];
    }
    if (changes.some((c) => c.done && c.day > today())) return;

    changes.forEach((c) => setLocal(pid, c.day, item, c.done));
    state.pending++;
    render();
    if (navigator.vibrate) navigator.vibrate(10);
    try {
      for (const c of changes) {
        const r = await rpc('set_log', { p_person: pid, p_pin: state.me.pin, p_day: c.day, p_item: item, p_done: c.done });
        if (r !== 'ok') {
          const err = new Error(ERRORS[r] || r);
          err.code = r;
          throw err;
        }
      }
    } catch (e) {
      changes.forEach((c) => setLocal(pid, c.day, item, !c.done));
      if (e.code === 'bad_pin') {
        state.me = null; saveMe();
        toast('Your PIN changed. Please log in again.');
      } else {
        toast("Didn't save: " + e.message);
      }
    } finally {
      state.pending--;
      render();
    }
  }

  function openLogin() {
    if (!state.people.length) { toast('Still loading, try again in a second.'); return; }
    const sel = $('#loginName');
    sel.innerHTML = state.people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    const last = localStorage.getItem('wl_last');
    if (last && state.people.some((p) => p.id === last)) sel.value = last;
    $('#loginPin').value = '';
    $('#loginErr').textContent = '';
    $('#loginDlg').showModal();
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('#loginName').value, pin = $('#loginPin').value.trim();
    if (!/^\d{4}$/.test(pin)) { $('#loginErr').textContent = ERRORS.invalid; return; }
    const btn = e.submitter || $('#loginForm .primary');
    btn.disabled = true;
    try {
      const r = await rpc('verify_pin', { p_person: id, p_pin: pin });
      if (r !== 'ok') { $('#loginErr').textContent = ERRORS[r] || r; return; }
      state.me = { id, pin };
      saveMe();
      localStorage.setItem('wl_last', id);
      $('#loginDlg').close();
      state.view = 'log';
      initPosition();
      render();
    } catch (err) {
      $('#loginErr').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  $('#pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#newPin').value.trim(), b = $('#newPin2').value.trim();
    if (!/^\d{4}$/.test(a)) { $('#pinErr').textContent = ERRORS.invalid; return; }
    if (a !== b) { $('#pinErr').textContent = "PINs don't match."; return; }
    try {
      const r = await rpc('change_pin', { p_person: state.me.id, p_old: state.me.pin, p_new: a });
      if (r !== 'ok') { $('#pinErr').textContent = ERRORS[r] || r; return; }
      state.me.pin = a;
      saveMe();
      $('#accountDlg').close();
      toast('PIN changed.');
    } catch (err) {
      $('#pinErr').textContent = err.message;
    }
  });

  $('#logoutBtn').onclick = () => {
    state.me = null; saveMe();
    $('#accountDlg').close();
    render();
  };

  $('#userBtn').onclick = () => {
    if (!state.me) return openLogin();
    $('#accountName').textContent = myName();
    $('#newPin').value = ''; $('#newPin2').value = ''; $('#pinErr').textContent = '';
    $('#accountDlg').showModal();
  };

  document.querySelectorAll('dialog [data-close]').forEach((b) => b.onclick = () => b.closest('dialog').close());
  document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => {
    state.view = b.dataset.view;
    render();
    window.scrollTo(0, 0);
  });

  // ---------- Toast / banner ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
  }
  function banner(msg) {
    const b = $('#banner');
    b.textContent = msg; b.hidden = !msg;
  }

  // ---------- Start ----------
  if (!configured) {
    banner('Setup needed: paste your Supabase URL and key into config.js.');
    return;
  }
  initPosition();
  render();
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (today() !== state.lastToday) { state.lastToday = today(); initPosition(); }
    refresh();
  });
})();
