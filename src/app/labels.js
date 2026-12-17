import * as THREE from 'three';
import { NODES, nodeForRegion } from '../data/anatomy.js';

const LOBE_ANCHOR = {
  'lob.frontal': 'superiorfrontal', 'lob.parietal': 'superiorparietal', 'lob.temporal': 'middletemporal',
  'lob.oksipital': 'lateraloccipital', 'lob.limbik': 'posteriorcingulate',
};

// HTML labels anchored on the model: occlusion-tested, back-face culled and de-cluttered.
export class Labels {
  constructor(app) {
    this.app = app;
    this.root = document.createElement('div');
    this.root.className = 'labels';
    document.body.appendChild(this.root);
    this.pool = new Map();
    this.occl = new Map();
    this.rr = 0;
    this.v = new THREE.Vector3();
    this.ray = new THREE.Raycaster();
    this.enabled = true;
  }

  el(key) {
    let e = this.pool.get(key);
    if (!e) {
      e = document.createElement('div');
      e.className = 'label';
      e.innerHTML = '<i></i><b></b><span></span>';
      e.addEventListener('click', () => { const d = e._data; if (d?.node) this.app.select(d.node, d.side); });
      this.root.appendChild(e);
      this.pool.set(key, e);
    }
    return e;
  }

  candidates() {
    const app = this.app;
    const out = [];
    const D = app.engine.controls.distance;
    const S = app.selection;
    const regions = app.brain.regions;
    const add = (key, node, side, regionId, priority, kind = 'region') => {
      const reg = app.brain.regionById.get(regionId);
      if (!reg || !reg.anchor) return;
      out.push({ key, node, side, reg, priority, kind, text: (side && NODES[node]?.sided ? (side === 'L' ? 'Sol ' : 'Sağ ') : '') + '', name: NODES[node]?.name || node });
    };
    const sideName = (side) => (side === 'L' ? 'sol' : 'sağ');
    if (app.signals.process) {
      // during processes: label the structures that take part in the current stage
      const st = app.signals.process.def.stages[app.signals.process.stage];
      for (const a of st.active) {
        const [node, side] = a.split(':');
        const regs = [...app.regionsFor(node, side || null)];
        if (!regs.length) continue;
        const best = regs.map((r) => regions[r - 1]).sort((x, y) => (y.vertexCount || 0) - (x.vertexCount || 0))[0];
        add('p:' + a, node, side || null, best.id, 10);
      }
      return out;
    }
    if (D < 14) return out;
    if (S) {
      const n = NODES[S.node];
      const regs = [...S.regions].map((r) => regions[r - 1]).sort((x, y) => (y.vertexCount || 0) - (x.vertexCount || 0));
      if (regs.length) add('sel', S.node, S.side, regs[0].id, 100, 'selected');
      if (n?.children && D < 260) {
        for (const c of n.children) {
          const cr = [...app.regionsFor(c, S.side)].map((r) => regions[r - 1]).sort((x, y) => (y.vertexCount || 0) - (x.vertexCount || 0));
          if (cr.length) add('c:' + c + (S.side || ''), c, S.side, cr[0].id, 40);
        }
      }
      if (app.isolate !== 'alone' && (!n?.children || app.isolate === 'neighbors')) {
        const seen = new Set();
        for (const r of S.regions) for (const id of regions[r - 1].neighbors || []) {
          const reg = app.brain.regionById.get(id);
          if (!reg || S.regions.has(reg.index)) continue;
          const nd = nodeForRegion(id);
          const k = nd + (reg.side || '');
          if (seen.has(k)) continue;
          seen.add(k);
          add('n:' + k, nd, reg.side, id, 20, 'neighbor');
        }
      }
      return out;
    }
    if (D > 150) {
      for (const side of ['L', 'R']) for (const [lobe, anchor] of Object.entries(LOBE_ANCHOR)) add(`lobe:${lobe}:${side}`, lobe, side, `ctx.${anchor}.${side}`, 30, 'lobe');
      add('cb', 'beyincik', null, 'cerebellum.L', 30, 'lobe');
      add('pons', 'pons', null, 'pons', 25, 'lobe');
      add('medulla', 'medulla', null, 'medulla', 20, 'lobe');
      return out;
    }
    for (const reg of regions) {
      if (!reg.anchor || reg.id.includes('medialwall')) continue;
      const node = nodeForRegion(reg.id);
      if (!NODES[node]) continue;
      const vis = app.brain.meshes.get(app.regionMesh[reg.index])?.mesh.visible;
      if (!vis) continue;
      add('r:' + reg.id, node, reg.side, reg.id, Math.log((reg.vertexCount || 10) + 1));
    }
    return out;
  }

