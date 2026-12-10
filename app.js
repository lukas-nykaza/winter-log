(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};

  // Day-count categories. `goal` = the field name in the goals table.
  const CATS = [
    // pts = points per day done; pen = points lost per missed day.
    { key: 'core',    goal: 'core',     label: 'Core',           pts: 1, pen: 1 },
    { key: 'run',     goal: 'run',      label: 'Days run',       pts: 3, pen: 1 },
    { key: 'drills',  goal: 'drills',   label: 'Form drills',    pts: 1, pen: 1 },
    { key: 'strides', goal: 'strides',  label: 'Strides',        pts: 1, pen: 1 },
    { key: 'lifting', goal: 'lifting',  label: 'Lifting',        pts: 2, pen: 0 },
    { key: 'xt',      goal: 'xt',       label: 'Cross-training', pts: 3, pen: 1 },
    { key: 'workout', goal: 'workouts', label: 'Workouts',       pts: 2, pen: 1, weekly: true },
  ];
  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const ERRORS = {
    bad_pin: 'Wrong PIN.',
    locked: 'Too many wrong PINs. Try again in 10 minutes.',
    future: "You can't log future days.",
    preseason: 'Training hasn’t started yet.',
    bad_item: 'Unknown item.',
    bad_miles: 'Miles must be between 0 and 100.',
    invalid: 'PIN must be 4 digits.',
    week_over: 'That week is over, so its goals are locked.',
    too_early: 'You can only set goals for this week and next week.',
    bad_week: 'Not a valid week.',
    bad_goals: 'Goals out of range (days 0–7, miles 0–300).',
    run_xt_max: 'Days run + cross-training can’t be more than 7.',
  };

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Dates (local, 'YYYY-MM-DD') ----------
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = () => ymd(new Date());
  const mondayOf = (s) => addDays(s, -((parse(s).getDay() + 6) % 7));
  const fmt = (s, o) => parse(s).toLocaleDateString(undefined, o);
  const weekDays = (w) => Array.from({ length: 7 }, (_, i) => addDays(w, i));
  const SHORT = { month: 'short', day: 'numeric' };

  // ---------- State ----------
  const state = {
    me: loadMe(),            // { id, pin }
    view: ['#board', '#info'].includes(location.hash) ? location.hash.slice(1) : 'log',
    people: [],
    teams: [],               // [{ id, name }]
    boardTab: 'all',         // 'all' or a team id
    realNames: localStorage.getItem('wl_real') === '1', // leaderboard shows real names instead of usernames
    season: null,            // { season_start, season_end, today }
    board: null,
    boardAt: null,
    week: null,              // Monday 'YYYY-MM-DD'
    day: null,
    data: null,              // my_week() result for state.week
    pending: 0,
  };

  function loadMe() { try { return JSON.parse(localStorage.getItem('wl_me')); } catch { return null; } }
  function saveMe() {
    if (state.me) localStorage.setItem('wl_me', JSON.stringify(state.me));
    else localStorage.removeItem('wl_me');
  }
  const myName = () => state.people.find((p) => p.id === state.me?.id)?.name || '';
  // Leaderboard name: username, or real name when the toggle is on.
  const boardName = (r) => {
    const p = state.people.find((x) => x.id === r.pid);
    return (state.realNames && p?.real_name) || r.display_name;
  };

  // ---------- Supabase ----------
  const configured = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY &&
    !CFG.SUPABASE_URL.includes('YOUR-') && !CFG.SUPABASE_KEY.includes('YOUR-'));

  async function api(path, opts = {}) {
    const headers = { apikey: CFG.SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (!CFG.SUPABASE_KEY.startsWith('sb_')) headers.Authorization = 'Bearer ' + CFG.SUPABASE_KEY;
    const res = await fetch(CFG.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/' + path, { ...opts, headers });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error((data && data.message) || `Server error (${res.status})`);
    return data;
  }
  const rpc = (fn, args = {}) => api('rpc/' + fn, { method: 'POST', body: JSON.stringify(args) });
  const auth = () => ({ p_person: state.me.id, p_pin: state.me.pin });

  class AppError extends Error { constructor(code) { super(ERRORS[code] || code); this.code = code; } }
  async function call(fn, args) {
    const r = await rpc(fn, { ...auth(), ...args });
    if (r !== 'ok') throw new AppError(r);
  }

  function authFailed(code) {
    if (code !== 'bad_pin') return false;
    state.me = null; state.data = null; saveMe();
    toast('Your PIN changed. Please log in again.');
    render();
    return true;
  }

  // ---------- Loading ----------
  async function loadBoard() {
    try {
      const rows = await rpc('leaderboard');
      state.board = rows;
      state.boardAt = new Date();
      banner('');
    } catch (e) { banner("Couldn't reach the server: " + e.message); }
  }

  async function loadWeek() {
    if (!state.me || !state.week) return;
    const wk = state.week;
    try {
      const r = await rpc('my_week', { ...auth(), p_week: wk });
      if (wk !== state.week || state.pending) return; // user moved on / a save is in flight
      if (r.status !== 'ok') { if (!authFailed(r.status)) toast(ERRORS[r.status] || r.status); return; }
      r.logSet = new Set(r.logs.map((l) => l.day + '|' + l.item));
      r.milesMap = Object.fromEntries(r.miles.map((m) => [m.day, Number(m.miles)]));
      state.data = r;
      banner('');
    } catch (e) { banner("Couldn't reach the server: " + e.message); }
  }

  async function refreshAll() {
    await Promise.all([loadBoard(), loadWeek()]);
    const a = document.activeElement;
    if (a && a.tagName === 'INPUT' && a.closest('main')) return; // don't wipe a field mid-typing
    render();
  }

  // ---------- Week navigation ----------
  const minWeek = () => state.season.season_start;
  function maxWeek() {
    let m = addDays(mondayOf(today()), 7); // can plan next week
    if (state.season.season_end) { const e = mondayOf(state.season.season_end); if (e < m) m = e; }
    return m < minWeek() ? minWeek() : m;
  }
  function selectWeek(w) {
    if (w < minWeek()) w = minWeek();
    if (w > maxWeek()) w = maxWeek();
    state.week = w;
    const t = today();
    state.day = t >= w && t <= addDays(w, 6) ? t : t < w ? w : addDays(w, 6);
    state.data = null;
  }
  const weekNum = (w) => Math.round((parse(w) - parse(minWeek())) / 864e5 / 7) + 1;

  // ---------- Rendering ----------
  function render() {
    $('#view-log').hidden = state.view !== 'log';
    $('#view-board').hidden = state.view !== 'board';
    $('#view-info').hidden = state.view !== 'info';
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
    $('#userBtn').textContent = state.me ? (myName() || 'Account') : 'Log in';
    if (state.view === 'log') renderLog(); else if (state.view === 'board') renderBoard();
  }

  const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0');
  const has = (d, item) => state.data.logSet.has(d + '|' + item);
  const fmtMi = (n) => (Math.round(n * 10) / 10).toString();

  function itemRow({ key, label, sub, on, disabled, complete }) {
    return `<button class="item ${on ? 'on' : ''} ${complete ? 'complete' : ''}" data-item="${esc(key)}"
      ${disabled ? 'disabled' : ''} aria-pressed="${on}">
      <span class="txt"><span class="name">${esc(label)}</span><span class="sub">${esc(sub)}</span></span>
      <span class="check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
    </button>`;
  }

  function renderLog() {
    const el = $('#view-log');
    if (!state.me) {
      el.innerHTML = `<div class="empty">
        <div class="snow">❄</div>
        <p>Log in to set your goals and log training.</p>
        <button class="primary" id="goLogin">Log in</button>
        <p class="muted">Or check the <a href="#board" id="goBoard">leaderboard</a>.</p>
      </div>`;
      $('#goLogin').onclick = openLogin;
      $('#goBoard').onclick = (e) => { e.preventDefault(); state.view = 'board'; render(); };
      return;
    }
    if (!state.season || !state.week) { el.innerHTML = `<div class="empty"><p class="muted">Loading…</p></div>`; return; }

    const t = today(), w = state.week, days = weekDays(w), wEnd = addDays(w, 6);
    let h = `
      <div class="weeknav">
        <button class="icon" id="prevW" ${w <= minWeek() ? 'disabled' : ''} aria-label="Previous week">‹</button>
        <div class="wk"><div class="title">Week ${weekNum(w)}</div>
          <div class="sub">${fmt(w, SHORT)} – ${fmt(wEnd, SHORT)}</div></div>
        <button class="icon" id="nextW" ${w >= maxWeek() ? 'disabled' : ''} aria-label="Next week">›</button>
      </div>`;

    const d = state.data;
    if (!d) {
      el.innerHTML = h + `<div class="empty"><p class="muted">Loading…</p></div>`;
      wireNav();
      return;
    }

    h += `<div class="days">${days.map((x, i) => {
      const logged = [...d.logSet].some((k) => k.startsWith(x + '|')) || d.milesMap[x];
      return `<button class="day ${x === state.day ? 'sel' : ''} ${x === t ? 'today' : ''} ${logged ? 'dot' : ''}"
        data-day="${x}" ${x > t ? 'data-future="1"' : ''}><span>${DAY_NAMES[i]}</span><b>${parse(x).getDate()}</b></button>`;
    }).join('')}</div>`;

    h += `<div class="score">
        <div><span class="big">${signed(d.earned - d.missed)}</span><span class="lbl">pts this week</span></div>
        <div class="pm"><span class="plus">+${d.earned}</span><span class="minus">−${d.missed}</span></div>
      </div>`;

    // Goals card
    const g = d.goals;
    const editable = wEnd >= t;
    const inherited = g && d.goals_from !== w;
    if (!g) {
      h += `<div class="goals empty-goals">
          <div><b>No goals set${editable ? ' yet' : ''}</b>
          <div class="sub">${editable ? 'Copy your weekly targets from your plan. Points are scored against them.' : 'No points this week.'}</div></div>
          ${editable ? '<button class="primary" id="editGoals">Set goals</button>' : ''}
        </div>`;
    } else {
      const parts = CATS.filter((c) => g[c.goal] > 0).map((c) => `${c.label} ${g[c.goal]}`);
      if (g.mileage > 0) parts.push(`${fmtMi(g.mileage)} mi`);
      h += `<div class="goals">
          <div><b>Goals${inherited ? ' <span class="tag">from last week</span>' : ''}</b>
          <div class="sub">${parts.length ? esc(parts.join(' · ')) : 'All zero'}</div></div>
          ${editable ? '<button class="ghost small-btn" id="editGoals">Edit</button>' : '<span class="tag">locked</span>'}
        </div>`;
    }

    const future = state.day > t;
    const pre = state.day < minWeek();
    if (pre) h += `<p class="note">Training starts ${fmt(minWeek(), { weekday: 'long', month: 'short', day: 'numeric' })}.</p>`;
    else if (future) h += `<p class="note">This day hasn't happened yet.</p>`;

    if (g) {
      h += `<h3>${state.day === t ? 'Today · ' : ''}${fmt(state.day, { weekday: 'long', month: 'short', day: 'numeric' })}</h3><div class="list">`;
      let any = false;
      for (const c of CATS) {
        const n = g[c.goal] || 0;
        if (!n) continue;
        any = true;
        const cnt = days.filter((x) => has(x, c.key)).length;
        const sub = (n >= 7 && !c.weekly ? `${cnt}/7 · every day` : `${Math.min(cnt, n)}/${n} this week`) + ` · +${c.pts} each`;
        h += itemRow({ key: c.key, label: c.label, sub, on: has(state.day, c.key), disabled: future || pre, complete: cnt >= n });
      }
      // Miles
      const weekMiles = days.reduce((s, x) => s + (d.milesMap[x] || 0), 0);
      const mg = Number(g.mileage) || 0;
      const pct = mg ? Math.min(100, (weekMiles / mg) * 100) : 0;
      h += `<div class="item miles ${mg && weekMiles >= mg ? 'complete' : ''}">
          <span class="txt"><span class="name">Miles</span>
            <span class="sub">${fmtMi(weekMiles)}${mg ? ` / ${fmtMi(mg)} mi this week · +5 at goal` : ' mi this week'}</span>
            ${mg ? `<span class="bar"><i style="width:${pct}%"></i></span>` : ''}</span>
          <input id="milesIn" type="number" inputmode="decimal" min="0" max="100" step="0.1" placeholder="0"
            value="${d.milesMap[state.day] ? fmtMi(d.milesMap[state.day]) : ''}" ${future || pre ? 'disabled' : ''} aria-label="Miles today">
        </div>`;
      if (!any && !mg) h += `<p class="note">All your goals are zero. Tap Edit to add some.</p>`;
      h += `</div>`;
    }

    el.innerHTML = h;
    wireNav();
    el.querySelectorAll('.day').forEach((b) => b.onclick = () => { state.day = b.dataset.day; render(); });
    el.querySelectorAll('.item[data-item]').forEach((b) => b.onclick = () => toggle(b.dataset.item));
    const eg = $('#editGoals'); if (eg) eg.onclick = openGoals;
    const mi = $('#milesIn');
    if (mi) {
      mi.addEventListener('change', () => saveMiles(mi.value));
      mi.addEventListener('keydown', (e) => { if (e.key === 'Enter') mi.blur(); });
    }
  }

  function wireNav() {
    $('#prevW').onclick = () => { selectWeek(addDays(state.week, -7)); render(); loadWeek().then(render); };
    $('#nextW').onclick = () => { selectWeek(addDays(state.week, 7)); render(); loadWeek().then(render); };
  }

  const XC_SCORERS = 5; // places that count toward a team's score
  const TEAM_COLORS = ['#5cc8ff', '#f472b6', '#facc15', '#4ade80', '#a78bfa', '#fb923c'];
  // A team's color: its `color` column, else its name if it's a color, else one from the list.
  const NAMED_COLORS = { red: '#f87171', blue: '#5cc8ff', green: '#4ade80', yellow: '#facc15', purple: '#a78bfa', orange: '#fb923c', pink: '#f472b6' };
  const teamColor = (id) => {
    const i = state.teams.findIndex((t) => t.id === id);
    if (i < 0) return 'transparent';
    const c = state.teams[i].color;
    if (c && /^#[0-9a-f]{3,8}$/i.test(c)) return c;
    return NAMED_COLORS[(c || '').toLowerCase()] || NAMED_COLORS[state.teams[i].name.trim().toLowerCase()] || TEAM_COLORS[i % TEAM_COLORS.length];
  };

  // Sort by total (then this week, then name) and give tied totals the same rank.
  function ranked(list, name) {
    const rows = [...list].sort((a, b) => b.total - a.total || b.this_week - a.this_week || name(a).localeCompare(name(b)));
    let rank = 0, prev = null;
    rows.forEach((r, i) => { if (r.total !== prev) { rank = i + 1; prev = r.total; } r.rank = rank; });
    return rows;
  }

  const wkCell = (n) => `<span class="wk ${n > 0 ? 'plus' : n < 0 ? 'minus' : ''}">${signed(n)}</span>`;
  const medal = (r) => (r.rank <= 3 && r.total > 0 ? 'r' + r.rank : '');

  function renderBoard() {
    const el = $('#view-board');
    if (!state.board) { el.innerHTML = `<div class="empty"><p class="muted">Loading…</p></div>`; return; }

    const t = today(), s = state.season;
    const sub = s && t < s.season_start
      ? `Starts ${fmt(s.season_start, { weekday: 'short', month: 'short', day: 'numeric' })}`
      : s ? `Week ${weekNum(mondayOf(t))}` : '';
    // Only show teams that have people on them.
    const teams = state.teams.filter((tm) => state.board.some((r) => r.team_id === tm.id));
    if (state.boardTab !== 'all' && !teams.some((x) => x.id === state.boardTab)) state.boardTab = 'all';

    let h = `
      <div class="boardhead">
        <div><h2>Standings</h2><div class="sub">${esc(sub)}</div></div>
        <div class="row-btns">
          <button class="ghost small-btn ${state.realNames ? 'on' : ''}" id="realBtn" aria-pressed="${state.realNames}">Real names</button>
          <button class="icon" id="refreshBtn" aria-label="Refresh">↻</button>
        </div>
      </div>`;

    // Team vs team, scored like a cross-country meet: rank everyone on a team
    // by points (ties share a place), a team's score is the sum of its top 5
    // places, and the lowest score wins. People without a team don't take a place.
    if (teams.length) {
      const xc = (key) => {
        const runners = state.board.filter((r) => teams.some((tm) => tm.id === r.team_id))
          .sort((a, b) => b[key] - a[key]);
        const place = new Map();
        runners.forEach((r, i) => place.set(r.pid, i && r[key] === runners[i - 1][key] ? place.get(runners[i - 1].pid) : i + 1));
        const score = {};
        for (const tm of teams) {
          score[tm.id] = runners.filter((r) => r.team_id === tm.id).slice(0, XC_SCORERS)
            .reduce((a, r) => a + place.get(r.pid), 0);
        }
        return score;
      };
      const total = xc('total'), week = xc('this_week');
      const teamRows = teams.map((tm) => {
        const members = state.board.filter((r) => r.team_id === tm.id);
        return { ...tm, count: members.length, score: total[tm.id], week: week[tm.id],
                 pts: members.reduce((a, r) => a + r.total, 0) };
      }).sort((a, b) => a.score - b.score || a.week - b.week || a.name.localeCompare(b.name));
      teamRows.forEach((r, i) => { r.rank = i && r.score === teamRows[i - 1].score ? teamRows[i - 1].rank : i + 1; });
      const started = state.board.some((r) => r.total !== 0);
      const mine = state.board.find((r) => r.pid === state.me?.id)?.team_id;
      h += `<h3>Teams</h3>
        <div class="board-cols"><span>Team</span><span>Week</span><span>Score</span></div>
        <ol class="board teams">${teamRows.map((r) => `
          <li class="${r.id === mine ? 'me' : ''} ${started && r.rank <= 3 ? 'r' + r.rank : ''}" style="--team:${teamColor(r.id)}">
            <span class="rank">${r.rank}</span>
            <span class="who">${esc(r.name)}<span class="count">${r.count} ${r.count === 1 ? 'person' : 'people'} · ${signed(r.pts)} pts</span></span>
            <span class="wk">${r.week}</span>
            <span class="pts">${r.score}</span>
          </li>`).join('')}
        </ol>
        <p class="muted small center">Scored like an XC meet: add up your team's top ${XC_SCORERS} places. Lowest score wins.</p>
        <h3>Individuals</h3>
        <div class="seg" role="tablist">
          <button role="tab" data-tab="all" class="${state.boardTab === 'all' ? 'active' : ''}">Overall</button>
          ${teams.map((tm) => `<button role="tab" data-tab="${esc(tm.id)}" class="${state.boardTab === tm.id ? 'active' : ''}"
            style="--team:${teamColor(tm.id)}"><i class="tdot"></i>${esc(tm.name)}</button>`).join('')}
        </div>`;
    }

    const list = state.boardTab === 'all' ? state.board : state.board.filter((r) => r.team_id === state.boardTab);
    const rows = ranked(list, boardName);
    const showDots = teams.length && state.boardTab === 'all';
    h += `
      <div class="board-cols"><span>Name</span><span>Week</span><span>Total</span></div>
      <ol class="board">${rows.map((r) => `
        <li class="${r.pid === state.me?.id ? 'me' : ''} ${medal(r)}">
          <span class="rank">${r.rank}</span>
          <span class="who">${showDots && r.team_id ? `<i class="tdot" style="--team:${teamColor(r.team_id)}"></i>` : ''}${esc(boardName(r))}</span>
          ${wkCell(r.this_week)}
          <span class="pts">${signed(r.total)}</span>
        </li>`).join('')}
      </ol>
      ${rows.length ? '' : '<p class="muted center">No one here yet.</p>'}
      <p class="muted center small">Updated ${state.boardAt ? state.boardAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'}</p>`;

    el.innerHTML = h;
    el.querySelectorAll('.seg button').forEach((b) => b.onclick = () => { state.boardTab = b.dataset.tab; render(); });
    $('#refreshBtn').onclick = () => loadBoard().then(render);
    $('#realBtn').onclick = () => {
      state.realNames = !state.realNames;
      localStorage.setItem('wl_real', state.realNames ? '1' : '0');
      render();
    };
  }

  // ---------- Actions ----------
  async function mutate(optimistic, revert, work) {
    optimistic();
    state.pending++;
    render();
    try {
      await work();
    } catch (e) {
      revert();
      if (!authFailed(e.code)) toast("Didn't save: " + e.message);
    } finally {
      state.pending--;
      if (!state.pending) { await loadWeek(); loadBoard(); }
      render();
    }
  }

  function toggle(item) {
    const day = state.day, k = day + '|' + item, d = state.data;
    if (!d) return;
    const on = !d.logSet.has(k);
    if (on && day > today()) return;
    if (navigator.vibrate) navigator.vibrate(10);
    mutate(
      () => (on ? d.logSet.add(k) : d.logSet.delete(k)),
      () => (on ? d.logSet.delete(k) : d.logSet.add(k)),
      () => call('set_log', { p_day: day, p_item: item, p_done: on }),
    );
  }

  function saveMiles(raw) {
    const d = state.data, day = state.day;
    if (!d) return;
    const v = raw === '' ? 0 : Number(raw);
    if (!isFinite(v) || v < 0 || v > 100) { toast(ERRORS.bad_miles); render(); return; }
    const old = d.milesMap[day] || 0;
    if (v === old) return;
    // Logging miles also checks off "Run" for that day, if running is a goal.
    const markRun = v > 0 && d.goals && d.goals.run > 0 && !has(day, 'run');
    mutate(
      () => { if (v) d.milesMap[day] = v; else delete d.milesMap[day]; if (markRun) d.logSet.add(day + '|run'); },
      () => { if (old) d.milesMap[day] = old; else delete d.milesMap[day]; if (markRun) d.logSet.delete(day + '|run'); },
      async () => {
        await call('set_miles', { p_day: day, p_miles: v });
        if (markRun) await call('set_log', { p_day: day, p_item: 'run', p_done: true });
      },
    );
  }

  // ---------- Goals dialog ----------
  function openGoals() {
    const g = state.data.goals || {};
    const w = state.week;
    $('#goalsTitle').textContent = `Goals · Week ${weekNum(w)}`;
    $('#goalsSub').textContent = `${fmt(w, SHORT)} – ${fmt(addDays(w, 6), SHORT)}. Days per week. A missed day is −1 (lifting: no penalty). Mileage goal: +5, no penalty if missed.`;
    $('#goalsFields').innerHTML = CATS.map((c) => `
      <div class="stepper" data-goal="${c.goal}">
        <span>${esc(c.label)} <small class="muted">+${c.pts}</small></span>
        <button type="button" class="icon" data-d="-1" aria-label="Less">−</button>
        <output>${g[c.goal] || 0}</output>
        <button type="button" class="icon" data-d="1" aria-label="More">+</button>
      </div>`).join('') + `
      <label class="stepper mi"><span>Weekly mileage</span>
        <input id="goalMiles" type="number" inputmode="decimal" min="0" max="300" step="0.5" value="${Number(g.mileage) || 0}">
        <span class="muted">mi</span></label>`;
    $('#goalsFields').querySelectorAll('.stepper[data-goal] button').forEach((b) => b.onclick = () => {
      const o = b.parentElement.querySelector('output');
      const goal = b.parentElement.dataset.goal;
      let max = 7;
      if (goal === 'run' || goal === 'xt') {
        // Days run + cross-training together can't pass 7.
        const other = $(`#goalsFields .stepper[data-goal="${goal === 'run' ? 'xt' : 'run'}"] output`);
        max = 7 - Number(other.textContent);
      }
      o.textContent = Math.max(0, Math.min(max, Number(o.textContent) + Number(b.dataset.d)));
    });
    $('#goalsErr').textContent = '';
    $('#goalsDlg').showModal();
  }

  $('#goalsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = {};
    document.querySelectorAll('#goalsFields .stepper[data-goal]').forEach((s) => {
      v[s.dataset.goal] = Number(s.querySelector('output').textContent);
    });
    const miles = Number($('#goalMiles').value || 0);
    if (!isFinite(miles) || miles < 0 || miles > 300) { $('#goalsErr').textContent = ERRORS.bad_goals; return; }
    const btn = $('#goalsForm .primary');
    btn.disabled = true;
    try {
      await call('set_goals', {
        p_week: state.week, p_core: v.core, p_run: v.run, p_drills: v.drills, p_strides: v.strides,
        p_lifting: v.lifting, p_xt: v.xt, p_workouts: v.workouts, p_mileage: miles,
      });
      $('#goalsDlg').close();
      toast('Goals saved.');
      await loadWeek();
      loadBoard().then(render);
      render();
    } catch (err) {
      if (!authFailed(err.code)) $('#goalsErr').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Login / account ----------
  function openLogin() {
    if (!state.people.length) { toast('Still loading, try again in a second.'); return; }
    const sel = $('#loginName');
    // Sorted by real name, showing "Real name (username)" so people can find themselves.
    const label = (p) => (p.real_name && p.real_name !== p.name ? `${p.real_name} (${p.name})` : p.name);
    sel.innerHTML = [...state.people].sort((a, b) => (a.real_name || a.name).localeCompare(b.real_name || b.name))
      .map((p) => `<option value="${esc(p.id)}">${esc(label(p))}</option>`).join('');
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
    const btn = $('#loginForm .primary');
    btn.disabled = true;
    try {
      const r = await rpc('verify_pin', { p_person: id, p_pin: pin });
      if (r !== 'ok') { $('#loginErr').textContent = ERRORS[r] || r; return; }
      state.me = { id, pin };
      saveMe();
      localStorage.setItem('wl_last', id);
      $('#loginDlg').close();
      state.view = 'log';
      selectWeek(mondayOf(today()));
      render();
      await loadWeek();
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
    state.me = null; state.data = null; saveMe();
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
    history.replaceState(null, '', state.view === 'log' ? location.pathname + location.search : '#' + state.view);
    render();
    window.scrollTo(0, 0);
    if (state.view === 'board') loadBoard().then(render);
  });

  // ---------- Toast / banner ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
  }
  function banner(msg) { const b = $('#banner'); b.textContent = msg; b.hidden = !msg; }

  // ---------- Start ----------
  async function start() {
    if (!configured) { banner('Setup needed: paste your Supabase URL and key into config.js.'); return; }
    render();
    try {
      const [season, people, teams] = await Promise.all([
        rpc('season_info'),
        api('people?select=id,name,real_name&order=sort.asc,name.asc')
          .catch(() => api('people?select=id,name&order=sort.asc,name.asc')), // before v5 SQL runs
        api('teams?select=id,name,color&order=sort.asc,name.asc')
          .catch(() => api('teams?select=id,name&order=sort.asc,name.asc')) // before the color column exists
          .catch(() => []), // before v3_teams.sql: no teams
      ]);
      state.teams = teams;
      state.season = season;
      state.people = people;
      if (state.me && !people.some((p) => p.id === state.me.id)) { state.me = null; saveMe(); }
    } catch (e) {
      banner("Couldn't reach the server: " + e.message);
      return;
    }
    selectWeek(mondayOf(today()));
    render();
    await refreshAll();

    let lastDay = today();
    setInterval(() => { if (!document.hidden && !state.pending) refreshAll(); }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (today() !== lastDay) { lastDay = today(); selectWeek(mondayOf(today())); }
      refreshAll();
    });
  }
  start();
})();
