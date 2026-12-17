import { setFrame } from '../core/framing.js';
import { ICON } from './icons.js';
import { NODES, GLOSSARY, DATA_SOURCES, nodeForRegion } from '../data/anatomy.js';
import { PROCESSES, PORTS } from '../data/processes.js';
import { LOBE_LEGEND, FUNCTION } from '../app/palettes.js';
import { CELL_PARTS } from '../app/cell.js';
import { PROTOTYPES } from '../neurons/morphology.js';
import { TYPE_COLORS } from '../neurons/field.js';

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fold = (s) => s.toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c]).normalize('NFD').replace(/[̀-ͯ]/g, '');
const sideWord = (s) => (s === 'L' ? 'Sol' : s === 'R' ? 'Sağ' : '');

const LADDER = [
  { name: 'Beyin', d: 330 }, { name: 'Lob', d: 140 }, { name: 'Kıvrım', d: 55 }, { name: 'Doku', d: 12 }, { name: 'Nöron', d: 1.4 }, { name: 'Sinaps', d: 0.03 },
];
const LMAX = Math.log(700), LMIN = Math.log(0.01);

export class UI {
  constructor(app) {
    this.app = app;
    this.flyout = null;
    this.tab = 'ozet';
    this.toastTimer = 0;
    this.hinted = new Set();
    this.build();
    this.bind();
    this.updateFrame();
    const observer = new ResizeObserver(() => this.updateFrame(true));
    for (const el of [app.canvas, this.fly, this.info, this.crumbs, this.cellcard, this.player]) observer.observe(el);
  }

  updateFrame(refit = false) {
    const { engine, selection, cell } = this.app;
    const { w, h } = engine.viewport;
    const compact = w <= 760;
    if (compact && this.flyout && selection && refit) {
      this.openFlyout(null);
      return;
    }
    const bounds = {};
    const shown = el => !el.classList.contains('hidden') && el.offsetHeight > 0;
    if (!this.hud.classList.contains('bare') && (selection || cell.active)) {
      // Layout dimensions exclude the slide-in transforms, even on the first frame.
      bounds.top = Math.max(this.top.offsetTop + this.top.offsetHeight, this.crumbs.offsetTop + this.crumbs.offsetHeight) + 6;
      bounds.bottom = h - 12;
      if (!compact) {
        bounds.left = this.rail.offsetLeft + this.rail.offsetWidth + 6;
        if (shown(this.fly)) bounds.left = this.fly.offsetLeft + this.fly.offsetWidth + 8;
        for (const panel of [this.info, this.cellcard]) if (shown(panel)) bounds.right = panel.offsetLeft - 8;
      }
      for (const panel of compact ? [this.info, this.cellcard, this.player, this.fly] : [this.player]) {
        if (shown(panel)) bounds.bottom = Math.min(bounds.bottom, panel.offsetTop - 8);
      }
    }
    const before = engine.frame;
    const next = engine.frame = setFrame(engine.camera, engine.viewport, bounds);
    if (!refit || (before?.width === next.width && before?.height === next.height && before?.pixels === next.pixels)) return;
    if (selection?.framed) this.app.focus(selection.node, selection.side, true);
    if (cell.active && !cell.manual) cell.frameSubject(true);
  }

