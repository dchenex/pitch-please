// The big screen inside the TV app, where a remote takes the place of a mouse.
import { $ } from './common.js';

const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const IDLE = 6000;
const seen = (node) => node.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width > 0;
const stops = () => [...document.querySelectorAll('button:not(:disabled), input')].filter(seen);
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const first = () => ['play-next', 'open', 'again', 'toggle', 'wait', 'edit'].map($).find(seen);

/** The closest button that way. Being in line counts for more than being near. */
function toward(from, [dx, dy]) {
  const a = from.getBoundingClientRect();
  const far = (node) => {
    const b = node.getBoundingClientRect();
    const [ax, ay] = middle(a);
    const [bx, by] = middle(b);
    const ahead = dx ? (bx - ax) * dx : (by - ay) * dy;
    if (ahead < 4) return Infinity;
    const aside = dx ? Math.max(0, a.top - b.bottom, b.top - a.bottom) : Math.max(0, a.left - b.right, b.left - a.right);
    const off = dx ? Math.abs(by - ay) : Math.abs(bx - ax);
    return ahead + aside * 3 + off * .1;
  };
  const best = stops().filter((node) => node !== from).map((node) => [far(node), node]).sort((x, y) => x[0] - y[0])[0];
  return best && best[0] < Infinity ? best[1] : null;
}

export function start() {
  document.body.classList.add('tv');
  let last = Date.now();
  const current = () => (stops().includes(document.activeElement) ? document.activeElement : null);

  addEventListener('keydown', (event) => {
    last = Date.now();
    const way = KEYS[event.key];
    const now = current();
    if (!now && (way || event.key === 'Enter')) { event.preventDefault(); first()?.focus(); return; }
    if (!way) return;
    if (way[0] && now.tagName === 'INPUT') return; // moves through the letters
    event.preventDefault();
    const next = toward(now, way);
    if (!next && way[1] && seen($('w-list'))) $('w-list').scrollBy({ top: way[1] * 300, behavior: 'smooth' });
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  });

  setInterval(() => {
    for (const frame of document.querySelectorAll('iframe')) frame.tabIndex = -1;
    if (document.activeElement?.tagName === 'IFRAME') document.activeElement.blur(); // the remote would be stuck in the video
    const waiting = ['play-next', 'open', 'again'].map($).find(seen);
    if (waiting && !current()) waiting.focus();
    // No ring around a button while people sing.
    if (!waiting && Date.now() - last > IDLE && $('edit').getAttribute('aria-pressed') !== 'true') current()?.blur();
  }, 300);

  // The app opens the TV's keyboard only for a text field.
  for (const type of ['focusin', 'focusout']) addEventListener(type, () => window.PitchTV?.typing(type === 'focusin' && document.activeElement?.tagName === 'INPUT'));

  /** What the app calls for the remote's own buttons. */
  window.pitchTV = {
    play: () => { if (seen($('toggle'))) $('toggle').click(); else if (seen($('play-next'))) $('play-next').click(); },
    /** True when Back closed something, so the app stays open. */
    back: () => {
      if (seen($('again'))) { $('again').click(); return true; }
      const open = !$('pair').hidden ? $('phone') : $('edit').getAttribute('aria-pressed') === 'true' ? $('edit') : null;
      open?.click();
      return Boolean(open);
    }
  };
}
