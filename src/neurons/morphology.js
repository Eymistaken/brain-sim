import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// Procedural neuron morphologies (units: mm, soma at origin, +Y = apical / toward the pia).
// Shapes follow textbook descriptions of each cell class; they are illustrative
// reconstructions, not traced cells.

export const PART = { soma: 0, dendrite: 1, axon: 2, myelin: 3, node: 4, bouton: 5, nucleus: 6, spine: 7, hillock: 8 };
export const TYPE = { pyramidal: 0, stellate: 1, basket: 2, purkinje: 3, granule: 4, multipolar: 5 };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

function randomPerp(dir, r) {
  const a = Math.abs(dir.x) < 0.8 ? V(1, 0, 0) : V(0, 1, 0);
  const u = V().crossVectors(dir, a).normalize();
  const w = V().crossVectors(dir, u);
  const ang = r() * Math.PI * 2;
  return u.multiplyScalar(Math.cos(ang)).add(w.multiplyScalar(Math.sin(ang)));
}

function rotateToward(dir, angle, r, plane = null) {
  let perp = plane ? plane.clone().sub(dir.clone().multiplyScalar(plane.dot(dir))).normalize() : randomPerp(dir, r);
  if (plane && r() < 0.5) perp.negate();
  return dir.clone().multiplyScalar(Math.cos(angle)).add(perp.multiplyScalar(Math.sin(angle))).normalize();
}

class Builder {
  constructor(seed) {
    this.r = rng(seed);
    this.branches = []; // {pts: [Vector3], radii: [], part, dist0, dist1, sign}
    this.boutons = [];
    this.soma = { radius: 0.012, stretch: 1.6, shape: 'pyramid' };
  }

  // Grow a tortuous branch; returns branch record. dist: path distance from soma at start.
  grow(start, dir, length, r0, r1, { part = PART.dendrite, step = 0.012, tort = 0.25, dist = 0, sign = -1, plane = null, gravity = null } = {}) {
    const pts = [start.clone()];
    const radii = [r0];
    let d = dir.clone().normalize();
    let p = start.clone();
    const n = Math.max(2, Math.round(length / step));
    for (let i = 1; i <= n; i++) {
      const jitter = randomPerp(d, this.r).multiplyScalar(tort * (this.r() - 0.2));
      if (plane) jitter.sub(plane.clone().multiplyScalar(jitter.dot(plane) * 0.9));
      d.add(jitter);
      if (gravity) d.addScaledVector(gravity, 0.08);
      if (plane) d.addScaledVector(plane, -d.dot(plane) * 0.6);
      d.normalize();
      p = p.clone().addScaledVector(d, length / n);
      pts.push(p);
      radii.push(r0 + (r1 - r0) * Math.pow(i / n, 0.7));
    }
    const b = { pts, radii, part, dist0: dist, dist1: dist + length, sign, dir: d.clone() };
    this.branches.push(b);
    return b;
  }

  // Recursive dendritic tree
  tree(start, dir, length, r0, depth, opts = {}) {
    const { spread = 0.55, shrink = 0.68, minR = 0.0005, tort = 0.28, dist = 0, plane = null, bifurcate = 0.85, gravity = null } = opts;
    const r1 = Math.max(minR, r0 * 0.72);
    const b = this.grow(start, dir, length, r0, r1, { tort, dist, plane, gravity });
    if (depth <= 0) return b;
    const end = b.pts[b.pts.length - 1];
    const ed = b.dir;
    if (this.r() < bifurcate) {
      const kids = this.r() < 0.18 ? 3 : 2;
      for (let k = 0; k < kids; k++) {
        const ang = spread * (0.55 + this.r() * 0.7);
        const nd = rotateToward(ed, ang, this.r, plane);
        this.tree(end, nd, length * shrink * (0.75 + this.r() * 0.5), r1 * 0.85, depth - 1, { ...opts, dist: dist + length });
      }
    }
    return b;
  }

