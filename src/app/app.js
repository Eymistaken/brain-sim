import * as THREE from 'three';
import { Engine } from '../core/engine.js';
import { Brain } from '../brain/brain.js';
import { loadManifest, loadLod, loadVessels } from '../brain/loader.js';
import { createVessels } from '../brain/vessels.js';
import { shared } from '../brain/tissueMaterial.js';
import { NeuronField } from '../neurons/field.js';
import { NODES, nodeForRegion, sideOfRegion } from '../data/anatomy.js';
import { paletteFor } from './palettes.js';
import { Signals } from './signals.js';
import { Labels } from './labels.js';
import { CellView } from './cell.js';

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const INNER_KINDS = new Set(['deep', 'ventricle', 'whitematter']);
const INSIDE_BRAINSTEM = new Set(['nigra', 'rednucleus', 'pag', 'aqueduct']);
const NEAR_CEREBELLUM = new Set(['fourthventricle', 'dentate', 'pons', 'medulla', 'midbrain', 'superiorcolliculus', 'inferiorcolliculus', 'nigra', 'rednucleus', 'pag', 'aqueduct', 'spinalcord']);

export const VIEWS = {
  front: { yaw: 0, pitch: 0.05 }, back: { yaw: Math.PI, pitch: 0.05 },
  left: { yaw: Math.PI / 2, pitch: 0.05 }, right: { yaw: -Math.PI / 2, pitch: 0.05 },
  top: { yaw: 0, pitch: 1.5605 }, bottom: { yaw: 0, pitch: -1.5605 },
};
const HOME = { target: new THREE.Vector3(0, 6, -14), distance: 330, yaw: 1.05, pitch: 0.18 };

