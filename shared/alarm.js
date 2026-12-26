import { icons } from './icons.js';

// 소리: 브라우저 안에서 직접 만든 비프음 (외부 파일 없음)
let ctx = null;
function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// 브라우저가 첫 터치 전엔 소리를 막을 수 있어서, 첫 터치 때 소리 장치를 깨워둠
window.addEventListener('pointerdown', () => audio(), { once: true, capture: true });

function tone(c, start, freq, dur) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(c.destination);
  o.start(start);
  o.stop(start + dur + 0.05);
}

export function beep(times = 1) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.05;
  for (let i = 0; i < times; i++) tone(c, t + i * 0.28, 1046, 0.2);
}

function chime() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.05;
  tone(c, t, 880, 0.25);
  tone(c, t + 0.3, 1175, 0.35);
}

function fully(fn) {
  try { if (window.fully) fn(window.fully); } catch { /* Fully 기능 없음 */ }
}

let overlay = null;
let loop = null;
let speakLoop = null;
let speakText = '약 먹을 시간이에요';

function ensureOverlay() {
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.className = 'alarm';
  overlay.innerHTML = `
      <div class="a-card">
      <div class="a-top">${icons.bell}<span>약 먹을 시간이에요</span></div>
      <div class="a-mid"><ul></ul></div>
      <div class="a-btns"><button class="a-later" type="button">10분 뒤 다시</button><button class="a-stop" type="button">먹었어요</button></div>
      </div>`;
  document.body.appendChild(overlay);
  return overlay;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 소리는 3번 울리고 멈춤 (팝업은 누를 때까지 그대로)
export const RINGS = 3;
let ringKey = '';
export const isAlarmOn = () => !!(overlay && overlay.classList.contains('open'));
export const isRinging = () => !!loop;

function silence() {
  clearInterval(loop);
  clearInterval(speakLoop);
  loop = speakLoop = null;
}

// items: [{ title, sub }], onTaken: 먹었어요(확인), onLater: 10분 뒤 다시
// opts: { title, primary, later, speak }
export function startAlarm(items, onTaken, onLater, opts = {}) {
  const el = ensureOverlay();
  el.querySelector('.a-top').lastChild.textContent = opts.title || '약 먹을 시간이에요';
  el.querySelector('.a-stop').textContent = opts.primary || '먹었어요';
  el.querySelector('.a-later').textContent = opts.later || '10분 뒤 다시';
  speakText = opts.speak || '약 먹을 시간이에요';
  el.querySelector('ul').innerHTML = items.map(i => `<li>${esc(i.title)}<small>${esc(i.sub || '')}</small></li>`).join('');
  el.querySelector('.a-stop').onclick = () => { stopAlarm(); onTaken && onTaken(); };
  el.querySelector('.a-later').onclick = () => { stopAlarm(); onLater && onLater(); };
  // 울리는 중에는 목록과 버튼 동작만 갱신하고 남은 횟수를 유지함.
  const key = items.map(i => i.title).join('|');
  const same = el.classList.contains('open') && key === ringKey;
  el.classList.add('open');
  ringKey = key;
  if (same || isRinging()) return;
  window.dispatchEvent(new Event('kp-alarm-open'));
  fully(f => f.turnScreenOn());
  chime();
  fully(f => f.textToSpeech(speakText, 'ko'));
  let n = 1;
  loop = setInterval(() => { chime(); if (++n >= RINGS) silence(); }, 1500);
}

export function stopAlarm() {
  silence();
  ringKey = '';
  if (overlay) overlay.classList.remove('open');
}