  axon(start, dir, length, { myelinStart = 0.05, internode = 0.07, nodeLen = 0.004, r = 0.0009, myelinR = 0.0024, collaterals = 2, collateralLen = 0.2, tort = 0.06 } = {}) {
    // initial segment + hillock
    const hill = this.grow(start, dir, myelinStart, r * 2.2, r, { part: PART.hillock, step: 0.006, tort: 0.02, dist: 0, sign: 1 });
    let p = hill.pts[hill.pts.length - 1];
    let d = hill.dir.clone();
    let dist = myelinStart;
    const nodes = [];
    while (dist < length) {
      const seg = Math.min(internode, length - dist);
      const my = this.grow(p, d, seg, myelinR, myelinR, { part: PART.myelin, step: 0.008, tort, dist, sign: 1 });
      p = my.pts[my.pts.length - 1]; d = my.dir.clone();
      dist += seg;
      if (dist >= length) break;
      const nd = this.grow(p, d, nodeLen, r * 1.05, r * 1.05, { part: PART.node, step: nodeLen, tort: 0, dist, sign: 1 });
      nodes.push(nd);
      p = nd.pts[nd.pts.length - 1];
      dist += nodeLen;
    }
    // collaterals branch at nodes, unmyelinated, ending in boutons
    for (let k = 0; k < collaterals && nodes.length; k++) {
      const node = nodes[Math.min(nodes.length - 1, Math.floor(this.r() * Math.min(nodes.length, 5)))];
      const base = node.pts[0];
      const cd = rotateToward(node.dir, 1.1 + this.r() * 0.8, this.r);
      cd.y = Math.abs(cd.y) * 0.6 + 0.2;
      cd.normalize();
      this.terminalArbor(base, cd, collateralLen * (0.7 + this.r() * 0.6), r * 0.8, 2, node.dist0);
    }
    // terminal arbor at the end of the main axon
    this.terminalArbor(p, d, 0.08, r * 0.8, 2, dist);
    return { nodes };
  }

  terminalArbor(start, dir, length, r0, depth, dist) {
    const b = this.grow(start, dir, length, r0, r0 * 0.8, { part: PART.axon, step: 0.012, tort: 0.3, dist, sign: 1 });
    const end = b.pts[b.pts.length - 1];
    if (depth <= 0) { this.boutons.push({ p: end.clone(), r: r0 * 2.6, dist: dist + length }); return; }
    for (let k = 0; k < 2; k++) this.terminalArbor(end, rotateToward(b.dir, 0.5 + this.r() * 0.5, this.r), length * 0.65, r0 * 0.85, depth - 1, dist + length);
    // en-passant boutons along the branch
    if (this.r() < 0.6) this.boutons.push({ p: b.pts[Math.floor(b.pts.length / 2)].clone(), r: r0 * 2.2, dist: dist + length / 2 });
  }
}

function pyramidal(seed, { apical = 0.9, basal = 0.2, somaR = 0.013, axonLen = 0.9 } = {}) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: somaR, stretch: 1.7, shape: 'pyramid' };
  // apical trunk with obliques and terminal tuft
  const trunkLen = apical * (0.78 + r() * 0.08);
  const trunk = B.grow(V(0, somaR * 1.3, 0), V((r() - 0.5) * 0.1, 1, (r() - 0.5) * 0.1), trunkLen, 0.0034, 0.0014, { tort: 0.05, step: 0.015 });
  for (let i = 3; i < trunk.pts.length - 4; i += 3 + Math.floor(r() * 3)) {
    const at = trunk.pts[i];
    const nd = rotateToward(V(0, 1, 0), 0.9 + r() * 0.5, r);
    const len = (0.06 + r() * 0.1) * (1 - i / trunk.pts.length * 0.5) * (apical / 0.9 + 0.3);
    B.tree(at, nd, len, 0.0012, 1, { spread: 0.5, dist: (i / trunk.pts.length) * trunkLen, bifurcate: 0.5 });
  }
  const top = trunk.pts[trunk.pts.length - 1];
  const tuftN = 2 + Math.floor(r() * 2);
  for (let k = 0; k < tuftN; k++) {
    B.tree(top, rotateToward(V(0, 1, 0), 0.6 + r() * 0.5, r), apical * 0.14, 0.0013, 2, { spread: 0.7, shrink: 0.75, dist: trunkLen, gravity: V(0, -0.2, 0) });
  }
  // basal dendrites
  const nb = 5 + Math.floor(r() * 3);
  for (let k = 0; k < nb; k++) {
    const ang = (k / nb) * Math.PI * 2 + r() * 0.6;
    const down = -0.35 - r() * 0.55;
    const d = V(Math.cos(ang), down, Math.sin(ang)).normalize();
    B.tree(V(Math.cos(ang) * somaR * 0.7, -somaR * 0.5, Math.sin(ang) * somaR * 0.7), d, basal * (0.45 + r() * 0.3), 0.0022, 2, { spread: 0.6, shrink: 0.72 });
  }
  B.axon(V(0, -somaR * 1.0, 0), V((r() - 0.5) * 0.08, -1, (r() - 0.5) * 0.08), axonLen, { collaterals: 3, collateralLen: 0.22 });
  return B;
}