  // ---------------------------------------------------------------- markup helpers
  rich(text, side) {
    let s = esc(text);
    s = s.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, (_, id, label) => `<a data-node="${id}" data-side="${NODES[id]?.sided ? side || '' : ''}">${label}</a>`);
    s = s.replace(/\[\[([^\]]+)\]\]/g, (_, id) => `<a data-node="${id}" data-side="${NODES[id]?.sided ? side || '' : ''}">${esc(NODES[id]?.name || id)}</a>`);
    s = s.replace(/\{\{([^}]+)\}\}/g, (_, t) => `<dfn data-term="${t}">${t}</dfn>`);
    return s;
  }

  nodeTitle(node, side) {
    const n = NODES[node];
    if (!n) return node;
    return n.name;
  }

  // ---------------------------------------------------------------- DOM
  build() {
    const hud = h(`<div class="hud"></div>`);
    this.hud = hud;
    document.body.appendChild(hud);
    hud.appendChild(h(`<div class="brand"><h1>Beyin<em>.</em></h1><small>İnsan beyni · 3B atlas</small></div>`));
    this.crumbs = hud.appendChild(h(`<nav class="crumbs" aria-label="Konum"></nav>`));
    this.top = hud.appendChild(h(`<div class="top-actions keep">
      <button class="search-btn" data-act="search" aria-label="Yapı ara">${ICON.search}<span>Yapı ara…</span><kbd>/</kbd></button>
      <button class="icon-btn" data-act="home" title="Başlangıç görünümü (R)" aria-label="Başlangıç görünümü">${ICON.home}</button>
      <button class="icon-btn" data-act="bare" title="Arayüzü gizle (H)" aria-label="Arayüzü gizle">${ICON.eye}</button>
      <button class="icon-btn" data-act="full" title="Tam ekran (F)" aria-label="Tam ekran">${ICON.full}</button>
      <button class="icon-btn" data-act="help" title="Kullanım (?)" aria-label="Kullanım">${ICON.help}</button>
    </div>`));
    if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) this.top.querySelector('[data-act=full]').remove();
    this.rail = hud.appendChild(h(`<aside class="rail" aria-label="Araçlar">
      <button data-fly="structures" aria-label="Yapılar">${ICON.tree}<span>Yapılar</span></button>
      <button data-fly="processes" aria-label="Süreçler">${ICON.pulse}<span>Süreçler</span></button>
      <button data-fly="view" aria-label="Görünüm">${ICON.layers}<span>Görünüm</span></button>
      <hr>
      <button data-act="separate" aria-label="Parçaları ayır">${ICON.split}<span>Ayır</span></button>
    </aside>`));
    this.fly = hud.appendChild(h(`<section class="panel flyout hidden" aria-live="polite"><div class="sheet-handle"></div><header><h2></h2><button class="close" aria-label="Kapat">${ICON.close}</button></header><div class="scroll"></div></section>`));
    this.info = hud.appendChild(h(`<section class="panel info hidden"><div class="sheet-handle"></div><div class="head"></div><div class="controls"></div><div class="tabs"></div><div class="scroll prose"></div></section>`));
    this.cellcard = hud.appendChild(h(`<section class="panel cellcard hidden"><div class="sheet-handle"></div><header><h2>Nöron</h2><button class="close" aria-label="Dokuya dön">${ICON.close}</button></header><div class="scroll"></div></section>`));
    this.player = hud.appendChild(h(`<section class="panel player hidden"></section>`));
    this.scale = hud.appendChild(h(`<div class="scalebar"><div class="lvl"></div><div class="bar"></div><div class="v"></div><div class="hint"></div></div>`));
    this.ladder = hud.appendChild(h(`<div class="ladder">${LADDER.map((s, i) => `<button data-i="${i}">${s.name}</button>`).join('')}<div class="thumb"></div></div>`));
    this.toastEl = hud.appendChild(h(`<div class="toast keep" role="status"></div>`));
    this.progress = hud.appendChild(h(`<div class="detail-progress keep" style="width:0;opacity:0"></div>`));
    this.searchEl = document.body.appendChild(h(`<div class="search hidden" role="dialog" aria-label="Yapı ara"><div class="box"><input type="search" placeholder="Bir yapı adı yazın: talamus, Broca, beyincik…" autocomplete="off" spellcheck="false"><ul></ul></div></div>`));
    this.helpEl = document.body.appendChild(h(`<div class="help hidden" role="dialog" aria-label="Kullanım"></div>`));
    this.termPop = document.body.appendChild(h(`<div class="term-pop" style="display:none"></div>`));
    this.portLabels = document.body.appendChild(h(`<div class="labels"></div>`));
    this.renderHelp();
  }

  bind() {
    const app = this.app;
    this.top.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const a = b.dataset.act;
      if (a === 'search') this.openSearch();
      if (a === 'home') app.resetView();
      if (a === 'full') this.toggleFullscreen();
      if (a === 'help') this.helpEl.classList.toggle('hidden');
      if (a === 'bare') this.setBare(!this.hud.classList.contains('bare'));
    });
    this.rail.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.fly) this.openFlyout(this.flyout === b.dataset.fly ? null : b.dataset.fly);
      if (b.dataset.act === 'separate') app.setSeparate();
    });
    this.fly.querySelector('.close').addEventListener('click', () => this.openFlyout(null));
    this.cellcard.querySelector('.close').addEventListener('click', () => { app.cell.close(); app.engine.controls.flyTo({ distance: 14 }); });
    for (const el of [this.info, this.fly, this.cellcard]) el.querySelector('.sheet-handle').addEventListener('click', () => el.classList.toggle('expanded'));
    this.ladder.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) app.zoomTo(LADDER[+b.dataset.i].d); });
    // links, chips and glossary terms anywhere in the HUD
    const onLink = (e) => {
      const a = e.target.closest('[data-node]');
      if (a) { e.preventDefault(); app.select(a.dataset.node, a.dataset.side || null); return true; }
      return false;
    };
    for (const el of [this.info, this.fly, this.crumbs, this.player]) el.addEventListener('click', onLink);
    document.addEventListener('pointerover', (e) => { const d = e.target.closest?.('dfn[data-term]'); if (d) this.showTerm(d); });
    document.addEventListener('pointerout', (e) => { if (e.target.closest?.('dfn[data-term]')) this.termPop.style.display = 'none'; });
    document.addEventListener('click', (e) => { const d = e.target.closest?.('dfn[data-term]'); if (d) this.showTerm(d, true); });
    this.searchEl.addEventListener('click', (e) => { if (e.target === this.searchEl) this.closeSearch(); });
    const input = this.searchEl.querySelector('input');
    input.addEventListener('input', () => this.renderSearch(input.value));
    input.addEventListener('keydown', (e) => this.searchKeys(e));
    this.searchEl.querySelector('ul').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-node]'); if (!b) return;
      this.closeSearch();
      app.select(b.dataset.node, b.dataset.side || null);
    });
    this.helpEl.addEventListener('click', (e) => { if (e.target === this.helpEl || e.target.closest('[data-close]')) this.helpEl.classList.add('hidden'); });
    window.addEventListener('keydown', (e) => this.keys(e));
    document.addEventListener('fullscreenchange', () => this.syncFull());
    document.addEventListener('webkitfullscreenchange', () => this.syncFull());

    app.addEventListener('select', () => {
      if (app.selection && this.flyout && window.innerWidth <= 760) this.openFlyout(null);
      this.renderInfo();
      this.renderCrumbs();
      if (this.flyout === 'structures') this.markTree();
      if (this.flyout === 'view') this.renderView();
      this.updateFrame();
    });
    app.addEventListener('isolate', () => this.renderInfo(true));
    app.addEventListener('settings', () => { if (this.flyout === 'view') this.renderView(); });
    app.addEventListener('separate', (e) => {
      this.rail.querySelector('[data-act=separate]').classList.toggle('on', e.detail);
      if (e.detail) this.toast('Parçaları parmağınızla ya da fareyle tutup sürükleyin. Birleştirmek için yeniden "Ayır"a dokunun.', 4200);
    });
    app.addEventListener('grab', (e) => { if (e.detail && !app.separate && !this.hinted.has('grab')) { this.hinted.add('grab'); this.toast('Parçayı tuttunuz. Bırakınca yumuşakça yerine döner; yakına bırakırsanız oturur.'); } });
    app.addEventListener('detail-loading', (e) => {
      const p = e.detail;
      this.progress.style.width = `${(p * 100).toFixed(1)}%`;
      this.progress.style.opacity = p >= 1 ? '0' : '1';
    });
    app.addEventListener('frame', (e) => this.frame(e.detail));
    app.signals.on((type) => { this.renderPlayer(type); this.updateFrame(true); });
    app.cell.on((type) => { this.renderCell(type); this.renderPlayer(type); this.updateFrame(); });
    this.renderCrumbs();
  }

  // ---------------------------------------------------------------- keyboard
  keys(e) {
    const app = this.app;
    if (e.target.matches?.('input')) return;
    const k = e.key;
    const c = app.engine.controls;
    if (k === '/' || (k.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.openSearch(); return; }
    if (k === 'Escape') {
      if (!this.helpEl.classList.contains('hidden')) return this.helpEl.classList.add('hidden');
      if (this.flyout) return this.openFlyout(null);
      if (app.cell.active) return this.cellcard.querySelector('.close').click();
      if (app.signals.process) return app.signals.stop();
      if (app.selection) return app.select(null);
      if (this.hud.classList.contains('bare')) return this.setBare(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = 0.12;
    switch (k) {
      case 'ArrowLeft': c.cancelMotion(); c.rotateBy(-step, 0); break;
      case 'ArrowRight': c.cancelMotion(); c.rotateBy(step, 0); break;
      case 'ArrowUp': c.cancelMotion(); c.rotateBy(0, step); break;
      case 'ArrowDown': c.cancelMotion(); c.rotateBy(0, -step); break;
      case '+': case '=': c.zoomAt(...app.engine.frame.ndc, -0.35); break;
      case '-': case '_': c.zoomAt(...app.engine.frame.ndc, 0.35); break;
      case 'r': case 'R': app.resetView(); break;
      case 'f': case 'F': this.toggleFullscreen(); break;
      case 'h': case 'H': this.setBare(!this.hud.classList.contains('bare')); break;
      case 'l': case 'L': app.toggle('labels'); this.toast(app.settings.labels ? 'Etiketler açık' : 'Etiketler kapalı'); break;
      case 'a': case 'A': app.toggle('activity'); this.toast(app.settings.activity ? 'Sinir etkinliği açık' : 'Sinir etkinliği kapalı'); break;
      case 'x': case 'X': app.toggle('xray'); break;
      case 'c': case 'C': { const m = ['natural', 'lobes', 'regions', 'function']; app.setColorMode(m[(m.indexOf(app.settings.colorMode) + 1) % m.length]); this.toast({ natural: 'Doğal doku', lobes: 'Loblara göre', regions: 'Bölgelere göre', function: 'İşleve göre' }[app.settings.colorMode]); break; }
      case 'e': case 'E': app.setSeparate(); break;
      case 'u': case 'U': app.goUp(); break;
      case ' ': if (app.cell.lesson) app.cell.toggle(); else if (app.signals.process) app.signals.toggle(); else return; break;
      case '?': this.helpEl.classList.toggle('hidden'); break;
      case '1': app.view('front'); break; case '2': app.view('back'); break; case '3': app.view('left'); break;
      case '4': app.view('right'); break; case '5': app.view('top'); break; case '6': app.view('bottom'); break;
      case 'q': case 'Q': { const qs = ['low', 'medium', 'high']; app.setQuality(qs[(qs.indexOf(app.settings.quality) + 1) % 3]); this.toast('Grafik kalitesi: ' + { low: 'Düşük', medium: 'Orta', high: 'Yüksek' }[app.settings.quality]); break; }
      default: return;
    }
    e.preventDefault();
  }

  // ---------------------------------------------------------------- general
  toast(text, ms = 2600) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  setBare(on) {
    this.hud.classList.toggle('bare', on);
    this.app.labels.enabled = !on;
    this.updateFrame(true);
    const b = this.top.querySelector('[data-act=bare]');
    b.innerHTML = on ? ICON.hide : ICON.eye;
    b.classList.toggle('on', on);
    for (const x of this.top.querySelectorAll('button:not([data-act=bare])')) x.style.display = on ? 'none' : '';
    if (on) this.toast('Arayüz gizlendi. Geri getirmek için göz simgesine dokunun.');
  }

  toggleFullscreen() {
    const d = document;
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else { const el = d.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' }); }
  }
  syncFull() {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    const b = this.top.querySelector('[data-act=full]');
    if (b) { b.innerHTML = on ? ICON.exitFull : ICON.full; b.classList.toggle('on', on); }
    setTimeout(() => this.app.engine.resize(), 60);
  }

  showTerm(el, sticky) {
    const t = el.dataset.term;
    const def = GLOSSARY[t] || GLOSSARY[t.toLocaleLowerCase('tr')];
    if (!def) return;
    this.termPop.innerHTML = `<b>${esc(t)}</b>${esc(def)}`;
    const r = el.getBoundingClientRect();
    this.termPop.style.display = 'block';
    const w = Math.min(280, window.innerWidth - 16);
    this.termPop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
    this.termPop.style.top = `${r.bottom + 8}px`;
    if (sticky) { clearTimeout(this.termTimer); this.termTimer = setTimeout(() => (this.termPop.style.display = 'none'), 4200); }
  }

  // ---------------------------------------------------------------- breadcrumbs
  chain(node) {
    const out = [];
    let cur = node;
    const seen = new Set();
    while (cur && NODES[cur] && !seen.has(cur)) { seen.add(cur); out.unshift(cur); cur = NODES[cur].parents?.[0]; }
    return out;
  }

  renderCrumbs() {
    const S = this.app.selection;
    if (!S) { this.crumbs.innerHTML = ''; return; }
    const chain = this.chain(S.node);
    this.crumbs.innerHTML = chain.map((n, i) => {
      const sided = NODES[n].sided || n === 'hemisfer';
      const label = n === 'hemisfer' && S.side ? `${sideWord(S.side)} yarım küre` : NODES[n].name;
      return `${i ? '<i>/</i>' : ''}<button data-node="${n}" data-side="${sided ? S.side || '' : ''}" class="${n === S.node ? 'cur' : ''}">${esc(label)}</button>`;
    }).join('');
    this.crumbs.scrollLeft = this.crumbs.scrollWidth;
  }

  // ---------------------------------------------------------------- flyouts
  openFlyout(name) {
    this.flyout = name;
    for (const b of this.rail.querySelectorAll('[data-fly]')) b.classList.toggle('on', b.dataset.fly === name);
    this.fly.classList.toggle('hidden', !name);
    document.body.classList.toggle('with-fly', !!name);
    if (!name) { this.updateFrame(true); return; }
    if (window.innerWidth <= 760 && this.app.selection) this.app.select(null, null, { fly: false });
    if (name === 'structures') this.renderTree();
    if (name === 'processes') this.renderProcesses();
    if (name === 'view') this.renderView();
    this.updateFrame(true);
  }

  renderTree() {
    this.fly.querySelector('h2').textContent = 'Yapılar';
    const sc = this.fly.querySelector('.scroll');
    const roots = ['beyin', 'beyinsapi', 'karincik', 'limbik', 'bazal', 'endokrin'];
    const item = (id, depth, seen) => {
      const n = NODES[id];
      if (!n || seen.has(id)) return '';
      const kids = (n.children || []).filter((c) => NODES[c]);
      const s2 = new Set(seen); s2.add(id);
      const sides = n.sided || id === 'hemisfer' ? `<span class="sides"><button data-node="${id}" data-side="L" title="Sol">Sol</button><button data-node="${id}" data-side="R" title="Sağ">Sağ</button></span>` : '';
      return `<li class="${depth < 1 ? 'open' : ''}" data-id="${id}"><div class="row">${kids.length ? `<button class="caret" aria-label="Aç/kapat">${ICON.caret}</button>` : '<span class="leafpad"></span>'}<button class="name" data-node="${id}" data-side="">${esc(n.name)}<small>${esc(n.latin)}</small></button>${sides}</div>${kids.length ? `<ul>${kids.map((k) => item(k, depth + 1, s2)).join('')}</ul>` : ''}</li>`;
    };
    sc.innerHTML = `<input class="filter" type="search" placeholder="Listede süz…"><div class="tree"><ul>${roots.map((r) => item(r, 0, new Set())).join('')}</ul></div>
      <div class="section-title">İşlevsel alanlar</div>
      <div class="chips">${[['precentral', 'Birincil motor'], ['postcentral', 'Dokunma'], ['pericalcarine', 'Görme (V1)'], ['transversetemporal', 'İşitme (A1)'], ['parsopercularis', 'Broca'], ['superiortemporal', 'Wernicke (yaklaşık)'], ['insula', 'İç beden duyusu'], ['hippocampus', 'Bellek']].map(([id, t]) => `<a class="chip" data-node="${id}" data-side="${NODES[id].sided ? 'L' : ''}">${t}</a>`).join('')}</div>`;
    sc.querySelector('.tree').addEventListener('click', (e) => {
      const c = e.target.closest('.caret');
      if (c) { c.closest('li').classList.toggle('open'); e.stopPropagation(); }
    });
    const f = sc.querySelector('.filter');
    f.addEventListener('input', () => {
      const q = fold(f.value.trim());
      for (const li of sc.querySelectorAll('.tree li')) {
        const n = NODES[li.dataset.id];
        const hit = !q || fold(n.name + ' ' + n.latin + ' ' + (n.alt || []).join(' ')).includes(q);
        li.style.display = hit || [...li.querySelectorAll('li')].some((x) => fold(NODES[x.dataset.id].name).includes(q)) ? '' : 'none';
        if (q) li.classList.add('open');
      }
    });
    this.markTree();
  }

  markTree() {
    const S = this.app.selection;
    for (const b of this.fly.querySelectorAll('.tree .name')) b.classList.toggle('cur', !!S && b.dataset.node === S.node);
  }

  renderProcesses() {
    this.fly.querySelector('h2').textContent = 'Süreçler';
    const sc = this.fly.querySelector('.scroll');
    const list = [...PROCESSES].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
    sc.innerHTML = `<p class="note" style="margin-top:4px">Bir süreci başlatınca kabuk saydamlaşır; sinyalin nereden çıkıp hangi yapılardan geçtiğini sırasıyla izleyebilirsiniz. Gösterim eğitim amaçlı bir canlandırmadır; hızlar yavaşlatılmış, bağlantılar sadeleştirilmiştir.</p>
      ${list.map((p) => `<button class="proc${p.featured ? ' featured' : ''}" data-proc="${p.id}">${p.featured ? '<span class="tag">Öne çıkan</span>' : ''}<b>${esc(p.name)}</b><p>${esc(p.summary)}</p><span class="go">${ICON.play}</span></button>`).join('')}
      <div class="section-title">Hücre düzeyi</div>
      <button class="proc" data-cell="1"><b>Bir nöronda sinyal iletimi</b><p>Motor korteksin içine inip bir piramidal nöronda aksiyon potansiyelini, miyelinli iletimi ve sinapsı izleyin.</p><span class="go">${ICON.cell}</span></button>`;
    sc.onclick = (e) => {
      const b = e.target.closest('[data-proc]');
      if (b) { this.app.cell.close(); this.app.select(null, null, { fly: false }); this.app.signals.start(b.dataset.proc); this.openFlyout(null); this.overviewForProcess(); return; }
      if (e.target.closest('[data-cell]')) { this.openFlyout(null); this.diveToCells(); }
    };
  }

  overviewForProcess() {
    // keep the whole brain clear of the player docked at the bottom
    const c = this.app.engine.controls;
    const mobile = this.app.engine.viewport.w <= 760;
    const d = this.app.homeDistance() * 1.08;
    c.flyTo({ target: c.target.clone().set(0, -d * (mobile ? 0.16 : 0.1), -14), distance: d, pitch: 0.12 });
  }

  diveToCells() {
    const app = this.app;
    if (app.signals.process) app.signals.stop();
    app.cell.close();
    app.select(null);
    const reg = app.brain.regionById.get('ctx.precentral.L');
    const p = app.regionWorld(reg.id, 'anchor');
    const part = app.brain.parts.get(app.partOfRegion(reg.index));
    const nrm = new (p.constructor)(...reg.normal).applyQuaternion(part.group.quaternion);
    const target = p.clone().addScaledVector(nrm, -1.3);
    const yaw = Math.atan2(nrm.x, nrm.z), pitch = Math.asin(Math.max(-0.95, Math.min(0.95, nrm.y)));
    this.toast('Motor korteksin içine iniliyor…', 2400);
    app.engine.controls.flyTo({
      target, distance: 1.6, yaw, pitch, duration: 2.4,
      onArrive: () => {
        // A canceled dive must never open a lesson on an unrelated camera flight.
        const cortex = app.brain.meshes.get('cortex.L').mesh;
        const visible = cortex.visible;
        cortex.visible = true;
        app.neurons.enabled = true;
        app.neurons.rebuild();
        const opened = app.cell.openNearest(0);
        cortex.visible = visible;
        app.applyToggles();
        if (opened) app.cell.startLesson();
        else this.toast('Bu konumda nöron bulunamadı. Yeniden deneyin.');
      },
    });
  }

  renderView() {
    const app = this.app;
    const s = { ...app.settings, peel: app.peeled };
    this.fly.querySelector('h2').textContent = 'Görünüm';
    const sc = this.fly.querySelector('.scroll');
    const seg = (key, opts) => `<div class="seg" data-seg="${key}">${opts.map(([v, t]) => `<button data-v="${v}" class="${s[key] === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const tog = (key, title, sub) => `<button class="toggle${s[key] ? ' on' : ''}" data-tog="${key}"><span class="t"><b>${title}</b><small>${sub}</small></span><span class="switch"></span></button>`;
    const legend = s.colorMode === 'lobes' ? `<div class="legend">${LOBE_LEGEND.map(([t, c]) => `<span><i style="background:rgb(${c.map((x) => x * 255).join(',')})"></i>${t}</span>`).join('')}</div>`
      : s.colorMode === 'function' ? `<div class="legend">${Object.values(FUNCTION).map((f) => `<span><i style="background:rgb(${f.color.map((x) => x * 255).join(',')})"></i>${f.label}</span>`).join('')}</div>`
      : s.colorMode === 'regions' ? `<p class="note">Her girus ve çekirdek ayrı renkte; renk tonları ait olduğu lobu izler. Kıvrımlar ve doku ayrıntısı korunur.</p>`
      : `<p class="note">Taze beyin dokusunun renkleri: kıvrım tepeleri açık pembe-bej, oluklar koyu ve damarlıdır.</p>`;
    sc.innerHTML = `
      <div class="section-title">Renklendirme</div>
      ${seg('colorMode', [['natural', 'Doğal'], ['lobes', 'Loblar'], ['regions', 'Bölgeler'], ['function', 'İşlev']])}
      ${legend}
      <div class="section-title">Katmanlar</div>
      ${tog('labels', 'Etiketler', 'Model dönerken yapıları izler (L)')}
      ${tog('activity', 'Sinir etkinliği', 'Bölgeden bölgeye yayılan temsilî sinyaller (A)')}
      ${tog('neurons', 'Nöronlar', 'Boz madde içindeki hücreler; yakınlaştırınca belirir')}
      ${tog('vessels', 'Yüzey damarları', 'Pia üzerindeki arter ve venler (temsilî)')}
      ${tog('xray', 'Saydam kabuk', 'Korteksi camlaştırıp derin yapıları gösterir (X)')}
      ${tog('peel', 'Boz maddeyi soy', 'Korteksi kaldırıp altındaki ak maddeyi gösterir')}
      <div class="section-title">Bakış açısı</div>
      <div class="views">${[['front', 'Önden'], ['back', 'Arkadan'], ['left', 'Soldan'], ['right', 'Sağdan'], ['top', 'Üstten'], ['bottom', 'Alttan']].map(([v, t]) => `<button data-view="${v}">${t}</button>`).join('')}</div>
      <div class="section-title">Grafik kalitesi</div>
      ${seg('quality', [['low', 'Düşük'], ['medium', 'Orta'], ['high', 'Yüksek']])}
      <p class="note">${{ low: 'Hafif model, daha az nöron, ışıma efektleri kapalı. Nöronlar yakınlaştırınca belirir.', medium: 'Tam çözünürlüklü korteks, dengeli nöron yoğunluğu ve ışıma.', high: 'En yüksek yüzey ayrıntısı, en yoğun nöron ağı; nöronlar her ölçekte görünür.' }[s.quality]} Tercih bu cihazda hatırlanır.</p>
      <div class="perf"></div>`;
    sc.onclick = (e) => {
      const sb = e.target.closest('[data-seg] button');
      if (sb) { const key = sb.parentElement.dataset.seg; if (key === 'colorMode') app.setColorMode(sb.dataset.v); else app.setQuality(sb.dataset.v); this.renderView(); return; }
      const t = e.target.closest('[data-tog]');
      if (t) { app.toggle(t.dataset.tog); this.renderView(); return; }
      const v = e.target.closest('[data-view]');
      if (v) app.view(v.dataset.view);
    };
  }

  // ---------------------------------------------------------------- info panel
  renderInfo(keepTab) {
    const app = this.app;
    const S = app.selection;
    document.body.classList.toggle('with-info', !!S);
    this.info.classList.toggle('hidden', !S);
    if (!S) return;
    if (!keepTab) this.tab = 'ozet';
    const n = NODES[S.node];
    const src = DATA_SOURCES[n.data] || DATA_SOURCES.group;
    const real = ['fs', 'massp', 'cb', 'ho', 'bp3d', 'derived'].includes(n.data);
    const head = this.info.querySelector('.head');
    const title = S.node === 'hemisfer' && S.side ? `${sideWord(S.side)} yarım küre` : n.name;
    head.innerHTML = `<div class="kicker">${S.side && (n.sided || S.node === 'hemisfer') ? `<span class="badge side">${sideWord(S.side)}</span>` : ''}<span class="badge ${real ? 'real' : n.data === 'schema' ? 'schema' : ''}" title="${esc(src.detail)}">${esc(src.label)}</span></div>
      <h2>${esc(title)}</h2><div class="latin">${esc(n.latin)}</div>${n.alt?.length ? `<div class="alt">${esc(n.alt.join(' · '))}</div>` : ''}
      ${n.parents?.length ? `<button class="close up" title="Üst yapı (U)" aria-label="Üst yapı">${ICON.up}</button>` : ''}<button class="close" aria-label="Kapat">${ICON.close}</button>`;
    head.querySelector('.close:not(.up)').onclick = () => app.select(null);
    const up = head.querySelector('.up'); if (up) up.onclick = () => app.goUp();
    const ctl = this.info.querySelector('.controls');
    ctl.innerHTML = `<div class="seg" role="group" aria-label="Görünüm">${[['context', 'Bütün beyinde'], ['neighbors', 'Komşularıyla'], ['alone', 'Tek başına']].map(([v, t]) => `<button data-iso="${v}" class="${app.isolate === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    ctl.onclick = (e) => { const b = e.target.closest('[data-iso]'); if (b) app.setIsolate(b.dataset.iso); };
    const tabs = this.info.querySelector('.tabs');
    tabs.innerHTML = [['ozet', 'Özet'], ['islev', 'Görevleri'], ['baglanti', 'Bağlantılar'], ['ayrinti', 'Derinlemesine']].map(([k, t]) => `<button data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${t}</button>`).join('');
    tabs.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { this.tab = b.dataset.tab; this.renderInfo(true); } };
    const body = this.info.querySelector('.scroll');
    const side = S.side;
    const R = (t) => this.rich(t, side);
    const chip = (id, sd) => `<a class="chip" data-node="${id}" data-side="${NODES[id]?.sided ? sd || '' : ''}">${esc((NODES[id]?.sided && sd ? sideWord(sd).toLowerCase() + ' ' : '') + (NODES[id]?.name || id))}</a>`;
    let html = '';
    if (this.tab === 'ozet') {
      html += `<p>${R(n.summary)}</p><h4>Konumu</h4><p>${R(n.location)}</p>`;
      const parents = [...(n.parents || []), ...(n.also || [])].filter((p) => NODES[p]);
      if (parents.length) html += `<h4>Ait olduğu bölümler</h4><div class="chips">${parents.map((p) => chip(p, side)).join('')}</div>`;
      if (n.children?.length) html += `<h4>Alt yapılar</h4><div class="chips">${n.children.filter((c) => NODES[c]).map((c) => chip(c, side)).join('')}</div>`;
      const nb = this.neighborNodes(S);
      if (nb.length) html += `<h4>Komşu yapılar</h4><div class="chips">${nb.slice(0, 12).map(([id, sd]) => chip(id, sd)).join('')}</div>`;
    } else if (this.tab === 'islev') {
      html += `<h4>Temel görevleri</h4><ul>${(n.functions || []).map((f) => `<li>${R(f)}</li>`).join('')}</ul>`;
      if (n.daily) html += `<h4>Günlük hayatta</h4><p class="daily">${R(n.daily)}</p>`;
      if (n.fn && FUNCTION[n.fn]) html += `<h4>İşlevsel sınıf</h4><p>${FUNCTION[n.fn].label}</p>`;
    } else if (this.tab === 'baglanti') {
      html += `<h4>Bilgiyi nereden alır</h4><p>${R(n.inputs)}</p><h4>Nasıl işler</h4><p>${R(n.processing)}</p><h4>Nereye iletir</h4><p>${R(n.outputs)}</p><h4>Birlikte çalıştığı sistemler</h4><p>${R(n.cooperation)}</p>`;
      const procs = PROCESSES.filter((p) => p.stages.some((st) => st.active.some((a) => a.split(':')[0] === S.node) || st.chains.some((c) => c.some((x) => x.split(':')[0] === S.node))));
      if (procs.length) html += `<h4>Rol aldığı süreçler</h4><div class="chips">${procs.map((p) => `<a class="chip" data-proc="${p.id}">${esc(p.name)}</a>`).join('')}</div>`;
    } else {
      html += `<p>${R(n.detail)}</p>`;
      const terms = new Set();
      for (const f of ['summary', 'location', 'functions', 'daily', 'inputs', 'processing', 'outputs', 'cooperation', 'detail']) {
        const v = Array.isArray(n[f]) ? n[f].join(' ') : n[f] || '';
        for (const m of v.matchAll(/\{\{([^}]+)\}\}/g)) terms.add(m[1]);
      }
      if (terms.size) html += `<h4>Terimler</h4><ul>${[...terms].map((t) => `<li><b>${esc(t)}:</b> ${esc(GLOSSARY[t] || '')}</li>`).join('')}</ul>`;
    }
    html += `<div class="src"><b>Model verisi:</b> ${esc(src.detail)}.</div>`;
    body.innerHTML = html;
    body.onclick = (e) => { const p = e.target.closest('[data-proc]'); if (p) { app.select(null, null, { fly: false }); app.signals.start(p.dataset.proc); this.overviewForProcess(); } };
    body.scrollTop = 0;
  }

  neighborNodes(S) {
    const app = this.app;
    const out = new Map();
    for (const r of S.regions) for (const id of app.brain.regions[r - 1].neighbors || []) {
      const reg = app.brain.regionById.get(id);
      if (!reg || S.regions.has(reg.index)) continue;
      const nd = nodeForRegion(id);
      if (!NODES[nd] || nd === S.node || nd === 'hemisfer') continue;
      const key = nd + '|' + (NODES[nd].sided ? reg.side || '' : '');
      out.set(key, [nd, NODES[nd].sided ? reg.side : null]);
    }
    return [...out.values()];
  }

  // ---------------------------------------------------------------- search
  openSearch() {
    this.searchEl.classList.remove('hidden');
    const input = this.searchEl.querySelector('input');
    input.value = '';
    this.renderSearch('');
    setTimeout(() => input.focus(), 10);
  }
  closeSearch() { this.searchEl.classList.add('hidden'); }

  renderSearch(q) {
    const f = fold(q.trim());
    const results = [];
    for (const [id, n] of Object.entries(NODES)) {
      const hay = [n.name, n.latin, ...(n.alt || [])];
      let score = 0;
      if (!f) score = n.children ? 0 : 1;
      else for (const t of hay) {
        const ft = fold(t);
        if (ft === f) score = Math.max(score, 100);
        else if (ft.startsWith(f)) score = Math.max(score, 60);
        else if (ft.split(/[\s(),\/-]+/).some((w) => w.startsWith(f))) score = Math.max(score, 40);
        else if (ft.includes(f)) score = Math.max(score, 20);
      }
      if (!score) continue;
      if (n.sided || id === 'hemisfer') {
        results.push({ id, side: 'L', score: score + 0.2, n });
        results.push({ id, side: 'R', score, n });
      } else results.push({ id, side: '', score, n });
    }
    results.sort((a, b) => b.score - a.score || a.n.name.localeCompare(b.n.name, 'tr'));
    const list = results.slice(0, f ? 30 : 16);
    this.searchSel = 0;
    const ul = this.searchEl.querySelector('ul');
    ul.innerHTML = list.length ? list.map((r, i) => `<li><button data-node="${r.id}" data-side="${r.side}" class="${i === 0 ? 'on' : ''}"><b>${esc((r.side ? sideWord(r.side) + ' ' : '') + (r.id === 'hemisfer' ? 'yarım küre' : r.n.name))}</b><i>${esc(r.n.latin)}</i><small>${esc(NODES[r.n.parents?.[0]]?.name || '')}</small></button></li>`).join('') : `<div class="empty">Sonuç yok. Türkçe ya da Latince ad deneyin.</div>`;
  }

  searchKeys(e) {
    const items = [...this.searchEl.querySelectorAll('li button')];
    if (e.key === 'Escape') { this.closeSearch(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.searchSel = Math.max(0, Math.min(items.length - 1, this.searchSel + (e.key === 'ArrowDown' ? 1 : -1)));
      items.forEach((b, i) => b.classList.toggle('on', i === this.searchSel));
      items[this.searchSel]?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && items[this.searchSel]) { const b = items[this.searchSel]; this.closeSearch(); this.app.select(b.dataset.node, b.dataset.side || null); }
  }

  // ---------------------------------------------------------------- player (process or cell lesson)
  source() {
    if (this.app.cell.lesson) return this.app.cell;
    if (this.app.signals.process) return this.app.signals;
    return null;
  }

  renderPlayer() {
    const src = this.source();
    this.player.classList.toggle('hidden', !src);
    document.body.classList.toggle('with-player', !!src);
    if (!src) { this.portLabels.innerHTML = ''; return; }
    const P = src === this.app.cell ? src.lesson : src.process;
    const st = P.def.stages[P.stage];
    const speeds = [0.25, 0.5, 1, 1.5];
    this.player.innerHTML = `<div class="top"><span class="kick">${P.stage + 1} / ${P.def.stages.length}</span><span class="pname">${esc(P.def.name)}</span><button class="close" data-p="close" aria-label="Süreci kapat">${ICON.close}</button></div>
      <h3>${esc(st.title)}</h3><p>${esc(st.text)}</p>
      ${src === this.app.cell ? '<div class="volt"><span>Zar potansiyeli</span><div class="track"><i></i><u style="left:22.2%"></u></div><span class="mv">−70 mV</span></div>' : ''}
      <div class="bar">${P.def.stages.map((s, i) => `<button data-p="goto" data-i="${i}" class="${i < P.stage ? 'done' : ''}" aria-label="${esc(s.title)}">${i === P.stage ? '<i></i>' : ''}</button>`).join('')}</div>
      <div class="ctl">
        <button class="icon-btn" data-p="restart" title="Baştan oynat" aria-label="Baştan oynat">${ICON.restart}</button>
        <button class="icon-btn" data-p="prev" title="Önceki aşama" aria-label="Önceki aşama">${ICON.prev}</button>
        <button class="icon-btn main" data-p="toggle" title="Oynat / duraklat (boşluk)" aria-label="Oynat ya da duraklat">${P.playing ? ICON.pause : ICON.play}</button>
        <button class="icon-btn" data-p="next" title="Sonraki aşama" aria-label="Sonraki aşama">${ICON.next}</button>
        <span class="spacer"></span>
        <div class="speed">${speeds.map((s) => `<button data-p="speed" data-s="${s}" class="${P.speed === s ? 'on' : ''}">${s}×</button>`).join('')}</div>
      </div>
      <div class="disclaimer">Eğitim amaçlı canlandırma: hızlar ve bağlantılar sadeleştirilmiştir; gerçek bir ölçüm değildir.</div>`;
    this.player.onclick = (e) => {
      const b = e.target.closest('[data-p]'); if (!b) return;
      const a = b.dataset.p;
      if (a === 'close') src.stop();
      if (a === 'toggle') src.toggle();
      if (a === 'prev') src.step(-1);
      if (a === 'next') src.step(1);
      if (a === 'restart') src.restart();
      if (a === 'goto') src.goto(+b.dataset.i);
      if (a === 'speed') src.setSpeed(+b.dataset.s);
      this.renderPlayer();
    };
  }

  // ---------------------------------------------------------------- cell card
  renderCell(type) {
    const cell = this.app.cell;
    const on = !!cell.active;
    this.cellcard.classList.toggle('hidden', !on);
    document.body.classList.toggle('with-info', on || !!this.app.selection);
    if (!on || type === 'lesson') return;
    const proto = cell.active.proto;
    const color = TYPE_COLORS[proto.type].map((x) => Math.round(x * 255)).join(',');
    this.cellcard.querySelector('h2').innerHTML = `<span style="color:rgb(${color})">●</span> ${esc(proto.name)}`;
    const keys = Object.keys(cell.anchors);
    const desc = { 0: 'Korteksin başlıca uyarıcı (glutamaterjik) hücresi. Üçgen gövdesi, yüzeye uzanan apikal dendriti ve derine inen aksonuyla tanınır.', 1: 'IV. katmanda talamustan gelen duyusal girdiyi alan küçük, dikenli, uyarıcı hücre.', 2: 'Komşu nöronların gövdesini sepet gibi saran aksonlarıyla GABA salgılayan baskılayıcı internöron.', 3: 'Beyincik korteksinin tek çıkış hücresi; yelpaze biçimli dev dendrit ağacı tek bir düzlemde yayılır.', 4: 'Beyinciğin en küçük ve en çok sayıdaki hücresi; aksonu T biçiminde ayrılarak paralel lif oluşturur.', 5: 'Derin çekirdeklerde ve beyin sapında bulunan, uzun dendritli çok kutuplu nöron.' }[proto.type];
    this.cellcard.querySelector('.scroll').innerHTML = `<p class="note" style="color:var(--muted);font-size:13px">${esc(desc)}</p>
      <div class="partlist">${keys.map((k) => `<div><b>${esc(CELL_PARTS[k]?.name || k)}</b><small>${esc(CELL_PARTS[k]?.text || '')}</small></div>`).join('')}</div>
      <div class="row-btns"><button class="btn primary" data-c="lesson">${ICON.play} Sinyal iletimini izle</button></div>
      <p class="note">Hücre biçimi, ders kitaplarındaki morfolojiye göre yordamsal olarak üretilmiştir; belirli bir beynin mikroskop kaydı değildir. Boyutlar gerçeğe yakındır, sinaps ayrıntısı büyütülmüştür.</p>`;
    this.cellcard.querySelector('[data-c=lesson]').onclick = () => cell.startLesson();
  }

  // ---------------------------------------------------------------- help
  renderHelp() {
    this.helpEl.innerHTML = `<div class="box"><h2>Nasıl kullanılır</h2>
      <p class="lead">Beyni serbestçe döndürün, bir bölgeye dokunarak seçin ve dokunun içine doğru yakınlaştırın: önce kıvrımlar, sonra boz maddenin içindeki nöronlar, en sonda tek bir hücre ve sinaps görünür.</p>
      <div class="grid">
        <div class="g">${ICON.rotate}<b>Döndür</b><small>Tek parmakla ya da farenin sol tuşuyla sürükleyin. Ok tuşları da çalışır.</small></div>
        <div class="g">${ICON.pinch}<b>Yakınlaştır</b><small>İki parmakla açın/kapatın, fare tekerleğini çevirin veya + / − tuşlarına basın. Yakınlaşma imlecin olduğu noktaya doğru yapılır.</small></div>
        <div class="g">${ICON.pan}<b>Kaydır</b><small>İki parmakla sürükleyin, farenin sağ tuşuyla ya da Shift ile sürükleyin.</small></div>
        <div class="g">${ICON.tap}<b>Seç</b><small>Bir bölgeye dokunun. Aynı bölgeye tekrar dokunmak bir üst yapıyı seçer. Çift dokunuş o noktaya yaklaşır.</small></div>
        <div class="g">${ICON.hold}<b>Tut ve taşı</b><small>Bir parçaya basılı tutun ya da "Ayır" modunda doğrudan sürükleyin. Doku yumuşakça esner ve bırakınca toparlanır.</small></div>
        <div class="g">${ICON.zoomcell}<b>Hücre düzeyi</b><small>Korteksin içine kadar yakınlaşın; bir nörona dokunarak parçalarını ve sinyal iletimini inceleyin.</small></div>
      </div>
      <table>
        <tr><td><kbd>/</kbd></td><td>Yapı ara</td></tr>
        <tr><td><kbd>1</kbd>–<kbd>6</kbd></td><td>Önden, arkadan, soldan, sağdan, üstten, alttan bak</td></tr>
        <tr><td><kbd>R</kbd></td><td>Başlangıç görünümüne dön</td></tr>
        <tr><td><kbd>U</kbd></td><td>Seçimde bir üst yapıya çık</td></tr>
        <tr><td><kbd>C</kbd></td><td>Renklendirme modunu değiştir</td></tr>
        <tr><td><kbd>L</kbd> <kbd>A</kbd> <kbd>X</kbd></td><td>Etiketler, sinir etkinliği, saydam kabuk</td></tr>
        <tr><td><kbd>E</kbd></td><td>Parçaları ayır / birleştir</td></tr>
        <tr><td><kbd>Boşluk</kbd></td><td>Süreci oynat / duraklat</td></tr>
        <tr><td><kbd>Q</kbd></td><td>Grafik kalitesi</td></tr>
        <tr><td><kbd>F</kbd> <kbd>H</kbd></td><td>Tam ekran, arayüzü gizle</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Paneli kapat, seçimi kaldır</td></tr>
      </table>
      <p class="fine"><b>Veriler.</b> Korteks: FreeSurfer fsaverage yüzeyi ve Desikan-Killiany atlası (TemplateFlow). Derin yapılar: MASSP 2.0 atlası (CC BY 4.0). Beyincik: Diedrichsen lobül atlası (CC BY 4.0). Beyin sapı: Harvard-Oxford atlası (CC BY-SA 4.0). Hipotalamus, epifiz ve hipofiz: BodyParts3D (CC BY 4.0), yaklaşık hizalı. Kıvrım keskinleştirme, folia, damarlar, nöronlar, sinyaller ve beyin su kemeri temsilîdir; her yapının paneli veri kaynağını gösterir. Ayrıntılar: <a href="./credits.html" target="_blank" rel="noopener">kaynaklar ve lisanslar</a>.<br>Bu uygulama eğitim amaçlıdır; tanı veya tedavi için kullanılamaz.</p>
      <div class="row-btns"><button class="btn block" data-close>Kapat</button></div></div>`;
  }

  // ---------------------------------------------------------------- per frame HUD
  frame({ D }) {
    const app = this.app;
    const cam = app.engine.camera;
    const vh = app.engine.viewport.h;
    const worldH = 2 * D * Math.tan((cam.fov * Math.PI) / 360);
    const pxPerMm = vh / worldH;
    let best = 1;
    for (const e of [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3]) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v * pxPerMm <= 130) best = v; }
    const w = best * pxPerMm;
    const bar = this.scale.querySelector('.bar');
    bar.style.width = `${w.toFixed(0)}px`;
    const fmt = best >= 1 ? `${best} mm` : best >= 0.001 ? `${+(best * 1000).toPrecision(3)} µm` : `${+(best * 1e6).toPrecision(3)} nm`;
    const lvl = D > 220 ? 'Bütün beyin' : D > 90 ? 'Loblar' : D > 12 ? 'Kıvrımlar' : D > 4 ? 'Korteks dokusu' : D > 0.9 ? 'Nöron ağı' : D > 0.05 ? 'Tek nöron' : 'Sinaps';
    const hint = D > 220 ? 'Bir bölgeye dokunun ya da yakınlaştırın.' : D > 90 ? 'Yaklaştıkça girusların adları görünür.' : D > 12 ? 'Daha da yaklaşın: boz madde açılır ve içindeki nöronlar belirir.' : D > 4 ? 'Nöronlar korteksin kendi katmanlarında, yüzeye dik dizilir. Gösterilen hücreler gerçek yoğunluğun küçük bir örneğidir.' : D > 0.9 ? 'Bir nörona dokunarak inceleyin.' : '';
    const v = this.scale.querySelector('.v'), l = this.scale.querySelector('.lvl'), hi = this.scale.querySelector('.hint');
    if (v.textContent !== fmt) v.textContent = fmt;
    if (l.textContent !== lvl) l.textContent = lvl;
    if (hi.textContent !== hint) hi.textContent = hint;
    // ladder
    const t = (LMAX - Math.log(Math.max(0.01, Math.min(700, D)))) / (LMAX - LMIN);
    const lh = this.ladder.clientHeight;
    this.ladder.querySelector('.thumb').style.top = `${(8 + t * (lh - 16)).toFixed(1)}px`;
    let cur = 0;
    LADDER.forEach((s, i) => { if (D <= s.d * 1.6) cur = i; });
    this.ladder.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === cur));
    // first-time hint when the tissue opens
    if (D < 9 && !this.hinted.has('tissue') && app.settings.neurons) { this.hinted.add('tissue'); this.toast('Boz madde saydamlaştı: korteksin içindeki nöronlar görünüyor.', 3400); }
    // live voltage readout (cell lesson)
    const L = app.cell.lesson;
    if (L && L.voltage !== undefined) {
      const i = this.player.querySelector('.volt .track i'), mv = this.player.querySelector('.volt .mv');
      if (i) { i.style.width = `${((L.voltage + 80) / 115 * 100).toFixed(1)}%`; mv.textContent = `${L.voltage > 0 ? '+' : '−'}${Math.abs(Math.round(L.voltage))} mV`; }
    }
    // progress within the current stage
    const src = this.source();
    if (src) {
      const P = src === app.cell ? src.lesson : src.process;
      const bi = this.player.querySelector('.bar i');
      if (bi && P) bi.style.width = `${Math.min(100, (P.t / P.def.stages[P.stage].d) * 100).toFixed(1)}%`;
    }
    // organ ports during a process
    if (app.signals.process && app.settings.labels) {
      const ports = app.signals.activePorts();
      let html = '';
      for (const p of ports) {
        const v3 = p.pos.clone().project(cam);
        if (v3.z > 1) continue;
        const x = (v3.x * 0.5 + 0.5) * app.engine.viewport.w, y = (-v3.y * 0.5 + 0.5) * vh;
        html += `<div class="label port" style="transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px)"><i style="width:18px;transform:rotate(-0.9rad)"></i><b style="transform:translate(12px,-28px)">${esc(p.label)}</b></div>`;
      }
      if (this._portsHtml !== html) { this.portLabels.innerHTML = html; this._portsHtml = html; }
    } else if (this._portsHtml) { this.portLabels.innerHTML = ''; this._portsHtml = ''; }
    // perf readout in view panel
    if (this.flyout === 'view') {
      const perf = this.fly.querySelector('.perf');
      const ft = app.engine.frameTimes;
      if (perf && ft.length) {
        const avg = ft.reduce((a, b) => a + b, 0) / ft.length;
        perf.textContent = `${Math.round(1 / avg)} fps · ${app.neurons.visibleCount.toLocaleString('tr')} nöron · ${app.brain.lod === 'full' ? 'tam çözünürlük' : 'hafif model'}`;
      }
    }
  }
}

export { PORTS, PROTOTYPES };
