// Hamster pembantu yang berjalan, berehat dan tidur di bahagian bawah skrin.
// Hiasan sahaja: tak boleh ditekan, jadi tak pernah halang butang.
// Page panggil window.mascot?.say(mood, ayat, ms); mood: idle, busy, happy, sad, confused.
// Boleh dimatikan dalam Settings (localStorage ft_mascot = 'off').
(() => {
  const off = () => { try { return localStorage.getItem('ft_mascot') === 'off'; } catch { return false; } };
  // duduk tetap di page utama dan page session; di page lain muncul bila ada benda nak cakap
  const stays = () => /^\/filetransfer(\/|\/s\/[^/]+)?$/.test(location.pathname);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const style = document.createElement('style');
  style.textContent = `
    #ham { position: fixed; left: 0; bottom: calc(10px + env(safe-area-inset-bottom)); z-index: 6; width: 66px; pointer-events: none; }
    body:has(.savebar) #ham, body:has(#session:not(.hidden)):not(.camopen) #ham { bottom: calc(84px + env(safe-area-inset-bottom)); }
    body.selecting #ham, #ham[hidden] { display: none; }
    #ham svg { display: block; width: 66px; height: 66px; overflow: visible; }
    #ham svg * { transform-box: fill-box; }
    #ham[data-side=left] .say { left: 2px; right: auto; border-radius: 13px 13px 13px 3px; }
    #ham .say { position: absolute; right: 2px; bottom: 68px; width: max-content; max-width: 190px; padding: 6px 11px; border-radius: 13px 13px 3px 13px; background: #fff; color: #0B1220; font: 600 13px/1.35 system-ui, sans-serif; box-shadow: 0 4px 14px rgba(20,40,70,.22); animation: ham-pop .25s ease-out; }
    #ham .say:empty { display: none; }
    html.dark #ham .say { background: #26324A; color: #EEF2F8; }
    #ham .body { animation: ham-bob 2.4s ease-in-out infinite; }
    #ham[data-mood=busy] .body { animation-duration: .6s; }
    #ham[data-mood=happy] .body { animation: ham-hop .7s ease-in-out infinite; }
    #ham[data-mood=confused] .body { animation: ham-tilt 1.6s ease-in-out infinite; transform-origin: center bottom; }
    #ham .eye { animation: ham-blink 4s infinite; transform-origin: center; }
    #ham .face { transition: transform .25s; }
    #ham[data-act=walk][data-dir=left] .face { transform: translateX(-7px); }
    #ham[data-act=walk][data-dir=right] .face { transform: translateX(7px); }
    #ham[data-act=walk] .body { animation: ham-waddle .42s ease-in-out infinite; transform-origin: center bottom; }
    #ham[data-act=walk] .foot { animation: ham-step .42s ease-in-out infinite; }
    #ham[data-act=walk] .foot + .foot { animation-delay: -.21s; }
    #ham[data-act=hop] .body { animation: ham-hop .6s ease-in-out 2; }
    #ham[data-act=sleep] .body { animation-duration: 3.6s; }
    #ham[data-act=sleep] .eye { display: none; }
    #ham .nap, #ham .zzz { display: none; }
    #ham[data-act=sleep] .nap, #ham[data-act=sleep] .zzz { display: inline; }
    #ham .zzz { animation: ham-zzz 2.4s ease-in-out infinite; }
    #ham .joy, #ham .spark, #ham .what, #ham .tear, #ham .frown { display: none; }
    #ham[data-mood=happy] .eye, #ham[data-mood=sad] .smile { display: none; }
    #ham[data-mood=happy] .joy, #ham[data-mood=happy] .spark, #ham[data-mood=confused] .what, #ham[data-mood=sad] .tear, #ham[data-mood=sad] .frown { display: inline; }
    #ham .spark { animation: ham-spark .9s ease-in-out infinite; transform-origin: center; }
    .ham-bit { position: fixed; top: -12px; width: 8px; height: 12px; border-radius: 2px; z-index: 55; pointer-events: none; animation: ham-fall 1.8s ease-in forwards; }
    @keyframes ham-waddle { 0%, 100% { transform: rotate(-7deg); } 50% { transform: rotate(7deg); } }
    @keyframes ham-step { 50% { transform: translateY(-7px); } }
    @keyframes ham-zzz { from { opacity: 0; transform: translate(0, 8px); } 40% { opacity: 1; } to { opacity: 0; transform: translate(8px, -10px); } }
    @keyframes ham-bob { 50% { transform: translateY(-4px); } }
    @keyframes ham-hop { 40% { transform: translateY(-11px); } }
    @keyframes ham-tilt { 50% { transform: rotate(10deg); } }
    @keyframes ham-blink { 0%, 92%, 100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
    @keyframes ham-spark { 50% { transform: scale(.3); } }
    @keyframes ham-pop { from { opacity: 0; transform: translateY(6px) scale(.9); } }
    @keyframes ham-fall { to { transform: translateY(105vh) rotate(540deg); } }
    @media (prefers-reduced-motion: reduce) { #ham * { animation: none !important; } }
    @media print { #ham { display: none; } }`;

  const el = document.createElement('div');
  el.id = 'ham';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.mood = 'idle';
  el.innerHTML = `<div class="say"></div>
    <svg viewBox="0 0 104 104">
      <path class="spark" d="M8 14v14M1 21h14" stroke="#EF9F27" stroke-width="4" stroke-linecap="round"/>
      <path class="spark" d="M96 6v14M89 13h14" stroke="#D4537E" stroke-width="4" stroke-linecap="round"/>
      <text class="what" x="84" y="22" font-size="30" font-weight="700" fill="#378ADD">?</text>
      <text class="zzz" x="80" y="26" font-size="24" font-weight="700" fill="#7F77DD">z</text>
      <ellipse class="foot" cx="36" cy="96" rx="10" ry="6" fill="#F0997B" stroke="#993C1D" stroke-width="2.5"/>
      <ellipse class="foot" cx="68" cy="96" rx="10" ry="6" fill="#F0997B" stroke="#993C1D" stroke-width="2.5"/>
      <g class="body">
        <circle cx="28" cy="30" r="12" fill="#F0997B" stroke="#993C1D" stroke-width="3"/>
        <circle cx="76" cy="30" r="12" fill="#F0997B" stroke="#993C1D" stroke-width="3"/>
        <ellipse cx="52" cy="62" rx="36" ry="34" fill="#FAC775" stroke="#854F0B" stroke-width="3"/>
        <ellipse cx="52" cy="76" rx="24" ry="19" fill="#FAEEDA"/>
        <g class="face">
        <circle class="eye" cx="39" cy="53" r="5" fill="#412402"/>
        <circle class="eye" cx="65" cy="53" r="5" fill="#412402"/>
        <path class="joy" d="M33 55q6-9 12 0M59 55q6-9 12 0" fill="none" stroke="#412402" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="28" cy="66" r="6" fill="#F0997B"/>
        <circle cx="76" cy="66" r="6" fill="#F0997B"/>
        <path d="M49 61h6l-3 4z" fill="#412402" stroke="#412402" stroke-width="2" stroke-linejoin="round"/>
        <path class="smile" d="M52 65q-3 5-7 2M52 65q3 5 7 2" fill="none" stroke="#412402" stroke-width="2.5" stroke-linecap="round"/>
        <path class="frown" d="M45 71q7-6 14 0" fill="none" stroke="#412402" stroke-width="2.5" stroke-linecap="round"/>
        <path class="tear" d="M34 60q-5 8 0 10t0-10" fill="#85B7EB"/>
        <path class="nap" d="M33 53q6 6 12 0M59 53q6 6 12 0" fill="none" stroke="#412402" stroke-width="3" stroke-linecap="round"/>
        </g>
        <ellipse cx="41" cy="83" rx="6" ry="5" fill="#F5C4B3" stroke="#854F0B" stroke-width="2"/>
        <ellipse cx="63" cy="83" rx="6" ry="5" fill="#F5C4B3" stroke="#854F0B" stroke-width="2"/>
      </g>
    </svg>`;

  const bubble = el.querySelector('.say');
  const WIDE = 66, GAP = 6, SPEED = 45; // px sesaat
  let timer, stroll, x = null; // x = kedudukan dari kiri
  const maxX = () => Math.max(GAP, document.documentElement.clientWidth - WIDE - GAP);
  function place(to, seconds = 0) {
    x = Math.min(maxX(), Math.max(GAP, to));
    el.style.transition = seconds ? `left ${seconds}s linear` : 'none';
    el.style.left = `${x}px`;
    el.dataset.side = x + WIDE / 2 < document.documentElement.clientWidth / 2 ? 'left' : 'right';
  }
  // berhenti di mana dia sedang berdiri
  function halt() {
    clearTimeout(stroll);
    if (el.offsetWidth) place(el.getBoundingClientRect().left); // tersembunyi: kekalkan x
    el.dataset.act = 'sit';
  }
  const later = (ms, walk) => { stroll = setTimeout(wander, ms, walk); };
  function wander(walkNow) {
    if (el.hidden || calm()) return;
    el.dataset.act = 'sit';
    // kamera terbuka: duduk di bucu, jangan lalu depan butang snap
    if (document.body.classList.contains('camopen')) { place(maxX()); return later(2000); }
    if (document.hidden) return later(3000);
    const dice = walkNow ? 0 : Math.random(); // lepas rehat terus jalan, supaya nampak hidup
    if (dice < 0.6) {
      let to = GAP + Math.random() * (maxX() - GAP);
      if (Math.abs(to - x) < 80) to = x > maxX() / 2 ? GAP : maxX();
      const seconds = Math.abs(to - x) / SPEED;
      el.dataset.dir = to < x ? 'left' : 'right';
      el.dataset.act = 'walk';
      place(to, seconds);
      stroll = setTimeout(() => { el.dataset.act = 'sit'; later(1500 + Math.random() * 2500); }, seconds * 1000);
    } else if (dice < 0.72) {
      el.dataset.act = 'hop';
      later(2500);
    } else if (dice < 0.86) {
      el.dataset.act = 'sleep';
      later(7000 + Math.random() * 5000);
    } else later(2500);
  }
  function rest() {
    clearTimeout(timer);
    halt();
    el.dataset.mood = 'idle';
    bubble.textContent = '';
    el.hidden = off() || !stays();
    if (document.body.classList.contains('camopen')) place(maxX());
    if (!el.hidden) later(2000, true);
  }
  function say(mood, text = '', ms = 0) {
    if (off() || mood === 'idle') return rest();
    clearTimeout(timer);
    el.hidden = false;
    halt();
    el.dataset.mood = mood;
    bubble.textContent = text;
    if (ms) timer = setTimeout(rest, ms);
  }
  function confetti() {
    if (off() || calm()) return;
    const colors = ['#EF9F27', '#D4537E', '#378ADD', '#1D9E75', '#7F77DD'];
    for (let i = 0; i < 40; i++) {
      const bit = document.createElement('i');
      bit.className = 'ham-bit';
      bit.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.6}s`;
      document.body.append(bit);
      setTimeout(() => bit.remove(), 2600);
    }
  }

  document.head.append(style);
  document.body.append(el);
  place(maxX()); // mula di bucu kanan
  window.mascot = { say, confetti, refresh: rest };
  addEventListener('resize', () => { if (x !== null) { halt(); place(x); if (el.dataset.mood === 'idle') later(1500); } });
  new MutationObserver(() => {
    if (document.body.classList.contains('camopen') && !el.hidden) { halt(); place(maxX()); if (el.dataset.mood === 'idle') later(2000); }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // checklist baru ditandatangani OK (page dimuat semula selepas sign, jadi dipesan dulu)
  let party = false;
  try { party = sessionStorage.getItem('ft_party') === '1'; sessionStorage.removeItem('ft_party'); } catch {}
  rest();
  if (party) { say('happy', 'Checklist done, all OK!', 4000); confetti(); }
  else if (stays()) say('happy', 'Hi!', 2000);
})();
