/* UpgradeSwarm replay core - framework-free, no dependencies.
 * Shared event contract for recorded runs (JSONL) and the live CLI (SSE /events).
 * Exposes window.USCore = { createState, applyEvent, Player, parseJsonl, shortModel, fmtMs, fmtTokens }.
 */
(function (g) {
  'use strict';

  const shortModel = (m) => {
    if (!m) return '';
    const last = String(m).split('/').pop();
    return last.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  };
  const fmtMs = (ms) => {
    if (ms == null || isNaN(ms)) return '0s';
    if (ms < 1000) return ms + 'ms';
    const s = ms / 1000;
    if (s < 60) return s.toFixed(1).replace(/\.0$/, '') + 's';
    const m = Math.floor(s / 60), r = Math.floor(s % 60);
    return `${m}m ${r}s`;
  };
  const fmtTokens = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
  const parseJsonl = (text) => text.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));

  function createState() {
    return {
      run: null, phase: 'idle', phaseDetail: '', baseline: null,
      tasks: new Map(), order: [],
      models: new Map(), calls: 0, tokens: 0,
      startT: null, lastT: null, done: null, error: null,
      merge: null, feed: [], landed: null, prUrl: null,
      dirty: new Set(), // task ids changed since last render
      flags: new Set(), // global parts changed: 'header','stats','models','feed','result'
    };
  }

  function task(state, id) {
    let t = state.tasks.get(id);
    if (!t) {
      t = { id, title: id, bump: '', packages: [], advisories: [], status: 'queued', attempt: 0, model: '', action: '',
        models: new Set(), kind: null, summary: '', files: [], added: 0, removed: 0, ms: 0, assertionChanges: [],
        merge: null, timeline: [], calls: 0, tokens: 0 };
      state.tasks.set(id, t); state.order.push(id);
    }
    return t;
  }

  function feed(state, ev, cls, text) {
    state.feed.push({ t: ev.t, cls, text });
    if (state.feed.length > 5000) state.feed.splice(0, state.feed.length - 5000);
    state.flags.add('feed');
  }

  function applyEvent(state, ev) {
    if (state.startT == null) state.startT = ev.t;
    state.lastT = ev.t;
    state.flags.add('stats');
    const id = ev.taskId;
    const T = id != null ? task(state, id) : null;
    if (T) { T.timeline.push(ev); state.dirty.add(id); }

    switch (ev.type) {
      case 'run:start':
        state.run = ev; state.startT = ev.t; state.flags.add('header');
        feed(state, ev, 'v', `run ${ev.runId} · ${ev.repo} · ${ev.concurrency} workers · ladder ${(ev.models || []).map(shortModel).join(' → ')}`);
        break;
      case 'phase':
        state.phase = ev.phase; state.phaseDetail = ev.detail || ''; state.flags.add('header');
        feed(state, ev, 'v', `${String(ev.phase).toUpperCase()} · ${ev.detail || ''}`);
        break;
      case 'baseline':
        state.baseline = ev.checks;
        for (const c of ev.checks || []) feed(state, ev, c.pass ? 'g' : 'r', `baseline ${c.name} (${c.cmd}) ${c.pass ? '✓' : '✗'} ${fmtMs(c.ms)}`);
        break;
      case 'scan': {
        let adv = 0;
        for (const s of ev.tasks || []) {
          const t = task(state, s.id);
          Object.assign(t, { title: s.title || s.id, bump: s.bump || '', packages: s.packages || [], advisories: s.advisories || [] });
          adv += t.advisories.length; state.dirty.add(s.id);
        }
        feed(state, ev, 'v', `found ${(ev.tasks || []).length} upgrades · ${adv} security advisories`);
        break;
      }
      case 'task:update':
        T.status = ev.status;
        if (ev.attempt != null) T.attempt = ev.attempt;
        if (ev.model) { T.model = ev.model; }
        if (ev.status !== 'fixing') T.action = '';
        feed(state, ev, ev.status === 'fixing' ? 'a' : ev.status === 'green' ? 'g' : 'b',
          `${id} → ${ev.status}${ev.attempt ? ' · attempt ' + ev.attempt : ''}${ev.model ? ' · ' + shortModel(ev.model) : ''}`);
        break;
      case 'llm:call': {
        const tok = (ev.promptTokens || 0) + (ev.completionTokens || 0);
        const name = shortModel(ev.model || ev.requested);
        const m = state.models.get(name) || { name, full: ev.model, calls: 0, tokens: 0 };
        m.calls++; m.tokens += tok; state.models.set(name, m);
        state.calls++; state.tokens += tok;
        T.calls++; T.tokens += tok; T.models.add(ev.model); T.model = ev.model;
        if (ev.attempt) T.attempt = ev.attempt;
        state.flags.add('models');
        break;
      }
      case 'agent:tool':
        T.action = `${ev.tool}${ev.detail && ev.tool !== 'finish' ? ' ' + ev.detail : ''}`;
        if (ev.tool !== 'read_file' && ev.tool !== 'list_files')
          feed(state, ev, 'd', `${id} · ${ev.tool}${ev.detail && ev.tool !== 'finish' ? ' ' + ev.detail : ''}${ev.ok === false ? ' ✗' : ''}`);
        break;
      case 'agent:checks':
        T.action = `run_checks ${ev.pass ? '✓' : '✗'}`;
        feed(state, ev, ev.pass ? 'g' : 'r', `${id} · checks ${ev.pass ? 'passed' : 'failed'} ${ev.attempt ? `(attempt ${ev.attempt})` : `(merge)`}`);
        break;
      case 'agent:attempt-failed':
        feed(state, ev, 'a', `${id} · attempt ${ev.attempt} failed → escalating to a stronger model`);
        break;
      case 'task:done':
        Object.assign(T, { status: ev.status === 'green' ? 'green' : 'failed', kind: ev.kind, attempts: ev.attempts, summary: ev.summary || '',
          files: ev.files || [], added: ev.added || 0, removed: ev.removed || 0, ms: ev.ms || 0, assertionChanges: ev.assertionChanges || [], action: '' });
        (ev.models || []).forEach(m => T.models.add(m));
        feed(state, ev, ev.status === 'green' ? 'g' : 'r', ev.status === 'green'
          ? `${id} ✓ ${ev.kind === 'clean' ? 'green, no code changes' : `fixed in ${(ev.files || []).length} file${(ev.files || []).length === 1 ? '' : 's'} +${ev.added}/-${ev.removed}`} · ${fmtMs(ev.ms)}`
          : `${id} ✗ needs a human · ${fmtMs(ev.ms)}`);
        break;
      case 'merge:step':
        state.merge = { mode: ev.mode, count: ev.count };
        feed(state, ev, 'v', `merge ${ev.count} upgrades (${ev.mode})`);
        break;
      case 'merge:resolve':
        T.merge = 'resolving';
        feed(state, ev, 'a', `${id} · collision detected, merge agent reconciling`);
        break;
      case 'merge:task':
        T.merge = ev.ok ? (ev.resolved ? 'resolved' : 'merged') : 'dropped';
        if (!ev.ok) T.mergeReason = ev.reason || '';
        // a fix redone at merge replaces what the standalone fix said and changed
        if (ev.resolved && ev.summary) T.summary = ev.summary;
        if (ev.resolved && ev.diff) Object.assign(T, { files: ev.diff.files || [], added: ev.diff.added || 0, removed: ev.diff.removed || 0 });
        feed(state, ev, ev.ok ? 'g' : 'r', `${id} ${ev.ok ? 'merged' + (ev.resolved ? ' (reconciled)' : '') : 'dropped at merge' + (ev.reason ? ': ' + ev.reason : '')}`);
        break;
      case 'warn': feed(state, ev, 'a', `warning · ${ev.message}`); break;
      case 'run:error': state.error = ev.message; feed(state, ev, 'r', `run failed · ${ev.message}`); state.flags.add('result'); break;
      case 'landed': state.landed = ev.branch; feed(state, ev, 'g', `branch ${ev.branch}`); break;
      case 'pr': state.prUrl = ev.url; feed(state, ev, 'g', `pull request opened ${ev.url}`); break;
      case 'run:done':
        state.done = ev; state.phase = 'done';
        // tasks merged per the final result (covers runs without merge:task events)
        for (const mid of ev.merged || []) { const t = state.tasks.get(mid); if (t && !t.merge) { t.merge = 'merged'; state.dirty.add(mid); } }
        for (const did of ev.dropped || []) { const t = state.tasks.get(did); if (t) { t.merge = 'dropped'; state.dirty.add(did); } }
        state.flags.add('header'); state.flags.add('result');
        feed(state, ev, 'g', `done · ${(ev.merged || []).length} of ${state.order.length} landed · ${fmtMs(ev.ms)}`);
        break;
    }
    return state;
  }

  /* Replay rule: dispatch in order, sleeping (t[i] - t[i-1]) / speed, each gap capped at 2.5 s. */
  class Player {
    constructor(events, onEvents, opts = {}) {
      this.events = events; this.onEvents = onEvents;
      this.speed = opts.speed || 8; this.cap = opts.cap ?? 2500;
      this.i = 0; this.timer = null; this.playing = false; this.onEnd = opts.onEnd || null;
    }
    play() { if (this.playing || this.i >= this.events.length) return; this.playing = true; this._tick(); }
    pause() { this.playing = false; clearTimeout(this.timer); }
    setSpeed(s) { this.speed = s; }
    stop() { this.pause(); this.i = this.events.length; }
    _tick() {
      if (!this.playing) return;
      const ev = this.events, batch = [];
      // dispatch everything due "now" (gap < 4ms after scaling) in one batch
      do { batch.push(ev[this.i++]); }
      while (this.i < ev.length && (ev[this.i].t - ev[this.i - 1].t) / this.speed < 4);
      this.onEvents(batch);
      if (this.i >= ev.length) { this.playing = false; this.onEnd && this.onEnd(); return; }
      const gap = Math.min((ev[this.i].t - ev[this.i - 1].t) / this.speed, this.cap);
      this.timer = setTimeout(() => this._tick(), gap);
    }
  }

  g.USCore = { createState, applyEvent, Player, parseJsonl, shortModel, fmtMs, fmtTokens };
})(typeof window !== 'undefined' ? window : globalThis);
