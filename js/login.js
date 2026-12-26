// La muestra de la entrada: un ticket de ejemplo que se va leyendo solo.
import { $, el, whole } from './dom.js';

const ITEMS = [['Leche entera 1 L', 1650], ['Yerba mate 1 kg', 4750], ['Queso cremoso', 6420], ['Pan lactal', 3900], ['Tomate', 2280]];
const STEP = 1100; // ms entre un renglón y el siguiente
const REST = 3; // pasos con el ticket completo antes de empezar de nuevo

let timer;

function draw(count) {
  const shown = ITEMS.slice(0, count);
  $('sample-rows').replaceChildren(...shown.map(([name, price], index) => {
    const row = el('div', undefined, `line${index === count - 1 ? ' enter-row' : ''}`);
    row.append(el('span', name), el('b', whole.format(price), 'num'));
    return row;
  }));
  $('sample-total').textContent = `$ ${whole.format(shown.reduce((sum, [, price]) => sum + price, 0))}`;
}

export function startSample() {
  stopSample();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    draw(ITEMS.length);
    return;
  }
  let step = 1;
  draw(step);
  timer = setInterval(() => {
    step = (step % (ITEMS.length + REST)) + 1;
    if (step <= ITEMS.length) draw(step);
  }, STEP);
}

export function stopSample() {
  clearInterval(timer);
}
