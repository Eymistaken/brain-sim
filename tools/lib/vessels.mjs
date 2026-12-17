// Procedural pial vasculature traced over a real cortical surface.
// The routes are illustrative: they follow the documented territories of the superior
// cerebral veins, Sylvian veins, MCA / ACA / PCA cortical branches and pial microvessels,
// but they are not a segmentation of any individual's vessels.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

class SpatialHash {
  constructor(pos, cell = 3) {
    this.pos = pos; this.cell = cell; this.map = new Map();
    for (let i = 0; i < pos.length / 3; i++) {
      const k = this.key(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      let a = this.map.get(k); if (!a) this.map.set(k, (a = [])); a.push(i);
    }
  }
  key(x, y, z) { return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)},${Math.floor(z / this.cell)}`; }
  nearest(x, y, z, filter) {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    for (let r = 1; r <= 4 && best < 0; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const a = this.map.get(`${cx + dx},${cy + dy},${cz + dz}`);
        if (!a) continue;
        for (const i of a) {
          if (filter && !filter(i)) continue;
          const d = (this.pos[i * 3] - x) ** 2 + (this.pos[i * 3 + 1] - y) ** 2 + (this.pos[i * 3 + 2] - z) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
      }
    }
    return best;
  }
}

export function traceVessels({ positions, normals, adj, sulc, isMedialWall, side, seed, envelope, envNormals }) {
  const rand = mulberry32(seed);
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const N = (i) => [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
  const hash = new SpatialHash(positions, 3);
  const valid = (i) => !isMedialWall[i];
  const vessels = [];
  const s = side; // -1 left, +1 right (MNI x sign)

  let zmax = -Infinity;
  for (let i = 0; i < positions.length / 3; i++) zmax = Math.max(zmax, positions[i * 3 + 2]);

  function walk(start, dir, length, opts) {
    const { sulcW = 0.3, straight = 0.8, jitter = 0.35, curl = 0 } = opts;
    const path = [start];
    let v = start, D = norm(dir), prev = D, len = 0;
    const visited = new Set([start]);
    while (len < length) {
      let best = -1, bestScore = -Infinity;
      const pv = P(v);
      for (let k = adj.start[v]; k < adj.start[v + 1]; k++) {
        const w = adj.list[k];
        if (visited.has(w) || !valid(w)) continue;
        const st = norm([positions[w * 3] - pv[0], positions[w * 3 + 1] - pv[1], positions[w * 3 + 2] - pv[2]]);
        const sc = dot(st, D) + straight * dot(st, prev) + sulcW * Math.tanh(sulc[w] / 6) + jitter * (rand() - 0.5);
        if (sc > bestScore) { bestScore = sc; best = w; }
      }
      if (best < 0) break;
      const pb = P(best);
      const step = [pb[0] - pv[0], pb[1] - pv[1], pb[2] - pv[2]];
      len += Math.hypot(...step);
      prev = norm([prev[0] * 0.6 + step[0], prev[1] * 0.6 + step[1], prev[2] * 0.6 + step[2]]);
      if (curl) {
        const n = N(best);
        const t = cross(n, D);
        D = norm([D[0] + t[0] * curl * (rand() - 0.5), D[1] + t[1] * curl * (rand() - 0.5), D[2] + t[2] * curl * (rand() - 0.5)]);
      }
      visited.add(best);
      path.push(best);
      v = best;
    }
    return path;
  }

  // Smooth, resample and lift a vertex path so the tube rests on the pia (bridging sulci).
  // surface: 0 = pial (follows every fold), 1 = arachnoid envelope (bridges sulci)
  function finalize(path, r0, r1, kind, smoothWin, spacing, surface = 0, sink = 0.55) {
    if (path.length < 4) return null;
    let pts = path.map((i) => {
      const p = P(i);
      if (!surface) return p;
      return [0, 1, 2].map((c) => p[c] + (envelope[i * 3 + c] - p[c]) * surface);
    });
    for (let it = 0; it < smoothWin; it++) {
      const o = pts.map((p) => p.slice());
      for (let i = 1; i < pts.length - 1; i++) for (let c = 0; c < 3; c++) o[i][c] = (pts[i - 1][c] + 2 * pts[i][c] + pts[i + 1][c]) / 4;
      pts = o;
    }
    // resample
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const total = cum[cum.length - 1];
    if (total < spacing * 3) return null;
    const n = Math.max(4, Math.round(total / spacing));
    const out = [];
    let j = 0;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * total;
      while (j < cum.length - 2 && cum[j + 1] < t) j++;
      const f = (t - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-6);
      const p = [0, 1, 2].map((c) => pts[j][c] + (pts[j + 1][c] - pts[j][c]) * f);
      const u = i / n;
      const r = r0 + (r1 - r0) * Math.pow(u, 0.8);
      // lift above the surface
      const vi = hash.nearest(p[0], p[1], p[2]);
      if (vi >= 0) {
        const vp = surface ? [0, 1, 2].map((c) => positions[vi * 3 + c] + (envelope[vi * 3 + c] - positions[vi * 3 + c]) * surface) : P(vi);
        const vn = surface ? [envNormals[vi * 3], envNormals[vi * 3 + 1], envNormals[vi * 3 + 2]] : N(vi);
        const d = (p[0] - vp[0]) * vn[0] + (p[1] - vp[1]) * vn[1] + (p[2] - vp[2]) * vn[2];
        const want = r * sink;
        for (let c = 0; c < 3; c++) p[c] += vn[c] * (want - d);
      }
      out.push([p[0], p[1], p[2], r]);
    }
    return { kind, points: out };
  }

  function grow(start, dir, length, r0, r1, kind, opts, depth = 0) {
    const path = walk(start, dir, length, opts);
    const v = finalize(path, r0, r1, kind, opts.smooth ?? 6, opts.spacing ?? 1.0, opts.surface ?? 0, opts.sink ?? 0.55);
    if (!v) return;
    vessels.push(v);
    if (depth >= (opts.maxDepth ?? 1)) return;
    const branches = opts.branches ?? 0;
    for (let b = 0; b < branches; b++) {
      const at = Math.floor(path.length * (0.18 + 0.7 * rand()));
      const vi = path[Math.min(at, path.length - 2)];
      const n = N(vi);
      const nxt = P(path[Math.min(at + 1, path.length - 1)]);
      const cur = P(vi);
      const t = norm([nxt[0] - cur[0], nxt[1] - cur[1], nxt[2] - cur[2]]);
      const bdir = cross(n, t);
      const sgn = rand() < 0.5 ? -1 : 1;
      const d = norm([t[0] * 0.55 + bdir[0] * sgn, t[1] * 0.55 + bdir[1] * sgn, t[2] * 0.55 + bdir[2] * sgn]);
      const frac = at / path.length;
      const rr = r0 + (r1 - r0) * frac;
      grow(vi, d, length * (0.25 + 0.3 * rand()), rr * 0.62, r1 * 0.7, kind, { ...opts, branches: Math.max(0, branches - 2) }, depth + 1);
    }
  }

  const near = (x, y, z) => hash.nearest(x, y, z, valid);

  // 1) superior cerebral (bridging) veins draining into the superior sagittal sinus
  for (let y = -82; y <= 58; y += 11 + rand() * 5) {
    let best = -1, bz = -Infinity;
    for (let i = 0; i < positions.length / 3; i++) {
      const x = positions[i * 3] * s, yy = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (!valid(i) || x < 3 || x > 15 || Math.abs(yy - y) > 3) continue;
      if (z > bz) { bz = z; best = i; }
    }
    if (best < 0 || bz < zmax - 30) continue;
    const drift = (y > 0 ? -0.25 : 0.2) + (rand() - 0.5) * 0.4;
    grow(best, [s * 1, drift, -0.75], 55 + rand() * 45, 1.35 + rand() * 0.35, 0.32, 0, { sulcW: -0.25, straight: 1.0, jitter: 0.5, smooth: 5, branches: 3, maxDepth: 2, spacing: 1.1, surface: 1, sink: 0.45 });
  }
  // 2) superficial middle cerebral vein + anastomotic veins (Trolard, Labbé)
  const sylv = near(s * 52, -30, 14);
  if (sylv >= 0) {
    grow(sylv, [0, 1, -0.45], 75, 1.15, 0.45, 0, { sulcW: 0.25, straight: 1.1, jitter: 0.3, smooth: 5, branches: 2, spacing: 1.1, surface: 1, sink: 0.45 });
    grow(sylv, [s * 0.2, -0.15, 1], 70, 0.95, 0.5, 0, { sulcW: -0.1, straight: 1.0, jitter: 0.45, smooth: 5, branches: 2, spacing: 1.1, surface: 1, sink: 0.45 });
    grow(sylv, [0, -0.75, -0.7], 60, 0.95, 0.4, 0, { sulcW: -0.1, straight: 1.0, jitter: 0.45, smooth: 5, branches: 2, spacing: 1.1, surface: 1, sink: 0.45 });
  }
  // 3) middle cerebral artery cortical branches leaving the Sylvian fissure
  for (let k = 0; k < 11; k++) {
    const u = k / 10;
    const x = s * (46 + 6 * u), y = 10 - 50 * u, z = -10 + 30 * u;
    const st = near(x, y, z);
    if (st < 0) continue;
    const up = k % 3 !== 2;
    const dir = up ? [s * 0.2, (rand() - 0.5) * 0.7 - 0.2 * u, 1] : [s * 0.15, -0.35 - rand() * 0.4, -1];
    grow(st, dir, 45 + rand() * 40, 0.85, 0.22, 1, { sulcW: 0.9, straight: 0.9, jitter: 0.35, smooth: 4, branches: 3, maxDepth: 2, spacing: 0.9, surface: 0.75, sink: 0.4 });
  }
  // 4) anterior cerebral artery branches on the medial surface
  for (let y = 40; y >= -55; y -= 12 + rand() * 5) {
    const z = 22 + Math.cos((y / 60) * 1.2) * 12;
    const st = hash.nearest(s * 4, y, z, (i) => valid(i) && positions[i * 3] * s < 9);
    if (st < 0) continue;
    grow(st, [s * 0.05, (rand() - 0.5) * 0.6, 1], 30 + rand() * 25, 0.7, 0.2, 1, { sulcW: 0.8, straight: 0.9, jitter: 0.35, smooth: 4, branches: 2, spacing: 0.9, surface: 0.75, sink: 0.4 });
  }
  // 5) posterior cerebral artery branches over the inferior occipitotemporal surface
  for (let k = 0; k < 5; k++) {
    const st = near(s * (18 + k * 5), -30 - k * 6, -14 + k);
    if (st < 0) continue;
    grow(st, [s * (0.1 + rand() * 0.4), -1, 0.15], 40 + rand() * 25, 0.75, 0.22, 1, { sulcW: 0.8, straight: 0.9, jitter: 0.35, smooth: 4, branches: 2, spacing: 0.9, surface: 0.75, sink: 0.4 });
  }
  // 6) pial microvessels everywhere
  const nV = positions.length / 3;
  for (let k = 0; k < 340; k++) {
    let st = (rand() * nV) | 0;
    let tries = 0;
    while (!valid(st) && tries++ < 20) st = (rand() * nV) | 0;
    if (!valid(st)) continue;
    const n = N(st);
    const a = norm(cross(n, [rand() - 0.5, rand() - 0.5, rand() - 0.5]));
    const kind = rand() < 0.55 ? 1 : 0;
    grow(st, a, 6 + rand() * 16, 0.1 + rand() * 0.12, 0.05, kind, { sulcW: 0.35, straight: 0.6, jitter: 1.1, curl: 0.6, smooth: 3, branches: rand() < 0.4 ? 1 : 0, spacing: 0.6, surface: 0, sink: 0.15 });
  }
  return vessels;
}
