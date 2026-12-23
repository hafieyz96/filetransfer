// Kamera kecil pembantu (dua mata lensa): berjalan di bawah, mengintai dari tepi atau atas skrin, menyorok di belakang butang,
// dan buat aksi bila ditekan. Ia tak pernah menerima tekanan sendiri (pointer-events: none), jadi butang
// di bawahnya tetap berfungsi; tekanan hanya dikira bila tiada apa-apa yang boleh ditekan di situ.
// Ia juga boleh diheret dan dicampak (gerakkan jari di atasnya; tekan sahaja masih sampai ke butang).
// Page panggil window.mascot?.say(mood, ayat, ms); mood: idle, busy, happy, sad, confused.
// Boleh dimatikan dalam Settings (localStorage ft_mascot = 'off').
(() => {
  const off = () => { try { return localStorage.getItem('ft_mascot') === 'off'; } catch { return false; } };
  // duduk tetap di page utama dan page session; di page lain muncul bila ada benda nak cakap
  const stays = () => /^\/filetransfer(\/|\/s\/[^/]+)?$/.test(location.pathname);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const SIZE = 52, GAP = 6, SPEED = 45; // px, px, px sesaat
  const TAPPABLE = 'button, a, input, select, textarea, summary, label, canvas, video, .tile, dialog, .lb';

  const style = document.createElement('style');
  style.textContent = `
    #buddy { position: fixed; left: 0; z-index: 6; width: ${SIZE}px; height: ${SIZE}px; pointer-events: none; }
    #buddy[popover] { position: fixed; inset: auto; margin: 0; border: 0; padding: 0; background: none; overflow: visible; color: inherit; }
    #buddy[data-spot=floor] { bottom: calc(10px + env(safe-area-inset-bottom)); }
    body:has(.savebar) #buddy[data-spot=floor], body:has(#session:not(.hidden)):not(.camopen) #buddy[data-spot=floor] { bottom: calc(84px + env(safe-area-inset-bottom)); }
    body.selecting #buddy, #buddy[hidden] { display: none; }
    #buddy .clip, #buddy .pose { width: 100%; height: 100%; }
    #buddy .pose { transition: transform .35s ease; }
    #buddy svg { display: block; width: 100%; height: 100%; overflow: visible; }
    #buddy svg * { transform-box: fill-box; }
    /* mengintai: dipotong di tepi kotak, jadi nampak macam keluar dari belakang */
    #buddy:not([data-spot=floor]) .clip { overflow: hidden; }
    #buddy[data-spot=left] .pose { transform: translateX(-105%) rotate(90deg); }
    #buddy[data-spot=left][data-peek=in] .pose { transform: translateX(-24%) rotate(90deg); }
    #buddy[data-spot=right] .pose { transform: translateX(105%) rotate(-90deg); }
    #buddy[data-spot=right][data-peek=in] .pose { transform: translateX(24%) rotate(-90deg); }
    #buddy[data-spot=top] .pose { transform: translateY(-105%) rotate(180deg); }
    #buddy[data-spot=top][data-peek=in] .pose { transform: translateY(-20%) rotate(180deg); }
    #buddy[data-spot=behind] .pose { transform: translateY(105%); }
    #buddy[data-spot=behind][data-peek=in] .pose { transform: translateY(24%); }
    #buddy:not([data-spot=floor]) .foot, #buddy:not([data-spot=floor]) .spark, #buddy:not([data-spot=floor]) .zzz { display: none; }

    #buddy .say { position: absolute; right: 0; bottom: ${SIZE + 3}px; width: max-content; max-width: 190px; padding: 6px 11px; border-radius: 13px 13px 3px 13px; background: #fff; color: #0B1220; font: 600 13px/1.35 system-ui, sans-serif; box-shadow: 0 4px 14px rgba(20,40,70,.22); animation: bud-pop .25s ease-out; }
    #buddy[data-side=left] .say { left: 0; right: auto; border-radius: 13px 13px 13px 3px; }
    #buddy .say:empty { display: none; }
    html.dark #buddy .say { background: #26324A; color: #EEF2F8; }

    #buddy .body { animation: bud-bob 2.4s ease-in-out infinite; }
    #buddy .eye { animation: bud-blink 4s infinite; transform-origin: center; }
    #buddy .face { transition: transform .25s; }
    #buddy[data-mood=busy] .body { animation-duration: .6s; }
    #buddy[data-mood=happy] .body { animation: bud-hop .7s ease-in-out infinite; }
    #buddy[data-mood=confused] .body { animation: bud-tilt 1.6s ease-in-out infinite; transform-origin: center bottom; }
    #buddy[data-act=walk][data-dir=left] .face { transform: translateX(-7px); }
    #buddy[data-act=walk][data-dir=right] .face { transform: translateX(7px); }
    #buddy[data-act=walk] .body { animation: bud-waddle .42s ease-in-out infinite; transform-origin: center bottom; }
    #buddy[data-act=walk] .foot { animation: bud-step .42s ease-in-out infinite; }
    #buddy[data-act=walk] .foot + .foot { animation-delay: -.21s; }
    #buddy[data-act=hop] .body { animation: bud-hop .6s ease-in-out 3; }
    #buddy[data-act=spin] svg { animation: bud-spin .6s ease-in-out 2; }
    #buddy[data-act=dizzy] svg { animation: bud-dizzy .5s ease-in-out 3; transform-origin: center bottom; }
    #buddy[data-act=snap] .burst { animation: bud-spark .45s ease-in-out 3; transform-origin: center; }
    #buddy[data-act=snap] .photo { animation: bud-print 1.1s ease-out both; }
    #buddy[data-mood=busy] .iris { animation: bud-focus .8s ease-in-out infinite; transform-origin: center; }
    #buddy[data-mood=confused] .eye + circle + .eye .iris { transform: scale(.5); transform-origin: center; }
    #buddy[data-act=sleep] .body { animation-duration: 3.6s; }
    #buddy[data-act=sleep] .eye { display: none; }

    #buddy .recdot, #buddy .hands, #buddy .nap, #buddy .zzz, #buddy .burst, #buddy .photo, #buddy .joy, #buddy .spark, #buddy .what, #buddy .tear, #buddy .frown { display: none; }
    #buddy[data-act=sleep] .nap, #buddy[data-spot=floor][data-act=sleep] .zzz, #buddy[data-act=snap] .burst, #buddy[data-act=snap] .photo { display: inline; }
    #buddy[data-mood=happy] .eye, #buddy[data-mood=sad] .smile { display: none; }
    #buddy[data-mood=happy] .joy, #buddy[data-spot=floor][data-mood=happy] .spark, #buddy[data-mood=confused] .what, #buddy[data-mood=sad] .tear, #buddy[data-mood=sad] .frown { display: inline; }
    #buddy .look { transition: transform .08s linear; }
    #buddy[data-act=cover] .eye { display: none; }
    #buddy[data-act=cover] .nap, #buddy[data-act=cover] .hands { display: inline; }
    #buddy[data-act=cover] .hands { animation: bud-up .25s ease-out; }
    #buddy[data-act=scan] .face { animation: bud-scan 1.1s ease-in-out infinite; }
    #buddy[data-act=tilt] .body { animation: bud-tilt .7s ease-in-out 3; transform-origin: center bottom; }
    #buddy[data-act=record] .recdot { display: inline; animation: bud-rec 1s steps(2, start) infinite; }
    #buddy[data-act=record] .body { animation-duration: 1.2s; }
    #buddy[data-act=held] .body { animation: bud-waddle .5s ease-in-out infinite; transform-origin: center top; }
    #buddy[data-act=held] .foot { animation: bud-step .3s ease-in-out infinite; }
    #buddy[data-act=held] .foot + .foot { animation-delay: -.15s; }
    #buddy[data-low] .say { top: ${SIZE + 3}px; bottom: auto; }
    html.bud-over, html.bud-over * { cursor: grab !important; }
    html.bud-grab, html.bud-grab * { cursor: grabbing !important; user-select: none !important; -webkit-user-select: none !important; }
    #buddy .spark { animation: bud-spark .9s ease-in-out infinite; transform-origin: center; }
    #buddy .zzz { animation: bud-zzz 2.4s ease-in-out infinite; }

    .bud-bit { position: fixed; top: -12px; width: 8px; height: 12px; border-radius: 2px; z-index: 55; pointer-events: none; animation: bud-fall 1.8s ease-in forwards; }
    .bud-love { position: fixed; z-index: 7; color: #D4537E; font: 18px/1 system-ui, sans-serif; pointer-events: none; animation: bud-love 1.2s ease-out forwards; }

    .bud-flash { position: fixed; inset: 0; z-index: 54; background: #fff; pointer-events: none; animation: bud-flash .5s ease-out forwards; }
    .bud-snap { position: fixed; bottom: -60px; width: 34px; height: 40px; padding: 3px 3px 9px; box-sizing: border-box; border-radius: 3px; background: #fff; box-shadow: 0 4px 12px rgba(20,40,70,.25); z-index: 55; pointer-events: none; animation: bud-rise 2.4s ease-out forwards; }
    .bud-snap::after { content: "\\2665\\FE0E"; display: block; height: 100%; border-radius: 2px; background: var(--c); color: #fff; font: 16px/28px system-ui, sans-serif; text-align: center; }
    @keyframes bud-flash { from { opacity: .7; } to { opacity: 0; } }
    @keyframes bud-rise { 0% { transform: translateY(0) rotate(var(--r)); } 75% { opacity: 1; } 100% { transform: translateY(-85vh) rotate(calc(var(--r) * -1)); opacity: 0; } }
    @keyframes bud-waddle { 0%, 100% { transform: rotate(-7deg); } 50% { transform: rotate(7deg); } }
    @keyframes bud-step { 50% { transform: translateY(-7px); } }
    @keyframes bud-zzz { from { opacity: 0; transform: translate(0, 8px); } 40% { opacity: 1; } to { opacity: 0; transform: translate(8px, -10px); } }
    @keyframes bud-up { from { transform: translateY(26px); } }
    @keyframes bud-scan { 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
    @keyframes bud-rec { to { visibility: hidden; } }
    @keyframes bud-bob { 50% { transform: translateY(-4px); } }
    @keyframes bud-hop { 40% { transform: translateY(-14px); } }
    @keyframes bud-tilt { 50% { transform: rotate(10deg); } }
    @keyframes bud-blink { 0%, 92%, 100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
    @keyframes bud-spark { 50% { transform: scale(.3); } }
    @keyframes bud-pop { from { opacity: 0; transform: translateY(6px) scale(.9); } }
    @keyframes bud-fall { to { transform: translateY(105vh) rotate(540deg); } }
    @keyframes bud-spin { to { transform: rotate(360deg); } }
    @keyframes bud-dizzy { 25% { transform: rotate(-22deg); } 75% { transform: rotate(22deg); } }
    @keyframes bud-focus { 50% { transform: scale(.6); } }
    @keyframes bud-print { from { transform: translateY(-24px); } }
    @keyframes bud-love { to { transform: translateY(-60px) scale(1.4); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { #buddy * { animation: none !important; transition: none !important; } }
    @media print { #buddy { display: none; } }`;

  const el = document.createElement('div');
  el.id = 'buddy';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.mood = 'idle';
  el.dataset.spot = 'floor';
  el.innerHTML = `<div class="say"></div><div class="clip"><div class="pose">
    <svg viewBox="0 0 104 104">
      <path class="spark" d="M8 12v14M1 19h14" stroke="#EF9F27" stroke-width="4" stroke-linecap="round"/>
      <path class="spark" d="M96 6v14M89 13h14" stroke="#D4537E" stroke-width="4" stroke-linecap="round"/>
      <text class="what" x="84" y="22" font-size="30" font-weight="700" fill="#378ADD">?</text>
      <text class="zzz" x="80" y="26" font-size="24" font-weight="700" fill="#7F77DD">z</text>
      <ellipse class="foot" cx="34" cy="96" rx="10" ry="6" fill="#185FA5"/>
      <ellipse class="foot" cx="70" cy="96" rx="10" ry="6" fill="#185FA5"/>
      <g class="body">
        <rect x="32" y="20" width="34" height="20" rx="7" fill="#378ADD"/>
        <rect x="73" y="24" width="15" height="12" rx="3" fill="#EF9F27"/>
        <rect x="9" y="32" width="86" height="60" rx="18" fill="#B5D4F4" stroke="#185FA5" stroke-width="3.5"/>
        <g class="face">
          <circle cx="33" cy="57" r="17" fill="#FFFFFF" stroke="#185FA5" stroke-width="3.5"/>
          <g class="eye"><g class="look"><circle class="iris" cx="33" cy="57" r="9.5" fill="#042C53"/><circle cx="36.5" cy="53" r="3.2" fill="#FFFFFF"/></g></g>
          <circle cx="71" cy="57" r="17" fill="#FFFFFF" stroke="#185FA5" stroke-width="3.5"/>
          <g class="eye"><g class="look"><circle class="iris" cx="71" cy="57" r="9.5" fill="#042C53"/><circle cx="74.5" cy="53" r="3.2" fill="#FFFFFF"/></g></g>
          <path class="joy" d="M25 61q8-12 16 0M63 61q8-12 16 0" fill="none" stroke="#042C53" stroke-width="4.5" stroke-linecap="round"/>
          <path class="nap" d="M25 55q8 8 16 0M63 55q8 8 16 0" fill="none" stroke="#042C53" stroke-width="3.5" stroke-linecap="round"/>
          <circle cx="19" cy="79" r="4.5" fill="#ED93B1"/>
          <circle cx="85" cy="79" r="4.5" fill="#ED93B1"/>
          <path class="smile" d="M45 79q7 8 14 0" fill="none" stroke="#042C53" stroke-width="3" stroke-linecap="round"/>
          <path class="frown" d="M45 85q7-7 14 0" fill="none" stroke="#042C53" stroke-width="3" stroke-linecap="round"/>
          <path class="tear" d="M20 68q-6 9 0 11t0-11" fill="#378ADD"/>
        </g>
      </g>
      <g class="hands"><ellipse cx="31" cy="64" rx="16" ry="12" fill="#378ADD" stroke="#185FA5" stroke-width="3"/><ellipse cx="73" cy="64" rx="16" ry="12" fill="#378ADD" stroke="#185FA5" stroke-width="3"/></g>
      <circle class="recdot" cx="94" cy="16" r="8" fill="#E5484D"/>
      <path class="burst" d="M80 2v14M66 12l8 8M96 10l-9 9M62 30H50" stroke="#EF9F27" stroke-width="4" stroke-linecap="round"/>
      <g class="photo"><rect x="37" y="82" width="30" height="28" rx="3" fill="#FFFFFF" stroke="#878787" stroke-width="2"/><path d="m45 96 5 5 9-10" fill="none" stroke="#1D9E75" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></g>
    </svg></div></div>`;

  const bubble = el.querySelector('.say');
  const pose = el.querySelector('.pose');
  let timer, stroll, after, attending = null, said = 0, x = 0, snapUntil = 0; // x = kedudukan dari kiri
  let press = null, held = false, flight = 0, safety; // held = sedang dipegang atau melayang
  const vw = () => document.documentElement.clientWidth;
  const maxX = () => Math.max(GAP, vw() - SIZE - GAP);
  const camOpen = () => document.body.classList.contains('camopen');
  const side = () => { el.dataset.side = x + SIZE / 2 < vw() / 2 ? 'left' : 'right'; };

  function place(to, seconds = 0) {
    x = Math.min(maxX(), Math.max(GAP, to));
    el.style.transition = seconds ? `left ${seconds}s linear` : 'none';
    el.style.left = `${x}px`;
    side();
  }
  // kamera terbuka: bertenggek di bucu kiri bawah paparan kamera, sebelah butang snap
  function perch() {
    const view = camOpen() && document.querySelector('.cam')?.getBoundingClientRect();
    el.style.top = view ? `${view.bottom - SIZE - 12}px` : '';
    el.style.bottom = view ? 'auto' : '';
    if (view) place(view.left + 8);
  }
  // balik ke bawah skrin (atau ke tepi kamera)
  function toFloor() {
    if (el.dataset.spot !== 'floor') {
      const from = parseFloat(el.style.left) || 0;
      el.dataset.spot = 'floor';
      delete el.dataset.peek;
      place(from);
    }
    perch();
  }
  // berhenti di mana dia sedang berada
  function halt() {
    clearTimeout(stroll);
    if (el.dataset.spot === 'floor' && el.offsetWidth) place(el.getBoundingClientRect().left); // tersembunyi: kekalkan x
    el.dataset.act = 'sit';
  }
  const later = (ms, walk) => { stroll = setTimeout(wander, ms, walk); };

  // tempat yang tak bertindih dengan apa-apa yang boleh ditekan
  function clear(left, top, except, root = document) {
    return ![...root.querySelectorAll(TAPPABLE)].some((n) => {
      if (except && (n === except || n.contains(except) || except.contains(n))) return false;
      const b = n.getBoundingClientRect();
      return b.width && b.height && b.left < left + SIZE && b.right > left && b.top < top + SIZE && b.bottom > top;
    });
  }
  const rand = (min, max) => min + Math.random() * Math.max(0, max - min);
  function edgeSpot() {
    const which = Math.random() < 0.5 ? 'left' : 'right';
    const left = which === 'left' ? 0 : vw() - SIZE;
    for (let i = 0; i < 12; i++) {
      const top = rand(90, innerHeight - 190);
      if (clear(left, top)) return { spot: which, left, top };
    }
    return null;
  }
  function topSpot() {
    for (let i = 0; i < 12; i++) {
      const left = rand(GAP, maxX());
      if (clear(left, 0)) return { spot: 'top', left, top: 0 };
    }
    return null;
  }
  function behindSpot() {
    const buttons = [...document.querySelectorAll('button, a.btn')].sort(() => Math.random() - 0.5);
    for (const button of buttons) {
      const b = button.getBoundingClientRect();
      if (b.width < SIZE + 30 || b.top < SIZE + 8 || b.bottom > innerHeight) continue;
      const left = rand(b.left + 12, b.right - SIZE - 12), top = b.top - SIZE;
      // butang itu sendiri mesti nampak (bukan di belakang benda lain)
      const front = document.elementFromPoint(left + SIZE / 2, b.top + 6);
      if (front && button.contains(front) && clear(left, top, button)) return { spot: 'behind', left, top };
    }
    return null;
  }
  // muncul dari belakang sesuatu di (left, top)
  function emerge({ spot, left, top }) {
    pose.style.transition = 'none';
    el.style.transition = 'none';
    el.dataset.spot = spot;
    delete el.dataset.peek;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    x = Math.min(maxX(), Math.max(GAP, left));
    side();
    void pose.offsetWidth;
    pose.style.transition = '';
    el.dataset.peek = 'in';
  }
  // duduk sekejap, menyorok, lepas tu balik ke bawah
  function peek(found) {
    emerge(found);
    stroll = setTimeout(() => {
      delete el.dataset.peek;
      stroll = setTimeout(() => { toFloor(); later(1200); }, 400);
    }, rand(3500, 7000));
  }

  function walk(to, speed = SPEED) {
    const seconds = Math.abs(to - x) / speed;
    el.dataset.dir = to < x ? 'left' : 'right';
    el.dataset.act = 'walk';
    place(to, seconds);
    stroll = setTimeout(() => { el.dataset.act = 'sit'; later(rand(1200, 3500)); }, seconds * 1000);
  }

  function wander(walkNow) {
    if (held || el.hidden || calm() || attending) return;
    el.dataset.act = 'sit';
    toFloor();
    // kamera terbuka: duduk diam di tepi, jangan lalu depan butang snap
    if (camOpen()) return later(2000);
    if (document.hidden) return later(3000);
    const dice = walkNow ? 0 : Math.random(); // lepas rehat terus jalan, supaya nampak hidup
    if (dice >= 0.3 && dice < 0.75) {
      const found = dice < 0.5 ? behindSpot() : dice < 0.63 ? edgeSpot() : topSpot();
      if (found) return peek(found);
    }
    if (dice >= 0.75 && dice < 0.82) { el.dataset.act = 'hop'; return later(2500); }
    if (dice >= 0.82 && dice < 0.9) { el.dataset.act = 'sleep'; return later(rand(7000, 12000)); }
    if (dice >= 0.9) return later(2500);
    let to = rand(GAP, maxX());
    if (Math.abs(to - x) < 80) to = x > maxX() / 2 ? GAP : maxX();
    walk(to);
  }

  // popup (dialog) berada di lapisan paling atas, jadi naik ke lapisan itu juga supaya nampak
  function front() {
    if (!el.showPopover) return;
    el.removeAttribute('popover');
    if (!document.querySelector('dialog[open]')) return;
    el.setAttribute('popover', 'manual');
    el.showPopover();
  }
  function rest() {
    if (held) {
      if (!off()) return;
      cancelAnimationFrame(flight); // dimatikan semasa melayang
      clearTimeout(safety);
      held = false;
      press = null;
      pose.style.transform = '';
      el.style.top = el.style.bottom = '';
      delete el.dataset.low;
    }
    clearTimeout(timer);
    // masih menaip di satu field: kembali temankan field itu
    if (attending?.isConnected && document.activeElement === attending) return attend(attending);
    attending = null;
    halt();
    toFloor();
    el.dataset.mood = 'idle';
    bubble.textContent = '';
    el.hidden = off() || !stays();
    if (recording() && !el.hidden) return watch();
    if (!el.hidden) later(2000, true);
  }
  function say(mood, text = '', ms = 0) {
    if (off() || mood === 'idle') return rest();
    // kamera terbuka: kiraan snap dah cukup, status upload biasa tak perlu diulang
    if (camOpen() && /^Upload(ing|ed)/.test(text)) return;
    // biar "Cekrek!" sempat dilihat sebelum mesej seterusnya
    clearTimeout(after);
    if (Date.now() < snapUntil && mood !== 'sad') { after = setTimeout(say, snapUntil - Date.now(), mood, text, ms); return; }
    clearTimeout(timer);
    said++;
    if (held) { el.dataset.mood = mood; bubble.textContent = text; return; }
    el.hidden = false;
    halt();
    toFloor();
    front();
    el.dataset.mood = mood;
    bubble.textContent = text;
    if (ms) timer = setTimeout(rest, ms);
  }

  // ---------- Kamera ----------
  const recording = () => !!document.querySelector('#recBtn.on');
  function watch() {
    if (held) return;
    clearTimeout(timer);
    halt();
    toFloor();
    el.dataset.mood = 'idle';
    el.dataset.act = 'record';
    bubble.textContent = 'Recording…';
  }
  // dipanggil page setiap kali satu gambar diambil
  function snap(count) {
    if (held || off() || !camOpen()) return;
    clearTimeout(after);
    clearTimeout(timer);
    halt();
    toFloor();
    el.hidden = false;
    el.dataset.mood = 'idle';
    void el.offsetWidth; // mula semula animasi setiap snap
    el.dataset.act = 'snap';
    bubble.textContent = `Cekrek! #${count}`;
    snapUntil = Date.now() + 900;
    timer = setTimeout(rest, 1400);
  }
  function confetti() {
    if (off() || calm()) return;
    const colors = ['#EF9F27', '#D4537E', '#378ADD', '#1D9E75', '#7F77DD'];
    for (let i = 0; i < 40; i++) {
      const bit = document.createElement('i');
      bit.className = 'bud-bit';
      bit.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.6}s`;
      document.body.append(bit);
      setTimeout(() => bit.remove(), 2600);
    }
  }
  // lepas sign in: satu flash kamera, lepas tu gambar polaroid kecil terapung naik (confetti disimpan untuk Done)
  function welcome() {
    if (off() || calm()) return;
    const flash = document.createElement('i');
    flash.className = 'bud-flash';
    document.body.append(flash);
    setTimeout(() => flash.remove(), 600);
    const colors = ['#378ADD', '#1D9E75', '#EF9F27', '#D4537E', '#7F77DD'];
    for (let i = 0; i < 12; i++) {
      const photo = document.createElement('i');
      photo.className = 'bud-snap';
      photo.style.cssText = `left:${(i + Math.random() * 0.6) * (100 / 12.6)}vw;--c:${colors[i % colors.length]};--r:${rand(-20, 20)}deg;animation-delay:${0.15 + Math.random() * 0.5}s`;
      document.body.append(photo);
      setTimeout(() => photo.remove(), 3300);
    }
  }
  function hearts() {
    if (calm()) return;
    const r = el.getBoundingClientRect();
    for (let i = 0; i < 5; i++) {
      const h = document.createElement('i');
      h.className = 'bud-love';
      h.textContent = '\u2665';
      h.style.cssText = `left:${r.left + rand(0, SIZE - 14)}px;top:${r.top + rand(-4, 18)}px;animation-delay:${i * 0.12}s`;
      document.body.append(h);
      setTimeout(() => h.remove(), 2000);
    }
  }

  // ---------- Bila ditekan ----------
  const TRICKS = [
    { act: 'hop', mood: 'happy', text: 'Hehe!' },
    { act: 'spin', text: 'Wheee!' },
    { act: 'hop', mood: 'happy', text: 'I like you!', love: true },
    { act: 'snap', text: 'Say cheese!' },
    { act: 'dizzy', mood: 'confused', text: 'So dizzy…' },
    { act: 'run', text: 'Catch me!' },
  ];
  let next = Math.floor(Math.random() * TRICKS.length), taps = [];
  function poke() {
    // tengah upload atau baca label: lompat sikit saja, mesej dikekalkan
    if (el.dataset.mood === 'busy') { el.dataset.act = 'sit'; void el.offsetWidth; el.dataset.act = 'hop'; return; }
    const caught = el.dataset.spot !== 'floor', asleep = el.dataset.act === 'sleep';
    const now = Date.now();
    taps = [...taps.filter((t) => now - t < 4000), now];
    clearTimeout(timer);
    halt();
    toFloor();
    let trick = TRICKS[next++ % TRICKS.length];
    if (caught) trick = { act: 'hop', mood: 'happy', text: 'You found me!' };
    else if (asleep) trick = { act: 'hop', text: "I'm awake!" };
    if (taps.length >= 5) { taps = []; trick = { act: 'spin', mood: 'happy', text: 'Yay!!', love: true }; confetti(); }
    el.hidden = false;
    el.dataset.mood = trick.mood || 'idle';
    bubble.textContent = trick.text;
    if (trick.act === 'run' && !camOpen() && !calm()) {
      el.dataset.act = 'walk';
      const to = x > maxX() / 2 ? GAP : maxX(), seconds = Math.abs(to - x) / (SPEED * 5);
      el.dataset.dir = to < x ? 'left' : 'right';
      place(to, seconds);
    } else {
      el.dataset.act = 'sit';
      void el.offsetWidth; // mula semula animasi walaupun aksi sama
      el.dataset.act = trick.act === 'run' ? 'hop' : trick.act;
    }
    if (trick.love) hearts();
    timer = setTimeout(rest, 1900);
  }
  // ---------- Tekan, heret dan campak ----------
  // Ia tak menerima tekanan; kita semak kedudukan jari. Butang atau benda boleh tekan sentiasa diutamakan:
  // tekan sahaja sampai ke butang, hanya gerakan yang mengheret maskot.
  function covers(target) {
    for (let n = target; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n.onclick || n.onpointerdown || n.matches(TAPPABLE)) return true;
    }
    return false;
  }
  function over(e) {
    if (el.hidden || !el.offsetWidth) return false;
    const r = el.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }
  function moveTo(left, top) {
    x = Math.min(vw() - SIZE, Math.max(0, left));
    const y = Math.min(innerHeight - SIZE, Math.max(0, top));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.toggleAttribute('data-low', y < 50); // dekat atas skrin: ayat keluar di bawah
    side();
  }
  // paras "lantai": bawah skrin (atas toolbar), atau bucu paparan kamera
  function floorTop() {
    const view = camOpen() && document.querySelector('.cam')?.getBoundingClientRect();
    if (view) return view.bottom - SIZE - 12;
    const { top, bottom } = el.style;
    el.style.top = el.style.bottom = '';
    const y = el.getBoundingClientRect().top;
    el.style.top = top;
    el.style.bottom = bottom;
    return y;
  }
  function grab() {
    const r = el.getBoundingClientRect();
    cancelAnimationFrame(flight);
    clearTimeout(safety);
    clearTimeout(timer);
    clearTimeout(stroll);
    clearTimeout(after);
    held = true;
    press.dragging = true;
    press.said = said;
    pose.style.transition = 'none';
    el.style.transition = 'none';
    el.dataset.spot = 'floor';
    delete el.dataset.peek;
    el.style.bottom = 'auto';
    moveTo(r.left, r.top);
    if (el.dataset.mood !== 'busy') { el.dataset.mood = 'idle'; bubble.textContent = 'Whoa!'; }
    el.dataset.act = 'held';
    document.documentElement.classList.add('bud-grab');
    getSelection()?.removeAllRanges();
  }
  // jatuh ikut graviti, melantun pada tepi skrin dan lantai
  function fling(vx, vy, heard) {
    const thrown = Math.hypot(vx, vy), ground = floorTop();
    let left = parseFloat(el.style.left), top = parseFloat(el.style.top), angle = 0, last = performance.now();
    const land = () => {
      cancelAnimationFrame(flight);
      clearTimeout(safety);
      held = false;
      pose.style.transform = '';
      pose.style.transition = '';
      delete el.dataset.low;
      // kamera terbuka: kekal di bawah paparan kamera, nanti balik ke bucunya
      if (camOpen()) el.style.top = `${ground}px`;
      else el.style.top = el.style.bottom = '';
      place(parseFloat(el.style.left));
      el.dataset.act = 'sit';
      if (el.dataset.mood === 'busy') return;
      // ada mesej lain masuk semasa melayang (cth. "Saved!"): biarkan ia habis
      if (said === heard) {
        const [mood, act, text] = thrown > 1400 ? ['confused', 'dizzy', 'So dizzy…'] : thrown > 500 ? ['happy', 'hop', 'Again! Again!'] : ['happy', 'hop', 'Hehe!'];
        el.dataset.mood = mood;
        void el.offsetWidth; // mula semula animasi
        el.dataset.act = act;
        bubble.textContent = text;
      }
      timer = setTimeout(rest, 1900);
    };
    if (calm()) return land();
    if (thrown > 500 && el.dataset.mood !== 'busy') bubble.textContent = 'Wheee!';
    const step = (now) => {
      const dt = Math.min(0.032, Math.max(0, now - last) / 1000), right = vw() - SIZE;
      last = now;
      vy += 2400 * dt;
      left += vx * dt;
      top += vy * dt;
      if (left < 0 || left > right) { left = Math.min(right, Math.max(0, left)); vx *= -0.7; }
      if (top < 0) { top = 0; vy *= -0.6; }
      if (top >= ground) {
        top = ground;
        vy = vy > 180 ? -vy * 0.5 : 0;
        vx *= vy ? 0.8 : 0.92;
      }
      angle = top >= ground && !vy ? 0 : angle + vx * dt * 0.6;
      moveTo(left, top);
      if (top >= ground && !vy && Math.abs(vx) < 25) return land();
      pose.style.transform = `rotate(${angle}deg)`;
      flight = requestAnimationFrame(step);
    };
    flight = requestAnimationFrame(step);
    safety = setTimeout(land, 6000); // kalau animasi terhenti (tab disorok), jangan tersangkut di udara
  }
  function release(e) {
    const p = press;
    press = null;
    document.documentElement.classList.remove('bud-grab');
    if (!p) return;
    if (!p.dragging) { if (p.free && e.type === 'pointerup') poke(); return; }
    // lepas heret jangan sampai terkira tekan butang di bawahnya
    const swallow = (click) => { click.preventDefault(); click.stopPropagation(); };
    addEventListener('click', swallow, true);
    setTimeout(() => removeEventListener('click', swallow, true), 50);
    // kelajuan campakan: ikut gerakan 0.1 saat terakhir
    const recent = p.trail.filter((t) => e.timeStamp - t.t < 100), first = recent[0], end = recent[recent.length - 1];
    const seconds = first ? Math.max(16, e.timeStamp - first.t) / 1000 : 1;
    const speed = (d) => Math.max(-2600, Math.min(2600, d / seconds));
    fling(first ? speed(end.x - first.x) : 0, first ? speed(end.y - first.y) : 0, p.said);
  }
  addEventListener('pointerdown', (e) => {
    press = null;
    if (!e.isPrimary || e.button !== 0 || !over(e)) return;
    // menulis, pilih teks dan tandatangan tak patut bertukar jadi heret
    if (e.target.closest?.('input, textarea, select, canvas.sig')) return;
    const r = el.getBoundingClientRect();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, free: !covers(e.target), trail: [] };
    if (press.free) e.preventDefault();
    if (held) grab(); // disambar semasa melayang
  }, true);
  addEventListener('pointermove', (e) => {
    if (!press) {
      if (e.pointerType === 'mouse') document.documentElement.classList.toggle('bud-over', over(e) && !covers(e.target));
      return;
    }
    if (e.pointerId !== press.id) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) return release(e); // dilepaskan di luar window
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return;
      grab();
    }
    press.trail = [...press.trail.filter((t) => e.timeStamp - t.t < 100), { t: e.timeStamp, x: e.clientX, y: e.clientY }];
    moveTo(e.clientX - press.dx, e.clientY - press.dy);
  }, true);
  addEventListener('pointerup', (e) => { if (press && e.pointerId === press.id) release(e); }, true);
  addEventListener('pointercancel', (e) => { if (press && e.pointerId === press.id) release(e); }, true);
  // telefon: jari di atas maskot mengheret dia, bukan skrol page
  addEventListener('touchmove', (e) => { if (press && e.cancelable) e.preventDefault(); }, { passive: false, capture: true });
  addEventListener('dragstart', (e) => { if (press) e.preventDefault(); }, true);

  // ---------- Bila satu field ditekan ----------
  const FIELD = 'input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([readonly]), textarea, select';
  // ikut nama field; yang pertama sepadan dipakai
  const FIELDS = [
    [/confirm/, { act: 'cover', text: 'Same one again!' }],
    [/password|access code/, { act: 'cover', text: "I won't peek!" }],
    [/search/, { act: 'scan', text: 'Looking for it…' }],
    [/user ?name/, { act: 'hop', text: "Who's there?" }],
    [/full name/, { mood: 'happy', text: 'Nice to meet you!' }],
    [/company/, { mood: 'happy', text: 'Your company!' }],
    [/session name/, { act: 'spin', text: 'Name this order!' }],
    [/date/, { act: 'hop', text: 'What day is it?' }],
    [/serial|units checked/, { act: 'scan', text: 'Check it twice!' }],
    [/qty|quantity/, { act: 'hop', text: 'How many?' }],
    [/model/, { act: 'scan', text: 'Which model?' }],
    [/s\/o|work order|w\/o/, { act: 'hop', text: 'Order number, please!' }],
    [/customer/, { mood: 'happy', text: "Who's the customer?" }],
    [/depart/, { act: 'tilt', text: 'Which team?' }],
    [/time|done|^check$/, { act: 'tilt', text: 'Tick tock!' }],
    [/checked by|checker|signed|^add a name$/, { mood: 'happy', text: 'Who checked it?' }],
    [/comment|note|why|remark/, { mood: 'confused', text: 'Tell me more…' }],
    [/what to check|heading|checklist/, { act: 'scan', text: 'Make a list!' }],
    [/month|user$/, { act: 'scan', text: "Let's see the numbers!" }],
  ];
  function about(field) {
    const label = field.closest('label')?.firstChild?.textContent || '';
    const name = (field.getAttribute('aria-label') || label || field.placeholder || '').trim().toLowerCase();
    if (field.type === 'password' && !/confirm/.test(name)) return FIELDS[1][1];
    return FIELDS.find(([re]) => re.test(name))?.[1] || { act: 'hop', text: "I'm watching…" };
  }
  // mengintai di atas hujung kanan field, atau atas kad form itu (supaya nampak walaupun keyboard naik);
  // kalau kedua-dua ruang ada butang atau field lain, kekal di bawah skrin
  function fieldSpot(field) {
    const root = field.closest('dialog') || document;
    for (const at of [field, field.closest('form, .card, .glass')]) {
      if (!at) continue;
      const b = at.getBoundingClientRect(), left = b.right - SIZE - (at === field ? 6 : 18), top = b.top - SIZE;
      if (top >= 0 && b.width > SIZE && clear(left, top, at, root)) return { spot: 'behind', left, top };
    }
    return null;
  }
  function attend(field) {
    if (held || off() || el.dataset.mood === 'busy') return;
    attending = field;
    clearTimeout(timer);
    halt();
    el.hidden = false;
    front();
    const r = about(field), found = fieldSpot(field);
    if (found) emerge(found); else toFloor();
    el.dataset.mood = r.mood || 'idle';
    el.dataset.act = r.act || 'sit';
    bubble.textContent = r.text;
    timer = setTimeout(() => { bubble.textContent = ''; }, 2500); // jangan tutup skrin sepanjang menaip
  }
  addEventListener('focusin', (e) => { if (e.target.matches?.(FIELD)) attend(e.target); });
  addEventListener('focusout', (e) => {
    if (e.target !== attending) return;
    const before = said;
    setTimeout(() => {
      if (document.activeElement === e.target || attending !== e.target) return;
      attending = null;
      // kalau reaksi submit sudah keluar, biarkan ia habis
      if (said === before) rest();
    }, 150);
  });
  // status checklist dan tandatangan
  const CHOICES = { OK: ['happy', 'Looking good!'], REJECT: ['sad', 'Oh no…'], 'ON HOLD': ['confused', 'Okay, we wait.'], F: ['sad', 'One fail noted.'] };
  addEventListener('click', (e) => {
    if (!/\/check\//.test(location.pathname)) return;
    const choice = CHOICES[e.target.closest?.('button')?.textContent.trim()];
    if (choice) say(choice[0], choice[1], 2000);
  }, true);
  addEventListener('pointerdown', (e) => { if (e.target.matches?.('canvas.sig:not([disabled])')) say('happy', 'Sign it nicely!', 2500); }, true);

  // ---------- Lepas submit: reaksi ikut apa yang dihantar ----------
  function reactionFor(method, path, body, ok) {
    let sent = {};
    try { sent = typeof body === 'string' ? JSON.parse(body) : {}; } catch {}
    const is = (m, re) => method === m && re.test(path);
    const good = (text, extra = {}) => ({ mood: 'happy', text, ...extra });
    const bad = (text) => ({ mood: 'sad', text });
    if (is('POST', /^\/login$/)) return ok ? good('Welcome back!', { welcome: true }) : bad('Wrong password?');
    // upload ada reaksinya sendiri
    if (/\/(photos|videos|evidence)(\/|$)/.test(path) && !/delete$/.test(path) && method !== 'DELETE') return null;
    if (is('PUT', /\/check$/)) {
      if (sent.action !== 'sign') return null; // simpan automatik setiap tanda, jangan bising
      if (!ok) return bad('Something is missing!');
      const status = sent.check?.status;
      return status === 'OK' ? good('Checklist done, all OK!', { party: true }) : status === 'REJECT' ? bad('Rejected. Noted.') : { mood: 'confused', text: 'On hold for now.' };
    }
    if (is('PATCH', /^\/records\//) && 'fill' in sent) return null; // diisi sendiri oleh app
    const found = [
      ['POST', /^\/setup$/, good('Accounts ready!', { welcome: true })],
      ['POST', /^\/logout$/, good('See you!')],
      ['POST', /^\/password$/, good('Password changed!', { love: true })],
      ['POST', /^\/sessions$/, good('New order, yay!')],
      ['PATCH', /^\/sessions\//, good('Nice name!')],
      ['PATCH', /^\/records\//, good('Saved!')],
      ['DELETE', /^\/records\//, bad('Record removed.')],
      ['POST', /\/done$/, good('Order done!', { party: true })],
      ['POST', /\/share$/, good('Link ready!', { love: true })],
      ['DELETE', /\/share$/, bad('Link turned off.')],
      ['POST', /\/photos\/delete$/, bad('Bye bye, file.')],
      ['DELETE', /\/videos\//, bad('Bye bye, file.')],
      ['DELETE', /^\/sessions\/[^/]+$/, bad('Session deleted.')],
      ['PUT', /^\/settings$/, good('Settings saved!', { love: true })],
      ['POST', /^\/users$/, good('A new friend!', { love: true })],
      ['PATCH', /^\/users\//, good('User updated!')],
      ['DELETE', /^\/users\//, bad('Bye bye, friend.')],
    ].find(([m, re]) => is(m, re));
    return found ? (ok ? found[2] : bad('Oops, try again.')) : null;
  }
  function react(r) {
    say(r.mood, r.text, 3500);
    if (off()) return;
    if (r.party) confetti();
    if (r.welcome) welcome();
    if (r.love) setTimeout(hearts, 50);
  }
  const realFetch = window.fetch;
  window.fetch = function (input, opts) {
    const sent = realFetch.apply(this, arguments);
    const method = (opts?.method || 'GET').toUpperCase();
    if (method !== 'GET') sent.then((res) => {
      const path = new URL(input, location.href).pathname.replace(/^\/filetransfer\/api/, '');
      const r = reactionFor(method, path, opts.body, res.ok);
      if (!r) return;
      // page mungkin dimuat semula terus: pesan supaya reaksi keluar di page seterusnya
      try { sessionStorage.setItem('ft_react', JSON.stringify({ ...r, at: Date.now() })); } catch {}
      setTimeout(() => { try { sessionStorage.removeItem('ft_react'); } catch {} }, 1500);
      react(r);
    }).catch(() => {});
    return sent;
  };

  // ---------- Mata ikut mouse (di telefon: pandang tempat yang disentuh) ----------
  const looks = el.querySelectorAll('.look');
  let aim = null, frame = 0;
  function look(px, py) {
    aim = { px, py };
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const dx = aim.px - (r.left + r.width / 2), dy = aim.py - (r.top + r.height / 2), far = Math.hypot(dx, dy) || 1;
      const reach = Math.min(5.5, far / 12) / far;
      // bila maskot senget atau terbalik, arah pandangan diputar balik
      const turn = { left: -Math.PI / 2, right: Math.PI / 2, top: Math.PI }[el.dataset.spot] || 0;
      const lx = (dx * Math.cos(turn) - dy * Math.sin(turn)) * reach, ly = (dx * Math.sin(turn) + dy * Math.cos(turn)) * reach;
      for (const eye of looks) eye.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
    });
  }
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') look(e.clientX, e.clientY); }, { passive: true });
  addEventListener('pointerdown', (e) => look(e.clientX, e.clientY), { capture: true, passive: true });

  document.head.append(style);
  document.body.append(el);
  place(maxX()); // mula di bucu kanan
  window.mascot = { say, snap, confetti, refresh: rest };

  // skrin berubah semasa menyorok: balik ke bawah, supaya tak terapung atas benda lain
  const comeDown = () => {
    if (held) return;
    if (camOpen()) return perch();
    if (attending) { // kekal di sebelah field walaupun page digerakkan
      const found = fieldSpot(attending);
      if (found && el.dataset.spot === 'behind') { el.style.left = `${found.left}px`; el.style.top = `${found.top}px`; }
      else if (found) emerge(found); else toFloor();
      return;
    }
    if (el.dataset.spot === 'floor') return;
    clearTimeout(stroll);
    toFloor();
    later(1500);
  };
  addEventListener('scroll', comeDown, { capture: true, passive: true });
  addEventListener('resize', () => { if (held) return; if (attending) return comeDown(); halt(); toFloor(); place(x); if (el.dataset.mood === 'idle') later(1500); });
  let wasOpen = false;
  new MutationObserver(() => {
    if (camOpen() === wasOpen) return;
    wasOpen = camOpen();
    snapUntil = 0;
    if (!wasOpen) return rest();
    say('happy', document.querySelector('#recBtn:not(.hidden)') ? 'Ready to record!' : 'Ready to snap!', 2000);
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  // saiz paparan kamera hanya diketahui selepas video bermula
  for (const type of ['loadedmetadata', 'resize']) document.querySelector('#video')?.addEventListener(type, () => { if (camOpen()) perch(); });
  const recButton = document.querySelector('#recBtn');
  let wasRecording = false;
  if (recButton) new MutationObserver(() => {
    if (recording() === wasRecording) return;
    wasRecording = recording();
    if (off()) return;
    if (wasRecording) { el.hidden = false; watch(); } else say('happy', 'Nice clip!', 2500);
  }).observe(recButton, { attributes: true, attributeFilter: ['class'] });

  // reaksi yang dipesan sebelum page dimuat semula (login, simpan, tandatangan, ...)
  let waiting = null;
  try { waiting = JSON.parse(sessionStorage.getItem('ft_react')); sessionStorage.removeItem('ft_react'); } catch {}
  rest();
  if (waiting && Date.now() - waiting.at < 8000) react(waiting);
  else if (stays()) say('happy', 'Hi!', 2000);
})();
