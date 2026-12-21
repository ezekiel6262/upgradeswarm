(() => {
  'use strict';
  const { createState, applyEvent, Player, parseJsonl, shortModel, fmtMs, fmtTokens } = window.USCore;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RUNS = ['koa', 'scion'];
  const SPEEDS = [1, 3, 8, 20];
  const REPO = 'https://github.com/ezekiel6262/upgradeswarm';
  const RAW = 'https://raw.githubusercontent.com/ezekiel6262/upgradeswarm/main/docs/runs/';

  const params = new URLSearchParams(location.search);
  let run = RUNS.includes(params.get('run')) ? params.get('run') : 'koa';
  let speed = SPEEDS.includes(+params.get('speed')) ? +params.get('speed') : (+params.get('speed') > 0 ? +params.get('speed') : 8);
  const embed = params.get('embed') === '1';
  const loop = params.get('loop') === '1';
  const live = params.get('events'); // e.g. ?events=/events for the CLI's SSE stream
  if (embed) document.body.classList.add('embed');

  let state, player, events, loopTimer, source;
  const cards = new Map();

  // ---------- controls ----------
  function syncControls() {
    document.querySelectorAll('[data-run]').forEach(b => b.setAttribute('aria-pressed', b.dataset.run === run));
    document.querySelectorAll('[data-speed]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === speed));
    $('#reportLink').href = `${REPO}/blob/main/docs/runs/${run}.REPORT.md`;
    const playing = player && player.playing;
    $('#playBtn').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    $('#playBtn').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }
  function setParam(k, v) {
    if (embed) return;
    const p = new URLSearchParams(location.search); p.set(k, v);
    history.replaceState(null, '', `${location.pathname}?${p}`);
  }
  document.querySelectorAll('[data-run]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.run === run) return;
    run = b.dataset.run; setParam('run', run); load();
  }));
  document.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
    speed = +b.dataset.speed; setParam('speed', speed); if (player) player.setSpeed(speed); syncControls();
  }));
  $('#playBtn').addEventListener('click', () => {
    if (!player) return;
    if (player.playing) player.pause();
    else if (player.i >= events.length) start(); else player.play();
    syncControls();
  });
  $('#restartBtn').addEventListener('click', () => start());

  // ---------- data ----------
  async function fetchRun(name) {
    for (const url of [`data/${name}.events.jsonl`, `${RAW}${name}.events.jsonl`]) {
      try { const r = await fetch(url); if (r.ok) return parseJsonl(await r.text()); } catch {}
    }
    throw new Error('Could not load recorded run');
  }
  async function load() {
    stopAll();
    reset();
    $('#grid').innerHTML = '<div class="loading">loading recorded run…</div>';
    syncControls();
    try { events = await fetchRun(run); }
    catch (e) { $('#grid').innerHTML = `<div class="loading r">${esc(e.message)}</div>`; return; }
    start();
  }
  function stopAll() { if (player) player.stop(); clearTimeout(loopTimer); if (source) source.close(); }
  function reset() {
    state = createState(); cards.clear();
    $('#grid').innerHTML = ''; $('#feed').innerHTML = ''; $('#models').innerHTML = '<p class="muted small">No model calls yet. Upgrades that pass cost nothing.</p>';
    $('#result').hidden = true; $('#routeTotal').textContent = '';
    state.flags.add('header'); state.flags.add('stats');
    renderAll();
  }
  function start() {
    stopAll(); reset();
    player = new Player(events, onEvents, { speed, onEnd: () => { syncControls(); if (loop) loopTimer = setTimeout(start, 7000); } });
    player.play(); syncControls();
    if (embed) parent.postMessage('us:ready', '*');
  }
  function onEvents(batch) {
    for (const ev of batch) applyEvent(state, ev);
    renderAll();
  }

  // ---------- render ----------
  const STATUS = {
    queued: ['○', 'queued'], installing: ['↓', 'installing'], checking: ['◐', 'checking'],
    fixing: ['✎', 'agent fixing'], green: ['✓', 'green'], failed: ['!', 'needs a human'],
  };
  const PH = ['baseline', 'scan', 'swarm', 'merge', 'done'];

  function renderAll() {
    if (state.flags.has('header')) renderHeader();
    if (state.flags.has('stats')) renderStats();
    if (state.flags.has('models')) renderModels();
    if (state.flags.has('feed')) renderFeed();
    if (state.flags.has('result')) renderResult();
    for (const id of state.dirty) renderTask(id);
    state.dirty.clear(); state.flags.clear();
    if (openId) renderDrawer(openId);
  }

  function renderHeader() {
    const r = state.run;
    $('#repoName').textContent = r ? r.repo : 'loading…';
    $('#ladder').textContent = r ? (r.models || []).map(shortModel).join(' → ') : '…';
    $('#phaseDetail').textContent = state.phase === 'done' ? 'run complete' : state.phaseDetail;
    const idx = PH.indexOf(state.phase);
    document.querySelectorAll('.phases li').forEach((li, i) => { li.classList.toggle('on', i === idx); li.classList.toggle('past', i < idx); });
  }

  const prev = {};
  function setNum(id, v) {
    const el = document.getElementById(id);
    if (prev[id] !== v) { el.textContent = v; if (prev[id] !== undefined) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); } prev[id] = v; }
  }
  function renderStats() {
    const ts = [...state.tasks.values()];
    const major = ts.filter(t => t.bump === 'major').length;
    const adv = ts.reduce((n, t) => n + t.advisories.length, 0);
    const fixing = ts.filter(t => t.status === 'fixing').length;
    setNum('sUp', ts.length);
    $('#sUpSub').textContent = ts.length ? `${major} major` : '';
    setNum('sClean', ts.filter(t => t.kind === 'clean').length);
    setNum('sFixed', ts.filter(t => t.kind === 'fixed').length);
    $('#sFixedSub').textContent = fixing ? `${fixing} agent${fixing > 1 ? 's' : ''} working` : '\u00a0';
    setNum('sAdv', adv);
    if (state.done) {
      const res = ts.filter(t => t.merge && t.merge !== 'dropped').reduce((n, t) => n + t.advisories.length, 0);
      $('#sAdvSub').textContent = `${res} resolved`;
    } else $('#sAdvSub').textContent = adv ? 'security fixes go first' : '\u00a0';
    setNum('sCalls', state.calls);
    $('#sTok').textContent = `${fmtTokens(state.tokens)} tokens`;
    $('#sTime').textContent = fmtMs(state.done ? state.done.ms : (state.lastT - state.startT) || 0);
  }

  function renderModels() {
    const ms = [...state.models.values()];
    if (!ms.length) return;
    const max = Math.max(...ms.map(m => m.calls));
    const ladder = (state.run?.models || []).map(shortModel);
    $('#models').innerHTML = ms.map(m => {
      const tier = ladder.indexOf(m.name);
      return `<div class="mrow ${tier > 0 ? 'tier2' : ''}" title="${esc(m.full)}">
        <div class="mrow-h"><span class="nm">${esc(m.name)}${tier > 0 ? ' <span class="a">· escalation</span>' : ''}</span><span class="ct">${m.calls} calls · ${fmtTokens(m.tokens)} tok</span></div>
        <div class="bar"><i style="width:${(m.calls / max * 100).toFixed(1)}%"></i></div></div>`;
    }).join('');
    $('#routeTotal').textContent = `${state.calls} calls`;
  }

  let feedN = 0;
  function renderFeed() {
    const el = $('#feed');
    // the state keeps the last 500 entries; keep the DOM to the last ~200
    if (feedN > state.feed.length || el.children.length > 300) { el.innerHTML = ''; feedN = Math.max(0, state.feed.length - 200); }
    const frag = document.createDocumentFragment();
    for (const f of state.feed.slice(feedN)) {
      const li = document.createElement('li');
      li.innerHTML = `<time>${clock(f.t)}</time><span class="${f.cls}">${esc(f.text)}</span>`;
      frag.appendChild(li);
    }
    feedN = state.feed.length;
    el.appendChild(frag);
    $('#feedCount').textContent = `${feedN} events`;
    el.scrollTop = el.scrollHeight;
  }
  const clock = (t) => { const s = Math.max(0, Math.round((t - state.startT) / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  function renderResult() {
    const el = $('#result');
    if (state.error) { el.hidden = false; el.style.borderColor = 'var(--red)'; el.innerHTML = `<div class="big r">Run failed</div><p>${esc(state.error)}</p>`; return; }
    if (!state.done) return;
    const ts = [...state.tasks.values()];
    const merged = (state.done.merged || []).length, total = ts.length;
    const res = ts.filter(t => t.merge && t.merge !== 'dropped').reduce((n, t) => n + t.advisories.length, 0);
    const human = ts.filter(t => t.status === 'failed').length;
    el.hidden = false;
    el.innerHTML = `<div class="card-h"><h2>Result</h2><span class="replay-tag">${live ? 'live' : 'recorded'}</span></div>
      <div class="big"><em>${merged} of ${total}</em> upgrades landed</div>
      <ul>
        <li><b>${res}</b> security advisories resolved</li>
        <li><b>${state.calls}</b> model calls · ${fmtTokens(state.tokens)} tokens</li>
        <li><b>${fmtMs(state.done.ms)}</b> wall time</li>
        ${human ? `<li><b class="r">${human}</b> handed to a human, each with a note</li>` : ''}
      </ul>
      <div class="ver">✓ all verified together by your own checks</div>
      ${/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(state.prUrl || '') ? `<a class="prlink" href="${esc(state.prUrl)}" target="_blank" rel="noopener">Open the pull request ↗</a>` : ''}`;
  }

  function cardFooter(t) {
    const m = t.merge === 'merged' ? ' · merged' : t.merge === 'resolved' ? ' · merged (reconciled)' : t.merge === 'resolving' ? ' · reconciling at merge' : t.merge === 'dropped' ? ' · dropped at merge' : '';
    if (t.status === 'green' && t.kind === 'clean') return `<span class="g">green, no code changes</span>${m}`;
    if (t.status === 'green' && !t.files.length) return `<span class="g">fixed, no source changes</span>${m} · ${fmtMs(t.ms)}`;
    if (t.status === 'green') return `<span class="g">fixed in ${t.files.length} file${t.files.length === 1 ? '' : 's'} +${t.added}/-${t.removed}</span>${m} · ${fmtMs(t.ms)}`;
    if (t.status === 'failed') return `<span class="r">not landed</span> · ${t.attempts || 0} attempt${t.attempts === 1 ? '' : 's'} · ${fmtMs(t.ms)}`;
    return '';
  }
  function actionLine(t) {
    if (t.status === 'fixing') return `fix agent · attempt ${t.attempt || 1}${t.model ? ' · ' + shortModel(t.model) : ''}${t.action ? ' · ' + t.action : ''}`;
    if (t.status === 'installing') return `installing ${t.packages.map(p => p.name + '@' + p.to).join(' ')}`;
    if (t.status === 'checking') return 'running checks';
    if (t.status === 'queued') return 'waiting for a worker';
    return '';
  }

  function renderTask(id) {
    const t = state.tasks.get(id);
    let el = cards.get(id);
    if (!el) {
      el = document.createElement('button');
      el.type = 'button'; el.className = 'task';
      el.addEventListener('click', () => openDrawer(id));
      $('#grid').appendChild(el); cards.set(id, el);
    }
    const wasGreen = el.classList.contains('s-green');
    el.className = `task s-${t.status}`;
    if (!wasGreen && t.status === 'green') { el.classList.add('flash'); }
    const [ico, label] = STATUS[t.status] || STATUS.queued;
    const p = t.packages[0] || {};
    const extra = t.packages.length > 1 ? ` <span class="muted">+${t.packages.length - 1}</span>` : '';
    const models = [...t.models].map(shortModel);
    const act = actionLine(t);
    el.setAttribute('aria-label', `${t.title}: ${label}. Open details`);
    el.innerHTML = `
      <div class="t-top"><span class="t-name">${esc(t.title)}</span><span class="chip"><span class="pd"></span><span aria-hidden="true">${ico}</span> ${label}</span></div>
      <div class="t-ver">${esc(p.from || '')} → <b>${esc(p.to || '')}</b>${extra}</div>
      <div class="badges">
        ${t.bump ? `<span class="bd ${t.bump}">${t.bump}</span>` : ''}
        ${t.advisories.length ? `<span class="bd adv">${t.advisories.length} advisor${t.advisories.length === 1 ? 'y' : 'ies'}</span>` : ''}
        ${models.map((m, i) => `<span class="bd model" title="${esc([...t.models][i])}">${esc(m)}</span>`).join('')}
        ${t.assertionChanges.length ? '<span class="bd warn">⚠ test expectation changed</span>' : ''}
      </div>
      ${act ? `<div class="t-action ${t.status === 'fixing' ? '' : 'idle'}">${esc(act)}</div>` : ''}
      ${cardFooter(t) ? `<div class="t-foot">${cardFooter(t)}</div>` : ''}
      ${t.summary ? `<p class="t-sum">${esc(t.summary)}</p>` : ''}`;
  }

  // ---------- drawer ----------
  let openId = null, lastFocus = null;
  function openDrawer(id) {
    openId = id; lastFocus = document.activeElement;
    $('#drawer').hidden = false; $('#drawerBack').hidden = false;
    renderDrawer(id);
    $('#drawerClose').focus();
  }
  function closeDrawer() {
    openId = null; $('#drawer').hidden = true; $('#drawerBack').hidden = true;
    lastFocus && lastFocus.focus();
  }
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#drawerBack').addEventListener('click', closeDrawer);
  addEventListener('keydown', e => { if (e.key === 'Escape' && openId) closeDrawer(); });

  function renderDrawer(id) {
    const t = state.tasks.get(id); if (!t) return;
    const p = t.packages[0] || {};
    $('#drawerTitle').textContent = t.title;
    $('#drawerSub').textContent = `${p.from || ''} → ${p.to || ''} · ${t.bump} · ${(STATUS[t.status] || STATUS.queued)[1]}`;
    const rows = t.timeline.map(ev => {
      const tm = `<time>${clock(ev.t)}</time>`;
      switch (ev.type) {
        case 'task:update': return `<li class="${ev.status === 'green' ? 'g' : ev.status === 'fixing' ? 'a' : ''}">${tm}<span>status → ${esc(ev.status)}${ev.attempt ? ' · attempt ' + ev.attempt : ''}</span></li>`;
        case 'llm:call': return `<li class="v">${tm}<span>step ${ev.step} · <span class="m">${esc(shortModel(ev.model))}</span>${ev.requested && shortModel(ev.requested) !== shortModel(ev.model) ? ' (asked ' + esc(shortModel(ev.requested)) + ')' : ''} · ${ev.promptTokens}+${ev.completionTokens} tok · ${fmtMs(ev.ms)}</span></li>`;
        case 'agent:tool': return `<li class="${ev.ok === false ? 'r' : ''}">${tm}<span>${esc(ev.tool)} ${ev.tool === 'finish' ? '' : esc(ev.detail || '')}</span></li>`;
        case 'agent:checks': return `<li class="${ev.pass ? 'g' : 'r'}">${tm}<span>checks ${ev.pass ? '✓' : '✗'} ${esc((ev.results || []).map(r => r.name + (r.pass ? ' ✓' : ' ✗')).join(', '))}</span></li>`;
        case 'agent:attempt-failed': return `<li class="a">${tm}<span>attempt ${ev.attempt} failed → escalating</span></li>`;
        case 'task:done': return `<li class="${ev.status === 'green' ? 'g' : 'r'}">${tm}<span>done · ${esc(ev.kind)} · ${fmtMs(ev.ms)}</span></li>`;
        case 'merge:resolve': return `<li class="a">${tm}<span>merge collision · agent reconciling</span></li>`;
        case 'merge:task': return `<li class="${ev.ok ? 'g' : 'r'}">${tm}<span>${ev.ok ? 'merged' : 'dropped at merge'}</span></li>`;
        default: return '';
      }
    }).join('');
    $('#drawerBody').innerHTML = `
      ${t.summary ? `<section><h3>${t.status === 'failed' ? 'Handoff note' : 'Agent summary'}</h3><p>${esc(t.summary)}</p></section>` : ''}
      ${t.files.length ? `<section><h3>Changed files</h3><p class="mono small">${t.files.map(esc).join('<br>')} <span class="g">+${t.added}</span> <span class="r">-${t.removed}</span></p></section>` : ''}
      ${t.assertionChanges.length ? `<section><h3>⚠ Test expectations changed</h3>${t.assertionChanges.map(a => `<div class="assert">${esc(typeof a === 'string' ? a : JSON.stringify(a))}</div>`).join('')}</section>` : ''}
      ${t.advisories.length ? `<section><h3>Security advisories (${t.advisories.length})</h3><ul class="adv-list">${t.advisories.map(a => `<li><span class="sev ${esc(a.severity)}">${esc(a.severity)}</span><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a></li>`).join('')}</ul></section>` : ''}
      <section><h3>Agent timeline</h3>${rows ? `<ol class="tl-list">${rows}</ol>` : '<p class="muted small">Waiting for a worker.</p>'}</section>
      ${t.calls ? `<section><h3>Cost</h3><p class="mono small">${t.calls} model calls · ${fmtTokens(t.tokens)} tokens</p></section>` : ''}`;
  }

  // ---------- live mode (CLI SSE) ----------
  if (live) {
    document.title = 'UpgradeSwarm: live run';
    reset(); $('#replayTag').textContent = 'Live'; $('#replayTag').style.color = 'var(--green)';
    document.querySelectorAll('.seg, #playBtn, #restartBtn, #reportLink, .dfoot').forEach(n => n.style.display = 'none');
    const ts = document.querySelector('#sTime + .ts'); if (ts) ts.textContent = 'this run';
    source = new EventSource(live);
    source.onmessage = (m) => { try { onEvents([JSON.parse(m.data)]); } catch {} };
  } else {
    load();
  }
})();