function stellate(seed) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: 0.009, stretch: 1.05, shape: 'round' };
  const n = 7 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const d = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    B.tree(d.clone().multiplyScalar(0.007), d, 0.07 + r() * 0.04, 0.0017, 2, { spread: 0.65, shrink: 0.7, tort: 0.32 });
  }
  B.axon(V(0, -0.009, 0), V(0, -1, 0), 0.28, { myelinStart: 0.3, collaterals: 0 });
  B.terminalArbor(V(0, -0.05, 0), V(0.3, 1, 0).normalize(), 0.12, 0.0008, 3, 0.05);
  return B;
}

function basket(seed) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: 0.0105, stretch: 1.15, shape: 'round' };
  const n = 4 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const d = V(r() - 0.5, (r() - 0.5) * 1.6, r() - 0.5).normalize();
    B.tree(d.clone().multiplyScalar(0.008), d, 0.1 + r() * 0.06, 0.0018, 2, { spread: 0.5, shrink: 0.75, tort: 0.18 });
  }
  // dense local axonal arbor (the "basket")
  const a = B.grow(V(0, 0.01, 0), V(0.2, 1, 0).normalize(), 0.05, 0.0009, 0.0008, { part: PART.axon, sign: 1, dist: 0 });
  const end = a.pts[a.pts.length - 1];
  for (let k = 0; k < 5; k++) B.terminalArbor(end, V(r() - 0.5, r() * 0.6 - 0.2, r() - 0.5).normalize(), 0.09 + r() * 0.06, 0.0007, 3, 0.05);
  return B;
}

function purkinje(seed) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: 0.016, stretch: 1.35, shape: 'flask' };
  const plane = V(0, 0, 1); // fan lies in the local XY plane
  const main = B.grow(V(0, 0.018, 0), V(0, 1, 0), 0.04, 0.005, 0.0038, { tort: 0.04, plane });
  const top = main.pts[main.pts.length - 1];
  for (let k = 0; k < 2; k++) {
    const d = V(k === 0 ? -0.7 : 0.7, 1, 0).normalize();
    B.tree(top, d, 0.08, 0.0032, 5, { spread: 0.5, shrink: 0.8, plane, tort: 0.2, bifurcate: 1, gravity: V(0, 0.4, 0) });
  }
  B.axon(V(0, -0.016, 0), V(0, -1, 0), 0.5, { collaterals: 1, collateralLen: 0.12, internode: 0.05 });
  return B;
}

function granule(seed) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: 0.0045, stretch: 1, shape: 'round' };
  for (let k = 0; k < 4; k++) {
    const d = V(r() - 0.5, r() - 0.6, r() - 0.5).normalize();
    B.grow(d.clone().multiplyScalar(0.004), d, 0.016 + r() * 0.008, 0.0008, 0.0005, { tort: 0.2 });
  }
  // ascending axon that splits into a T-shaped parallel fiber
  const asc = B.grow(V(0, 0.004, 0), V(0, 1, 0), 0.3, 0.0005, 0.0005, { part: PART.axon, sign: 1, tort: 0.03 });
  const t = asc.pts[asc.pts.length - 1];
  B.grow(t, V(1, 0, 0), 0.35, 0.0005, 0.0004, { part: PART.axon, sign: 1, dist: 0.3, tort: 0.02 });
  B.grow(t, V(-1, 0, 0), 0.35, 0.0005, 0.0004, { part: PART.axon, sign: 1, dist: 0.3, tort: 0.02 });
  return B;
}

function multipolar(seed) {
  const B = new Builder(seed);
  const r = B.r;
  B.soma = { radius: 0.014, stretch: 1.2, shape: 'round' };
  const n = 4 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const d = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    B.tree(d.clone().multiplyScalar(0.011), d, 0.14 + r() * 0.08, 0.0028, 2, { spread: 0.45, shrink: 0.7, tort: 0.16 });
  }
  B.axon(V(0, -0.014, 0), V(0, -1, 0), 0.6, { collaterals: 1 });
  return B;
}