export class App extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.engine = new Engine(canvas);
    this.settings = Object.assign({ quality: null, colorMode: 'natural', labels: true, activity: true, vessels: true, neurons: true, xray: false, peel: false }, JSON.parse(localStorage.getItem('beyin.settings') || '{}'));
    if (!this.settings.quality) this.settings.quality = this.detectQuality();
    this.selection = null;
    this.isolate = 'context';
    this.hoverRegion = -1;
    this.colorAmount = 0;
    this.ghost = new Map();
    this.ray = new THREE.Raycaster();
    this.ready = false;
    this.grab = null;
    this.separate = false;
  }

  detectQuality() {
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 820);
    const mem = navigator.deviceMemory || 8;
    if (mobile) return mem >= 6 ? 'medium' : 'low';
    return 'high';
  }

  // distance that fits the whole brain, also on narrow portrait screens
  homeDistance() {
    const cam = this.engine.camera;
    const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    return Math.max(HOME.distance, 96 / (t * Math.min(cam.aspect, 1.6)));
  }

  save() { localStorage.setItem('beyin.settings', JSON.stringify(this.settings)); }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ------------------------------------------------------------------ boot
  async init(onProgress) {
    const e = this.engine;
    e.setQuality(this.settings.quality);
    e.resize();
    this.manifest = await loadManifest();
    onProgress?.(0.08, 'Anatomik veri');
    this.brain = new Brain(this.manifest);
    e.scene.add(this.brain.root);
    this.lite = await loadLod(this.manifest, 'lite', (p) => onProgress?.(0.08 + p * 0.6, 'Beyin yüzeyi'));
    this.brain.setLod('lite', this.lite);
    this.computeRegionBounds(this.lite);
    this.neurons = new NeuronField(e, this.brain);
    this.neurons.setQuality(this.settings.quality);
    this.neurons.setSubstrates(this.lite);
    this.signals = new Signals(this);
    this.labels = new Labels(this);
    this.cell = new CellView(this);
    this.setColorMode(this.settings.colorMode, true);
    this.applyToggles();
    const c = e.controls;
    c.target.copy(HOME.target); c.distance = this.homeDistance() * 1.6; c.yaw = HOME.yaw + 0.5; c.pitch = HOME.pitch;
    c.flyTo({ ...HOME, distance: this.homeDistance(), duration: 2.4 });
    c.home.copy(HOME.target);
    c.pick = (x, y) => this.pickForZoom(x, y);
    c.interiorDepth = (hit, d) => (hit.kind === 'cortex' || hit.kind === 'cerebellum') ? smooth(40, 3, d) * (hit.kind === 'cortex' ? 1.25 : 0.45) : 0;
    this.bindInput();
    e.onFrame((dt, t) => this.frame(dt, t));
    e.start();
    this.ready = true;
    onProgress?.(1, 'Hazır');
    loadVessels(this.manifest).then((v) => { this.vesselData = v; this.buildVessels(); });
    if (this.settings.quality !== 'low') this.loadFull();
  }

  async loadFull() {
    if (this.full || this.loadingFull) return;
    this.loadingFull = true;
    this.emit('detail-loading', 0);
    try {
      this.full = await loadLod(this.manifest, 'full', (p) => this.emit('detail-loading', p));
      if (this.settings.quality !== 'low') this.useLod('full');
    } finally {
      this.loadingFull = false;
      this.emit('detail-loading', 1);
    }
  }

  useLod(lod) {
    const data = lod === 'full' ? this.full : this.lite;
    if (!data || this.brain.lod === lod) return;
    this.brain.setLod(lod, data);
    this.neurons.setSubstrates(data);
  }

  buildVessels() {
    if (!this.vesselData) return;
    const seg = this.engine.quality.vesselSegments;
    const minR = this.settings.quality === 'low' ? 0.2 : 0;
    this.brain.setVessels(createVessels(this.vesselData, seg, minR));
    this.applyToggles();
  }

  setQuality(name) {
    if (name === this.settings.quality) return;
    this.settings.quality = name;
    this.save();
    this.engine.setQuality(name);
    this.engine.resize();
    this.neurons.setQuality(name);
    if (name === 'low') this.useLod('lite');
    else if (this.full) this.useLod('full');
    else this.loadFull();
    this.buildVessels();
    this.emit('settings');
  }

  // ------------------------------------------------------------------ region geometry
  computeRegionBounds(data) {
    const n = this.brain.regions.length + 1;
    const min = Array.from({ length: n }, () => [Infinity, Infinity, Infinity]);
    const max = Array.from({ length: n }, () => [-Infinity, -Infinity, -Infinity]);
    const sum = Array.from({ length: n }, () => [0, 0, 0, 0]);
    this.regionMesh = new Array(n);
    for (const m of this.manifest.meshes) {
      const d = data[m.id];
      for (let i = 0; i < d.region.length; i++) {
        const r = d.region[i];
        const x = d.position[i * 3], y = d.position[i * 3 + 1], z = d.position[i * 3 + 2];
        if (x < min[r][0]) min[r][0] = x; if (y < min[r][1]) min[r][1] = y; if (z < min[r][2]) min[r][2] = z;
        if (x > max[r][0]) max[r][0] = x; if (y > max[r][1]) max[r][1] = y; if (z > max[r][2]) max[r][2] = z;
        sum[r][0] += x; sum[r][1] += y; sum[r][2] += z; sum[r][3]++;
        this.regionMesh[r] = m.id;
      }
    }
    this.regionBox = [];
    for (let r = 1; r < n; r++) {
      if (!sum[r][3]) continue;
      this.regionBox[r] = { min: new THREE.Vector3(...min[r]), max: new THREE.Vector3(...max[r]), centroid: new THREE.Vector3(sum[r][0] / sum[r][3], sum[r][1] / sum[r][3], sum[r][2] / sum[r][3]) };
    }
    this.nodeCache = new Map();
  }

  partOfRegion(r) {
    const meshId = this.regionMesh[r];
    return meshId ? this.brain.meshes.get(meshId).part : null;
  }

  toWorld(r, v) {
    const part = this.brain.parts.get(this.partOfRegion(r));
    if (!part) return v;
    part.group.updateMatrixWorld();
    return v.applyMatrix4(part.group.matrixWorld);
  }

  regionWorld(idOrNode, kind = 'anchor') {
    let reg = this.brain.regionById.get(idOrNode);
    if (!reg) { const list = [...this.regionsFor(idOrNode, null)]; if (!list.length) return null; reg = this.brain.regions[list[0] - 1]; }
    const v = kind === 'anchor' && reg.anchor ? new THREE.Vector3(...reg.anchor) : this.regionBox[reg.index]?.centroid.clone();
    if (!v) return null;
    return this.toWorld(reg.index, v);
  }

  // every region index belonging to a node (recursively through children)
  regionsFor(node, side) {
    const key = node + '|' + (side || '');
    if (this.nodeCache.has(key)) return this.nodeCache.get(key);
    const out = new Set();
    const n = NODES[node];
    if (node === 'hemisfer' || node === 'korteks') {
      for (const r of this.brain.regions) if (r.id.startsWith('ctx.') && (!side || r.side === side)) out.add(r.index);
    } else if (node === 'akmadde') {
      // represented by the white surface layer: no own regions
    } else {
      for (const r of this.brain.regions) {
        if (nodeForRegion(r.id) !== node) continue;
        if (side && r.side && r.side !== side) continue;
        out.add(r.index);
      }
      if (n?.children) for (const c of n.children) for (const r of this.regionsFor(c, side)) out.add(r);
    }
    this.nodeCache.set(key, out);
    return out;
  }

  nodeWorld(node, side) {
    const regs = [...this.regionsFor(node, side)];
    if (!regs.length) return null;
    const c = new THREE.Vector3();
    let w = 0;
    for (const r of regs) {
      const reg = this.brain.regions[r - 1];
      const deep = !reg.id.startsWith('ctx.');
      const v = (!deep && reg.anchor ? new THREE.Vector3(...reg.anchor).addScaledVector(new THREE.Vector3(...reg.normal), -2) : this.regionBox[r].centroid.clone());
      const k = reg.vertexCount || 1;
      c.addScaledVector(this.toWorld(r, v), k);
      w += k;
    }
    return c.multiplyScalar(1 / w);
  }

  nodeBounds(node, side) {
    const box = new THREE.Box3();
    for (const r of this.regionsFor(node, side)) {
      const b = this.regionBox[r];
      if (!b) continue;
      const part = this.brain.parts.get(this.partOfRegion(r));
      const bb = new THREE.Box3(b.min.clone(), b.max.clone());
      if (part) bb.applyMatrix4(part.group.matrixWorld);
      box.union(bb);
    }
    return box;
  }

  // ------------------------------------------------------------------ selection
  select(node, side = null, { fly = true, from = 'model' } = {}) {
    if (!node) {
      if (this.selection) { this.engine.controls.anchor.copy(HOME.target); this.engine.controls.anchorDist = this.homeDistance(); }
      this.selection = null;
      this.emit('select', null);
      return;
    }
    const n = NODES[node];
    if (!n) return;
    if (!n.sided && !['hemisfer'].includes(node)) {
      // non-sided nodes may still have sided children (groups): keep side only if meaningful
      const kids = n.children || [];
      if (!kids.some((k) => NODES[k]?.sided)) side = null;
    }
    if (node === 'akmadde') { this.settings.peel = true; this.applyToggles(); this.emit('settings'); }
    const regions = this.regionsFor(node, side);
    this.selection = { node, side, regions };
    if (this.cell.active) this.cell.close();
    this.emit('select', this.selection);
    if (fly) this.focus(node, side);
  }

  focus(node, side) {
    const box = this.nodeBounds(node, side);
    if (box.isEmpty()) return;
    const c = this.engine.controls;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() * 0.5;
    const fov = THREE.MathUtils.degToRad(this.engine.camera.fov);
    const aspect = Math.min(this.engine.camera.aspect, 1.6);
    let dist = (size / Math.sin(fov / 2)) * (aspect < 1 ? 1.5 / aspect : 1.05) + 6;
    dist = Math.max(dist, 28);
    // deep structures are shown inside the glass brain: keep enough distance to read the context
    const regsAll = [...this.regionsFor(node, side)];
    const deep = regsAll.length && regsAll.every((r) => INNER_KINDS.has(this.brain.meshes.get(this.regionMesh[r])?.kind) || INSIDE_BRAINSTEM.has(nodeForRegion(this.brain.regions[r - 1].id)));
    if (deep) dist = Math.max(dist, 210);
    // view from the side the structure faces, blended with the current direction
    let dir = c.direction;
    const regs = [...this.regionsFor(node, side)];
    const outer = regs.filter((r) => this.brain.regions[r - 1].id.startsWith('ctx.') || ['cerebellum', 'brainstem'].includes(this.partOfRegion(r)));
    if (outer.length && outer.length === regs.length) {
      const nrm = new THREE.Vector3();
      for (const r of outer) { const reg = this.brain.regions[r - 1]; if (reg.normal) nrm.addScaledVector(new THREE.Vector3(...reg.normal), reg.vertexCount || 1); }
      if (nrm.lengthSq() > 0) dir = nrm.normalize().multiplyScalar(0.75).add(dir.multiplyScalar(0.25)).normalize();
    }
    const yaw = Math.atan2(dir.x, dir.z);
    const pitch = Math.asin(Math.max(-0.99, Math.min(0.99, dir.y)));
    // keep the structure clear of the information panel on wide screens
    const panelShift = this.engine.viewport.w > 900 ? 0.16 : 0;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const target = center.clone().addScaledVector(right, panelShift * dist * Math.tan(fov / 2) * this.engine.camera.aspect * 2);
    if (this.engine.viewport.w <= 900) target.y -= dist * Math.tan(fov / 2) * 0.28;
    c.flyTo({ target, distance: dist, yaw, pitch });
  }

  goUp() {
    if (!this.selection) return;
    const n = NODES[this.selection.node];
    const parent = n.parents?.[0];
    if (parent) this.select(parent, NODES[parent].sided || parent === 'hemisfer' ? this.selection.side : null);
  }

  resetView() {
    this.select(null);
    this.setIsolate('context');
    this.brain.reassemble();
    this.separate = false;
    if (this.signals.process) this.signals.stop();
    this.cell.close();
    this.engine.controls.flyTo({ ...HOME, distance: this.homeDistance() });
    this.emit('reset');
  }

  setIsolate(mode) { this.isolate = mode; this.emit('isolate', mode); }

  setColorMode(mode, instant) {
    this.settings.colorMode = mode;
    this.save();
    if (mode !== 'natural') this.brain.setPalette(paletteFor(mode));
    if (instant) this.colorAmount = mode === 'natural' ? 0 : 1;
    this.emit('settings');
  }

  toggle(key, value) {
    this.settings[key] = value ?? !this.settings[key];
    this.save();
    this.applyToggles();
    this.emit('settings');
  }

  applyToggles() {
    const s = this.settings;
    this.neurons.enabled = s.neurons;
    this.signals.backgroundOn = s.activity;
    if (this.brain.vessels) for (const m of Object.values(this.brain.vessels)) m.visible = s.vessels;
    if (!s.neurons) this.neurons.rebuild();
  }

  setSeparate(on) {
    this.separate = on ?? !this.separate;
    this.brain.explodeTarget = this.separate ? 1 : 0;
    if (!this.separate) this.brain.reassemble();
    this.emit('separate', this.separate);
  }

  // ------------------------------------------------------------------ picking
  ndcRay(x, y) { this.ray.setFromCamera(new THREE.Vector2(x, y), this.engine.camera); return this.ray; }

  pick(x, y, opts) {
    if (!this.brain) return null;
    const hit = this.brain.raycast(this.ndcRay(x, y), opts);
    return hit;
  }

  pickForZoom(x, y) {
    if (this.engine.controls.distance < 2.5) return null;
    const h = this.pick(x, y, { includeGhost: false });
    if (!h) return null;
    return h;
  }

  // ------------------------------------------------------------------ input
  bindInput() {
    const c = this.engine.controls;
    c.addEventListener('tap', (e) => this.onTap(e.detail));
    c.addEventListener('doubletap', (e) => this.onDoubleTap(e.detail));
    c.addEventListener('hover', (e) => this.onHover(e.detail));
    c.addEventListener('grabtest', (e) => { if (this.separate && this.tryGrab(e.detail)) e.preventDefault(); });
    c.addEventListener('longpress', (e) => { if (this.tryGrab(e.detail)) { e.preventDefault(); navigator.vibrate?.(12); } });
    c.addEventListener('externalmove', (e) => this.moveGrab(e.detail));
    c.addEventListener('externalend', () => this.endGrab());
    c.addEventListener('externalcancel', () => this.endGrab());
    c.addEventListener('interrupt', () => this.emit('interrupt'));
  }

  onTap({ ndc, button }) {
    if (button === 2) return;
    if (this.engine.controls.distance < 3 && this.cell.tryPick(ndc)) return;
    const hit = this.pick(ndc[0], ndc[1]);
    if (!hit) { if (this.selection) this.select(null); return; }
    const reg = this.brain.regions[hit.region - 1];
    const node = nodeForRegion(reg.id);
    const side = sideOfRegion(reg.id);
    if (this.selection && this.selection.regions.has(hit.region)) {
      // tapping inside the current selection climbs one level up the hierarchy
      const n = NODES[this.selection.node];
      if (this.selection.node === node && n?.parents?.length) { this.goUp(); return; }
    }
    this.select(node, side, { fly: this.engine.controls.distance > 60 || !this.selection });
  }

  onDoubleTap({ ndc }) {
    const hit = this.pick(ndc[0], ndc[1]);
    const c = this.engine.controls;
    if (hit) {
      c.flyTo({ target: hit.point.clone().addScaledVector(hit.normal, hit.kind === 'cortex' ? -0.8 : 0), distance: Math.max(c.minDistance, c.distance * 0.35) });
    } else {
      c.flyTo({ distance: Math.min(c.maxDistance, c.distance * 2.2) });
    }
  }

  onHover({ ndc }) {
    if (!this.ready || this.grab) return;
    this.hoverNdc = ndc;
  }

  tryGrab({ ndc, x, y }) {
    const hit = this.pick(ndc[0], ndc[1]);
    if (!hit) return false;
    const part = this.brain.parts.get(hit.part);
    if (!part) return false;
    const g = part.group;
    g.updateMatrixWorld();
    const local = g.worldToLocal(hit.point.clone());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.engine.controls.direction, hit.point);
    const size = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3()).length();
    part.deform.point.copy(local);
    part.deform.radius = Math.max(6, size * 0.35);
    this.grab = { part, plane, start: hit.point.clone(), offset0: part.offset.clone(), last: hit.point.clone(), lastT: performance.now(), vel: new THREE.Vector3() };
    part.grab = this.grab;
    this.emit('grab', part.id);
    return true;
  }

  moveGrab({ ndc }) {
    const G = this.grab; if (!G) return;
    const ray = this.ndcRay(ndc[0], ndc[1]);
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(G.plane, p)) return;
    const now = performance.now();
    const dt = Math.max(1, now - G.lastT) / 1000;
    G.vel.lerp(p.clone().sub(G.last).divideScalar(dt), 0.35);
    G.last.copy(p); G.lastT = now;
    const delta = p.clone().sub(G.start);
    const explode = G.part.explode.clone().multiplyScalar(this.brain.exploded);
    G.part.offset.copy(G.offset0).add(delta);
    G.want = explode.add(G.part.offset);
  }

  endGrab() {
    const G = this.grab; if (!G) return;
    const part = G.part;
    // fling: a little momentum, soft tissue keeps wobbling
    part.vel.copy(G.vel.clampLength(0, 260).multiplyScalar(0.25));
    part.deform.vel.copy(G.vel.clampLength(0, 200).multiplyScalar(-0.05));
    // snap home when released close to its anatomical position
    const home = part.explode.clone().multiplyScalar(this.brain.exploded);
    if (part.offset.length() < 9) part.offset.set(0, 0, 0);
    part.grab = null;
    this.grab = null;
    this.emit('grab', null);
    void home;
  }

  updateGrab(dt) {
    const G = this.grab; if (!G || !G.want) return;
    const g = G.part.group;
    // rigid body follows with inertia; the grabbed point leads, surrounding tissue lags (stretch)
    const k = 1 - Math.exp(-dt * 9);
    const before = g.position.clone();
    g.position.lerp(G.want, k);
    G.part.vel.copy(g.position).sub(before).divideScalar(Math.max(dt, 1e-3));
    const lag = G.want.clone().sub(g.position);
    const q = g.quaternion.clone().invert();
    lag.applyQuaternion(q);
    const max = G.part.deform.radius * 0.35;
    G.part.deform.offset.lerp(lag.clampLength(0, max), 1 - Math.exp(-dt * 20));
    // a slight swing in the drag direction
    const v = G.vel.clone().applyQuaternion(q);
    const axis = new THREE.Vector3(0, 1, 0).cross(v).normalize();
    const ang = Math.min(0.12, v.length() * 0.0006);
    if (axis.lengthSq() > 0) G.part.swing.setFromAxisAngle(axis, ang);
  }

  rotatePart(partId, dx, dy) {
    const part = this.brain.parts.get(partId);
    if (!part) return;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(dy, dx, 0));
    part.rot.premultiply(q);
  }

  // ------------------------------------------------------------------ frame
  frame(dt, t) {
    const e = this.engine;
    const c = e.controls;
    const D = c.distance;
    this.brain.updateParts(dt);
    this.updateGrab(dt);
    for (const p of this.brain.parts.values()) if (!p.grab) p.swing.slerp(new THREE.Quaternion(), 1 - Math.exp(-dt * 3));

    // color mode transition
    const want = this.settings.colorMode === 'natural' ? 0 : 1;
    this.colorAmount += (want - this.colorAmount) * (1 - Math.exp(-dt * 5));
    shared.uColorMode.value = this.colorAmount;

    // hover (desktop): cheap raycast at most every other frame
    if (this.hoverNdc && (this._hoverTick = (this._hoverTick || 0) + 1) % 2 === 0) {
      const h = this.pick(this.hoverNdc[0], this.hoverNdc[1]);
      this.hoverRegion = h ? h.region : -1;
      this.hoverNdc = null;
      this.canvas.style.cursor = h ? (this.separate ? 'grab' : 'pointer') : '';
      this.emit('hover', this.hoverRegion);
    }
    shared.uHover.value = this.hoverRegion;

    // tissue lens: gray matter opens up around the focus point as you approach the cortex
    const lens = this.settings.xray || this.signals.process ? 0 : smooth(15, 3.2, D);
    shared.uLensStrength.value = lens;
    shared.uLensCenter.value.copy(c.target);
    shared.uLensRadius.value = D * 0.95 + 0.25;
    // inside the tissue: a dark, slightly red volume that swallows everything beyond the focus
    const fog = smooth(9, 1.4, D);
    const comp = e.pipeline.compMat.uniforms;
    comp.uFog.value = fog * 0.96;
    comp.uFogStart.value = D * 0.6;
    comp.uFogDist.value = Math.max(D * 0.95, 0.02);
    comp.uFogColor.value.setRGB(0.034, 0.014, 0.018);
    this.lens = lens;

    this.signals.update(dt, t);
    this.applyState(dt, lens);
    this.neurons.update(dt, t);
    this.cell.update(dt, t);
    this.labels.update(dt);
    this.emit('frame', { dt, D });
  }

  applyState(dt, lens) {
    const b = this.brain;
    const n = b.regions.length + 1;
    const sel = this._sel || (this._sel = new Float32Array(n));
    const rel = this._rel || (this._rel = new Float32Array(n));
    const vis = this._vis || (this._vis = new Float32Array(n));
    sel.fill(0); rel.fill(0); vis.fill(1);
    const S = this.selection;
    const meshGhost = new Map();
    for (const id of b.meshes.keys()) meshGhost.set(id, 0);
    const proc = this.signals.process;
    if (S) {
      for (const r of S.regions) sel[r] = 1;
      const nb = new Set();
      for (const r of S.regions) for (const id of b.regions[r - 1].neighbors || []) { const o = b.regionById.get(id); if (o && !S.regions.has(o.index)) nb.add(o.index); }
      if (this.isolate === 'neighbors') { vis.fill(0); for (const r of S.regions) vis[r] = 1; for (const r of nb) { vis[r] = 1; rel[r] = 0.6; } }
      else if (this.isolate === 'alone') { vis.fill(0); for (const r of S.regions) vis[r] = 1; }
      // inner structure selected in context mode: see through what covers it
      if (this.isolate === 'context') {
        const kinds = new Set([...S.regions].map((r) => b.meshes.get(this.regionMesh[r])?.kind));
        const nodes = new Set([...S.regions].map((r) => nodeForRegion(b.regions[r - 1].id)));
        const inner = [...kinds].every((k) => INNER_KINDS.has(k)) || [...nodes].every((nd) => INSIDE_BRAINSTEM.has(nd));
        if (inner || [...nodes].some((nd) => INSIDE_BRAINSTEM.has(nd))) {
          meshGhost.set('cortex.L', 1); meshGhost.set('cortex.R', 1);
          if ([...nodes].some((nd) => NEAR_CEREBELLUM.has(nd))) meshGhost.set('cerebellum', 0.85);
          if ([...nodes].some((nd) => INSIDE_BRAINSTEM.has(nd))) meshGhost.set('brainstem', 0.85);
          if (nodes.has('thalamus') || nodes.has('lgn') || nodes.has('mgn') || nodes.has('hypothalamus') || nodes.has('thirdventricle')) { meshGhost.set('latventricle.L', 0.85); meshGhost.set('latventricle.R', 0.85); }
          for (const [id, entry] of b.meshes) if (entry.kind !== 'cortex' && !kinds.has(entry.kind) && entry.kind !== 'cerebellum' && entry.kind !== 'brainstem' && ![...S.regions].some((r) => this.regionMesh[r] === id)) meshGhost.set(id, Math.max(meshGhost.get(id), 0.8));
        }
      }
    }
    if (proc || this.settings.xray) {
      meshGhost.set('cortex.L', Math.max(meshGhost.get('cortex.L'), 0.92));
      meshGhost.set('cortex.R', Math.max(meshGhost.get('cortex.R'), 0.92));
      if (this.settings.xray) meshGhost.set('cerebellum', Math.max(meshGhost.get('cerebellum'), 0.7));
    }
    // activity (background waves, processes)
    const act = this.signals.act;
    b.writeState(sel, rel, act, vis);
    // per-mesh visibility, ghosting and transparency
    const peel = this.settings.peel;
    for (const [id, entry] of b.meshes) {
      let anyVis = false;
      for (const r of this.meshRegions(id)) if (vis[r] > 0) { anyVis = true; break; }
      let target = meshGhost.get(id) || 0;
      const cur = this.ghost.get(id) ?? 0;
      const g = cur + (target - cur) * (1 - Math.exp(-dt * 6));
      this.ghost.set(id, g);
      const m = entry.material;
      m.uniforms.uGhost.value = g < 0.01 ? 0 : g;
      const isOuterTissue = entry.kind === 'cortex' || entry.kind === 'cerebellum';
      const transparent = g > 0.01 || entry.kind === 'ventricle' || (isOuterTissue && lens > 0.002);
      if (m.transparent !== transparent) { m.transparent = transparent; m.needsUpdate = true; }
      m.depthWrite = entry.kind !== 'ventricle' && g < 0.5;
      m.side = (isOuterTissue && lens > 0.002) || this.isolate !== 'context' ? THREE.DoubleSide : THREE.FrontSide;
      entry.mesh.visible = anyVis && !(peel && entry.kind === 'cortex');
      entry.mesh.renderOrder = g > 0.5 ? 5 : entry.kind === 'ventricle' ? 3 : 0;
      if (entry.white) {
        const showWhite = (peel || (lens > 0.002 && this.settings.quality !== 'low')) && anyVis && entry.mesh.parent.visible !== false;
        entry.white.visible = showWhite;
        entry.white.material.uniforms.uGhost.value = peel ? m.uniforms.uGhost.value : 0;
        entry.white.material.side = THREE.DoubleSide;
      }
    }
    if (b.vessels) for (const [h, v] of Object.entries(b.vessels)) {
      const g = this.ghost.get(`cortex.${h}`) || 0;
      v.visible = this.settings.vessels && !peel && g < 0.9 && b.meshes.get(`cortex.${h}`).mesh.visible;
      v.material.uniforms.uOpacity.value = (1 - g) * (1 - this.colorAmount * 0.85) * (1 - lens);
      if (lens > 0.97) v.visible = false;
      v.material.transparent = g > 0.01 || this.colorAmount > 0.01 || lens > 0.002;
      v.material.depthWrite = g < 0.5;
    }
    this.neurons.globalAlpha = proc ? 0.35 : 1;
  }

  meshRegions(id) {
    this._meshRegions ||= new Map();
    let s = this._meshRegions.get(id);
    if (!s) { s = []; for (let r = 1; r < this.regionMesh.length; r++) if (this.regionMesh[r] === id) s.push(r); this._meshRegions.set(id, s); }
    return s;
  }

  // ------------------------------------------------------------------ camera helpers
  view(name) {
    const v = VIEWS[name];
    if (!v) return;
    const c = this.engine.controls;
    c.flyTo({ yaw: v.yaw, pitch: v.pitch, distance: this.selection ? Math.max(c.distance, 120) : this.homeDistance(), target: this.selection ? undefined : HOME.target });
  }

  zoomTo(distance) {
    const c = this.engine.controls;
    let target = c.target.clone();
    if (distance >= 200) target = this.selection ? c.anchor.clone() : HOME.target.clone();
    if (distance < 30 && c.distance >= 30) {
      // dive into the cortex at the center of the screen
      const hit = this.pick(0, 0);
      if (hit) target = hit.point.clone().addScaledVector(hit.normal, hit.kind === 'cortex' ? -1.1 : -0.4);
    }
    c.flyTo({ target, distance });
  }
}
