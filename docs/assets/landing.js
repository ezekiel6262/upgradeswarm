(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = matchMedia('(max-width: 980px)');
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const root = document.documentElement;

  const nav = $('.nav');
  const stages = $$('.section .stage');
  const deviceWrap = $('#device');
  const how = $('#how');
  const stack = $('#stack');
  const plates = $$('.plate', stack);
  const items = $$('.stage-list li');

  // swarm plate tiles: 10 upgrades, 5 fixed by agents (one escalated), 5 clean
  const tilesG = $('#tiles');
  const TILE_PLAN = [0, 1, 0, 2, 0, 1, 0, 1, 1, 3]; // 0 clean, 1 fixed, 2 fixed late, 3 escalated
  const tiles = TILE_PLAN.map((kind, k) => {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const col = k % 5, row = (k / 5) | 0;
    r.setAttribute('x', 38 + col * 46); r.setAttribute('y', 52 + row * 56);
    r.setAttribute('width', 38); r.setAttribute('height', 44); r.setAttribute('rx', 7);
    r.setAttribute('fill', '#232836');
    tilesG.appendChild(r);
    return { r, kind };
  });
  const tileColor = (kind, t) => {
    if (t < 0.12) return '#232836';
    if (t < 0.3) return '#5b8cff';
    if (kind === 0) return '#3ecf8e';
    const greenAt = [0, 0.55, 0.72, 0.92][kind];
    return t < greenAt ? '#f5a524' : '#3ecf8e';
  };

  let active = -1;
  function setStage(i, local) {
    if (i !== active) {
      active = i;
      items.forEach((li, k) => { li.classList.toggle('on', k === i); li.classList.toggle('done', k < i); });
      plates.forEach(p => { const k = +p.dataset.i; p.classList.toggle('on', k === i); p.classList.toggle('past', k < i); p.classList.toggle('ahead', k > i); });
    }
    tiles.forEach(({ r, kind }) => {
      const t = i < 2 ? 0 : i > 2 ? 1 : local;
      r.setAttribute('fill', tileColor(kind, t));
    });
  }

  // iframe: scale a desktop-sized dashboard into the device frame
  const iframe = $('#heroReplay');
  const screen = iframe && iframe.parentElement;
  function fitIframe() {
    if (!screen) return;
    const w = screen.clientWidth, s = w / 1440;
    Object.assign(iframe.style, { width: '1440px', height: '900px', transform: `scale(${s})`, transformOrigin: '0 0' });
  }
  addEventListener('message', e => { if (e.data === 'us:ready') iframe.classList.add('ready'); });
  addEventListener('load', () => {
    const go = () => { iframe.src = iframe.dataset.src; fitIframe(); };
    'requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 1500 }) : setTimeout(go, 600);
  });
  addEventListener('resize', fitIframe);

  // scroll driver
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight, y = scrollY;
    nav.classList.toggle('scrolled', y > 20);
    root.style.setProperty('--sp', clamp(y / (document.body.scrollHeight - vh)).toFixed(4));
    if (reduce) return;

    for (const s of stages) {
      const top = s.getBoundingClientRect().top;
      s.style.setProperty('--p', clamp((vh - top) / (vh * 0.55)).toFixed(3));
    }
    if (deviceWrap) {
      const top = deviceWrap.getBoundingClientRect().top;
      deviceWrap.style.setProperty('--dp', clamp((vh * 0.78 - top) / (vh * 0.55)).toFixed(3));
    }
    if (how && !narrow.matches) {
      const r = how.getBoundingClientRect();
      const hp = clamp(-r.top / (r.height - vh));
      stack.style.setProperty('--hp', hp.toFixed(3));
      const f = hp * 5, i = Math.min(4, Math.floor(f));
      setStage(i, clamp(f - i));
    }
  }
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  frame();

  // narrow screens or reduced motion: cycle the stack on a timer instead of scroll
  let cyc = 0, cycT = 0;
  function cycle() {
    if (narrow.matches || reduce) {
      cycT += 0.25; if (cycT >= 1) { cycT = 0; cyc = (cyc + 1) % 5; }
      stack.style.setProperty('--hp', '.55');
      setStage(cyc, cycT);
      items.forEach(li => li.classList.add('on'));
    }
  }
  setInterval(cycle, reduce ? 2400 : 600);
  if (narrow.matches || reduce) cycle(); else setStage(0, 0);

  // reveal tool steps
  $$('.tool-steps li').forEach((li, n) => li.style.setProperty('--n', n));
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('seen'); io.unobserve(e.target); } }), { threshold: 0.35 });
  $$('.fix').forEach(el => io.observe(el));

  // 3D tilt on hover (fine pointers only)
  if (!reduce && matchMedia('(pointer: fine)').matches) {
    $$('.tilt').forEach(el => {
      el.addEventListener('pointermove', e => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `perspective(900px) rotateY(${x * 10}deg) rotateX(${-y * 10}deg) translateZ(6px)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });
  }

  // tabs
  const tabs = $$('.tabs [role=tab]');
  function selectTab(t) {
    tabs.forEach(b => {
      const on = b === t;
      b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
      document.getElementById(b.getAttribute('aria-controls')).hidden = !on;
    });
    t.focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') selectTab(tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]);
    });
  });

  // copy buttons
  $$('.copy').forEach(b => b.addEventListener('click', async () => {
    const text = document.getElementById(b.dataset.copy).innerText;
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    b.textContent = 'Copied'; b.classList.add('done');
    setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('done'); }, 1600);
  }));
})();