export const PROTOTYPES = [
  { type: TYPE.pyramidal, make: (s) => pyramidal(s, { apical: 1.0, basal: 0.22 }), seed: 11, name: 'Piramidal nöron' },
  { type: TYPE.pyramidal, make: (s) => pyramidal(s, { apical: 1.0, basal: 0.2, somaR: 0.012 }), seed: 23, name: 'Piramidal nöron' },
  { type: TYPE.pyramidal, make: (s) => pyramidal(s, { apical: 1.0, basal: 0.26, somaR: 0.016 }), seed: 37, name: 'Büyük piramidal nöron' },
  { type: TYPE.pyramidal, make: (s) => pyramidal(s, { apical: 1.0, basal: 0.18, somaR: 0.011 }), seed: 41, name: 'Piramidal nöron' },
  { type: TYPE.stellate, make: stellate, seed: 53, name: 'Dikensi yıldız hücre' },
  { type: TYPE.stellate, make: stellate, seed: 59, name: 'Dikensi yıldız hücre' },
  { type: TYPE.basket, make: basket, seed: 61, name: 'Sepet hücresi (internöron)' },
  { type: TYPE.basket, make: basket, seed: 67, name: 'Sepet hücresi (internöron)' },
  { type: TYPE.purkinje, make: purkinje, seed: 71, name: 'Purkinje hücresi' },
  { type: TYPE.purkinje, make: purkinje, seed: 79, name: 'Purkinje hücresi' },
  { type: TYPE.granule, make: granule, seed: 83, name: 'Granül hücre' },
  { type: TYPE.multipolar, make: multipolar, seed: 89, name: 'Multipolar nöron' },
  { type: TYPE.multipolar, make: multipolar, seed: 97, name: 'Multipolar nöron' },
];

// ---------------------------------------------------------------- geometry
function somaGeometry(soma, detail, inspect) {
  let g = new THREE.IcosahedronGeometry(1, inspect ? 12 : detail);
  if (inspect) {
    // Weld before shrinking to millimeters so adjacent faces share smooth normals.
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
  }
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (soma.shape === 'pyramid') {
      // tapering toward the apical pole
      const t = (y + 1) / 2;
      const w = 1.05 - t * 0.55;
      x *= w; z *= w; y *= soma.stretch * 0.8;
      if (y > 0) y *= 1.15;
    } else if (soma.shape === 'flask') {
      const t = (y + 1) / 2;
      const w = 1.0 - Math.pow(t, 2.5) * 0.45;
      x *= w; z *= w * 0.85; y *= soma.stretch;
    } else {
      y *= soma.stretch;
    }
    const r = inspect ? soma.radius * (1 + .031 * Math.sin(6*x + 2*y) * Math.cos(7*z - y)
      + .016 * Math.cos(13*y + 5*z) * Math.sin(7*x + 4*z)) : soma.radius;
    p.setXYZ(i, x * r, y * r, z * r);
  }
  g.computeVertexNormals();
  return g;
}

// Round the ends of each sheath down to the exposed axon. Extra rings are
// confined to the first and last few micrometers of the inspected internode.
function sheathRings(br) {
  const last = br.pts.length - 1;
  const step = (br.dist1 - br.dist0) / last;
  const width = Math.min(.0058, step * .94);
  const rings = [];
  const add = (index, side, t) => {
    const offset = width * t / step * side;
    const p = br.pts[index].clone().lerp(br.pts[index + side], Math.abs(offset));
    const r = .39 + .61 * Math.sin(Math.sqrt(t) * Math.PI / 2);
    rings.push({ p, u: (index + offset) / last, r: br.radii[index] * r });
  };
  const steps = [0, .015, .055, .13, .24, .4, .62, 1];
  for (const t of steps) add(0, 1, t);
  for (let i = 1; i < last; i++) rings.push({ p: br.pts[i], u: i / last, r: br.radii[i] });
  for (const t of steps.reverse()) add(last, -1, t);
  return rings;
}