  update() {
    const app = this.app;
    const on = this.enabled && app.settings.labels && !app.cell.active;
    this.root.style.display = on ? '' : 'none';
    if (!on) return;
    const cam = app.engine.camera;
    const vw = app.engine.viewport.w, vh = app.engine.viewport.h;
    const cands = this.candidates();
    // occlusion: a few raycasts per frame, cached
    const list = [];
    const camPos = cam.position;
    for (const c of cands) {
      const p = app.toWorld(c.reg.index, new THREE.Vector3(...c.reg.anchor));
      const nrm = new THREE.Vector3(...c.reg.normal);
      const part = app.brain.parts.get(app.partOfRegion(c.reg.index));
      if (part) nrm.applyQuaternion(part.group.quaternion);
      const toCam = camPos.clone().sub(p);
      const dist = toCam.length();
      const facing = nrm.dot(toCam.normalize());
      const isCortex = c.reg.id.startsWith('ctx.');
      if (isCortex && facing < -0.05 && c.kind !== 'selected') continue;
      p.addScaledVector(nrm, 0.8);
      this.v.copy(p).project(cam);
      if (this.v.z > 1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) continue;
      const x = (this.v.x * 0.5 + 0.5) * vw, y = (-this.v.y * 0.5 + 0.5) * vh;
      list.push({ ...c, x, y, p, dist, facing });
    }
    // round-robin occlusion tests
    const budget = 8;
    for (let i = 0; i < Math.min(budget, list.length); i++) {
      const c = list[(this.rr + i) % list.length];
      const dir = c.p.clone().sub(camPos).normalize();
      this.ray.set(camPos, dir);
      const hit = app.brain.raycast(this.ray, {});
      let visible = true;
      if (hit) {
        const sameNode = nodeForRegion(app.brain.regions[hit.region - 1].id) === c.node || app.selection?.regions.has(hit.region) && c.kind === 'selected';
        visible = sameNode || hit.distance > c.dist - 1.5;
      }
      this.occl.set(c.key, visible);
    }
    this.rr = (this.rr + budget) % Math.max(1, list.length);
    // de-clutter by priority
    list.sort((a, b) => b.priority - a.priority);
    const frame = app.engine.frame;
    const placed = [];
    const used = new Set();
    const maxLabels = vw < 700 ? 9 : 22;
    for (const c of list) {
      if (placed.length >= maxLabels) break;
      const vis = this.occl.get(c.key);
      if (vis === false && c.kind !== 'selected') continue;
      const name = c.name;
      const w = Math.min(220, 14 + name.length * 7.2), h = 22;
      const opts = [[16, -30], [-16 - w, -30], [16, 10], [-16 - w, 10]];
      let ok = null;
      for (const [ox, oy] of opts) {
        const r = { x: c.x + ox, y: c.y + oy, w, h };
        if (r.x < frame.left + 4 || r.y < Math.max(56, frame.top) || r.x + w > frame.right - 4 || r.y + h > frame.bottom - 8) continue;
        if (placed.some((q) => r.x < q.x + q.w + 6 && r.x + r.w + 6 > q.x && r.y < q.y + q.h + 4 && r.y + r.h + 4 > q.y)) continue;
        ok = { ...r, ox, oy };
        break;
      }
      if (!ok) continue;
      placed.push(ok);
      used.add(c.key);
      const e = this.el(c.key);
      e._data = c;
      e.className = 'label ' + c.kind + (vis === false ? ' hidden-behind' : '');
      e.style.transform = `translate(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px)`;
      const b = e.children[1], span = e.children[2];
      b.style.transform = `translate(${ok.ox}px, ${ok.oy}px)`;
      if (b.textContent !== name) b.textContent = name;
      const sideTxt = c.side && (NODES[c.node]?.sided) ? (c.side === 'L' ? 'sol' : 'sağ') : '';
      if (span.textContent !== sideTxt) span.textContent = sideTxt;
      span.style.transform = `translate(${ok.ox + Math.min(w, b.offsetWidth || w) + 4}px, ${ok.oy + 3}px)`;
      // leader line
      const line = e.children[0];
      const lx = ok.ox > 0 ? ok.ox : ok.ox + w, ly = ok.oy + h / 2;
      const len = Math.hypot(lx, ly), ang = Math.atan2(ly, lx);
      line.style.width = `${Math.max(0, len - 3)}px`;
      line.style.transform = `rotate(${ang}rad)`;
      e.style.display = '';
    }
    for (const [k, e] of this.pool) if (!used.has(k)) e.style.display = 'none';
  }
}
