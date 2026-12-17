import './styles.css';
import { App } from './app/app.js';
import { UI } from './ui/ui.js';

const canvas = document.getElementById('scene');
const loading = document.getElementById('loading');
const bar = loading.querySelector('.line i');
const status = loading.querySelector('small');

function fail(message) {
  status.textContent = 'Başlatılamadı';
  const p = document.createElement('p');
  p.className = 'err';
  p.textContent = message;
  loading.querySelector('.in').appendChild(p);
}

function supportsWebGL2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

async function boot() {
  if (!supportsWebGL2()) {
    fail('Tarayıcınız WebGL2 desteklemiyor. Güncel bir Chrome, Edge, Firefox ya da Safari ile deneyin; donanım hızlandırmanın açık olduğundan emin olun.');
    return;
  }
  const app = new App(canvas);
  let ui = null;
  try {
    await app.init((p, label) => {
      bar.style.width = `${Math.max(2, p * 100).toFixed(1)}%`;
      if (label) status.textContent = label;
    });
    ui = new UI(app);
  } catch (err) {
    console.error(err);
    fail('Veri yüklenirken bir sorun oluştu. Bağlantınızı kontrol edip sayfayı yenileyin.');
    return;
  }
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 1200);
  if (import.meta.env.DEV) window.__app = app;
  window.__ui = ui;
}

boot();