export function buildNeuronGeometry(B, { radial = 6, somaDetail = 2, nucleus = false, minRadius = 0, radiusScale = 1, radiusMin = 0, terminalBranch = null, distant = false } = {}) {
  const pos = [], nrm = [], dist = [], part = [], idx = [];
  // Only one inspected cell needs local fiber coordinates and physical radii.
  const surface = terminalBranch ? [] : null;
  const inspect = !!surface && !distant;
  const push = (p, n, d, pt, radius, x = 0, y = 0, edge = 0) => {
    pos.push(p.x, p.y, p.z);
    nrm.push(n.x, n.y, n.z);
    dist.push(d);
    part.push(pt);
    if (surface) surface.push(x, y, edge, radius);
  };
  // soma
  const sg = somaGeometry(B.soma, somaDetail, inspect);
  const sp = sg.attributes.position, sn = sg.attributes.normal;
  const base = pos.length / 3;
  for (let i = 0; i < sp.count; i++) push(V(sp.getX(i), sp.getY(i), sp.getZ(i)), V(sn.getX(i), sn.getY(i), sn.getZ(i)), 0, PART.soma, B.soma.radius);
  const si = sg.index ? sg.index.array : [...Array(sp.count).keys()];
  for (let i = 0; i < si.length; i++) idx.push(base + si[i]);
  if (nucleus) {
    const ng = new THREE.SphereGeometry(B.soma.radius * .45, inspect ? 56 : 14, inspect ? 36 : 10);
    const np = ng.attributes.position, nn = ng.attributes.normal;
    const b2 = pos.length / 3;
    for (let i = 0; i < np.count; i++) push(V(np.getX(i), np.getY(i) + B.soma.radius * 0.05, np.getZ(i)), V(nn.getX(i), nn.getY(i), nn.getZ(i)), 0, PART.nucleus, B.soma.radius * .45);
    const ni = ng.index ? ng.index.array : [...Array(np.count).keys()];
    for (let i = 0; i < ni.length; i++) idx.push(b2 + ni[i]);
  }
  // Keep the final branch identifiable when fading neighboring tissue in the lesson.
  let branchStart = 0, branchEnd = 0;
  const T = V(), N = V(), Bn = V(), prevT = V(), tmp = V();
  for (const br of B.branches) {
    const sheath = inspect && br.part === PART.myelin ? sheathRings(br) : null;
    const pts = sheath ? sheath.map(ring => ring.p) : br.pts;
    const n = pts.length;
    if (br.radii[0] < minRadius) continue;
    const segs = br.part === PART.myelin ? radial + 2 : br.radii[0] < 0.0009 ? Math.max(4, radial - 2) : radial;
    const start = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      T.subVectors(b, a).normalize();
      if (i === 0) { tmp.set(Math.abs(T.x) < 0.9 ? 1 : 0, Math.abs(T.x) < 0.9 ? 0 : 1, 0); N.crossVectors(T, tmp).normalize(); }
      else {
        const ax = tmp.crossVectors(prevT, T); const s = ax.length();
        if (s > 1e-6) { ax.multiplyScalar(1 / s); N.applyAxisAngle(ax, Math.asin(Math.min(1, s))); }
      }
      Bn.crossVectors(T, N).normalize();
      prevT.copy(T);
      let rad = Math.max((sheath ? sheath[i].r : br.radii[i]) * radiusScale, radiusMin);
      if (br.part === PART.myelin && !sheath) {
        // rounded internode ends (paranodes)
        const u = i / (n - 1);
        rad *= 0.55 + 0.45 * Math.sin(Math.min(1, Math.min(u, 1 - u) * 6) * Math.PI / 2);
      }
      if (!surface && i === n - 1 && br.part === PART.dendrite) rad *= 0.6;
      const u = sheath ? sheath[i].u : i / (n - 1);
      const d = (br.dist0 + (br.dist1 - br.dist0) * u) * br.sign;
      const edge = br.part === PART.myelin ? Math.min(u, 1 - u) * (br.dist1 - br.dist0) : 0;
      const center = pts[i].clone();
      if (surface && br.dist0 === 0 && i === 0) {
        // Tuck open tube roots into the cytoplasm, outside the nucleus.
        center.setLength(B.soma.radius * .68);
        if (B.soma.shape === 'pyramid' && center.y < 0) center.y *= 1.6;
        rad *= .89;
      } else if (surface && !i && (br.part === PART.dendrite || br.part === PART.axon)) {
        center.addScaledVector(T, -.65 * rad);
      }
      let slope = 0;
      if (sheath) {
        const dr = sheath[Math.min(i+1,n-1)].r - sheath[Math.max(i-1,0)].r;
        slope = dr * radiusScale / a.distanceTo(b);
      }
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const c = Math.cos(ang), sn2 = Math.sin(ang);
        const nn = V(N.x * c + Bn.x * sn2, N.y * c + Bn.y * sn2, N.z * c + Bn.z * sn2);
        const width = surface ? rad * (1 + .035 * Math.sin(ang*3 + d*250) + .018 * Math.cos(ang*5 - d*526)) : rad;
        const p = center.clone().addScaledVector(nn, width);
        if (sheath) nn.addScaledVector(T, -slope).normalize();
        const root = br.dist0 === 0 && !i;
        push(p, nn, d, br.part, rad, c, sn2, root ? -1 : edge);
      }
    }
    // Cap open dendrite tips with a rounded continuation at forks.
    if (inspect && br.part === PART.dendrite) {
      const radius = br.radii.at(-1) * radiusScale;
      const end = pts.at(-1);
      const tip = n * segs + start;
      for (let j = 1; j <= 3; j++) {
        const angle = j * Math.PI / 6;
        for (let k = 0; k < segs; k++) {
          const a = 2 * Math.PI * k / segs;
          const x = Math.cos(a)*Math.cos(angle), y = Math.sin(a)*Math.cos(angle);
          const normal = T.clone().multiplyScalar(Math.sin(angle)).addScaledVector(N,x).addScaledVector(Bn,y);
          const v = tip + (j-2)*segs + k, next = v + (k+1 === segs ? 1-segs : 1);
          push(end.clone().addScaledVector(normal,radius), normal, -br.dist1, br.part, radius,x,y);
          idx.push(v, next, v+segs, next, next+segs, v+segs);
        }
      }
    }
    if (br === terminalBranch) { branchStart = start; branchEnd = pos.length / 3; }
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < segs; s++) {
      const a = start + i * segs + s, b = start + i * segs + ((s + 1) % segs);
      idx.push(a, b, a + segs, b, b + segs, a + segs);
    }
  }
  // boutons
  for (const bt of B.boutons) {
    const radius = Math.max(bt.r * radiusScale, radiusMin * 1.6);
    const g = new THREE.IcosahedronGeometry(radius, inspect ? 3 : 1);
    const gp = g.attributes.position, gn = g.attributes.normal;
    const b0 = pos.length / 3;
    for (let i = 0; i < gp.count; i++) push(V(gp.getX(i) + bt.p.x, gp.getY(i) + bt.p.y, gp.getZ(i) + bt.p.z), V(gn.getX(i), gn.getY(i), gn.getZ(i)), bt.dist, PART.bouton, radius);
    const gi = g.index ? g.index.array : [...Array(gp.count).keys()];
    for (let i = 0; i < gi.length; i++) idx.push(b0 + gi[i]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('aDist', new THREE.Float32BufferAttribute(dist, 1));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  if (surface) {
    geo.setAttribute('aSurface', new THREE.Float32BufferAttribute(surface, 4));
    // Opaque interior, then the translucent cell membrane. Only the soma
    // needs a second face for the background depth used by the fog pass.
    geo.addGroup(si.length, idx.length - si.length, 0);
    geo.addGroup(0, si.length, 1);
    geo.addGroup(0, si.length, 2);
    const mask = new Uint8Array(part.length);
    mask.fill(1, branchStart, branchEnd);
    geo.setAttribute('aTerminalBranch', new THREE.BufferAttribute(mask, 1));
  }
  geo.setIndex(idx);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function extentOf(B) {
  let e = B.soma.radius * 2;
  let maxD = 0, minD = 0;
  for (const br of B.branches) for (const p of br.pts) e = Math.max(e, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z));
  for (const br of B.branches) { if (br.sign < 0) minD = Math.max(minD, br.dist1); else maxD = Math.max(maxD, br.dist1); }
  return { extent: e, dendriteLength: minD, axonLength: maxD };
}

export function buildPrototypes() {
  return PROTOTYPES.map((p, i) => {
    const B = p.make(p.seed);
    const geo = buildNeuronGeometry(B, { radial: 6, somaDetail: 2, radiusScale: 0.95 });
    const atlasGeo = buildNeuronGeometry(B, { radial: 4, somaDetail: 1, radiusScale: 2.6, radiusMin: 0.0042 });
    return { ...p, index: i, builder: B, geometry: geo, atlasGeometry: atlasGeo, ...extentOf(B) };
  });
}
