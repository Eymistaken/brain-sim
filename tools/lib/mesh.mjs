// Small, dependency-free mesh toolkit for the data build.
import { MeshoptSimplifier } from 'meshoptimizer';

export function vertexCount(m) { return m.positions.length / 3; }

export function adjacency(indices, n) {
  const deg = new Uint32Array(n);
  const seen = new Set();
  const edges = [];
  const add = (a, b) => {
    const key = a < b ? a * n + b : b * n + a;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(a, b);
    deg[a]++; deg[b]++;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    add(a, b); add(b, c); add(c, a);
  }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, n);
  const list = new Uint32Array(start[n]);
  for (let e = 0; e < edges.length; e += 2) {
    const a = edges[e], b = edges[e + 1];
    list[fill[a]++] = b; list[fill[b]++] = a;
  }
  return { start, list };
}

export function laplacianStep(pos, adj, factor, pinned) {
  const n = pos.length / 3;
  const out = new Float32Array(pos.length);
  for (let i = 0; i < n; i++) {
    const s = adj.start[i], e = adj.start[i + 1];
    if (e === s || (pinned && pinned[i])) { out[i * 3] = pos[i * 3]; out[i * 3 + 1] = pos[i * 3 + 1]; out[i * 3 + 2] = pos[i * 3 + 2]; continue; }
    let x = 0, y = 0, z = 0;
    for (let k = s; k < e; k++) { const j = adj.list[k]; x += pos[j * 3]; y += pos[j * 3 + 1]; z += pos[j * 3 + 2]; }
    const inv = 1 / (e - s);
    out[i * 3] = pos[i * 3] + factor * (x * inv - pos[i * 3]);
    out[i * 3 + 1] = pos[i * 3 + 1] + factor * (y * inv - pos[i * 3 + 1]);
    out[i * 3 + 2] = pos[i * 3 + 2] + factor * (z * inv - pos[i * 3 + 2]);
  }
  return out;
}

// Taubin lambda/mu smoothing: removes voxel staircase without shrinking the shape.
export function taubin(pos, adj, iterations = 10, lambda = 0.5, mu = -0.53, pinned) {
  let p = pos;
  for (let i = 0; i < iterations; i++) {
    p = laplacianStep(p, adj, lambda, pinned);
    p = laplacianStep(p, adj, mu, pinned);
  }
  return p;
}

export function normals(pos, indices) {
  const nrm = new Float32Array(pos.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { nrm[v] += nx; nrm[v + 1] += ny; nrm[v + 2] += nz; }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
    nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
  }
  return nrm;
}

// Signed umbrella curvature: >0 convex (crowns), <0 concave (fundi). Units ~ 1/mm.
export function curvature(pos, nrm, adj) {
  const n = pos.length / 3;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = adj.start[i], e = adj.start[i + 1];
    if (e === s) continue;
    let x = 0, y = 0, z = 0, len = 0;
    for (let k = s; k < e; k++) {
      const j = adj.list[k];
      x += pos[j * 3]; y += pos[j * 3 + 1]; z += pos[j * 3 + 2];
      len += Math.hypot(pos[j * 3] - pos[i * 3], pos[j * 3 + 1] - pos[i * 3 + 1], pos[j * 3 + 2] - pos[i * 3 + 2]);
    }
    const inv = 1 / (e - s);
    const dx = x * inv - pos[i * 3], dy = y * inv - pos[i * 3 + 1], dz = z * inv - pos[i * 3 + 2];
    const h = len * inv;
    out[i] = -(dx * nrm[i * 3] + dy * nrm[i * 3 + 1] + dz * nrm[i * 3 + 2]) / Math.max(h * h, 1e-6) * 2;
  }
  return out;
}

export function smoothScalar(values, adj, iterations = 2) {
  let v = Float32Array.from(values);
  const n = v.length;
  for (let it = 0; it < iterations; it++) {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = adj.start[i], e = adj.start[i + 1];
      let acc = v[i];
      for (let k = s; k < e; k++) acc += v[adj.list[k]];
      o[i] = acc / (e - s + 1);
    }
    v = o;
  }
  return v;
}

export function transform(pos, m) {
  // m: 3x4 row-major affine
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

// MNI (RAS, mm) -> viewer space: X = patient left, Y = superior, Z = anterior.
export function mniToView(pos) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = -pos[i];
    out[i + 1] = pos[i + 2];
    out[i + 2] = pos[i + 1];
  }
  return out;
}

export function weld(mesh, eps = 1e-4) {
  const n = mesh.positions.length / 3;
  const map = new Map();
  const remap = new Uint32Array(n);
  const out = [];
  const q = 1 / eps;
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(mesh.positions[i * 3] * q)},${Math.round(mesh.positions[i * 3 + 1] * q)},${Math.round(mesh.positions[i * 3 + 2] * q)}`;
    let id = map.get(key);
    if (id === undefined) { id = out.length / 3; map.set(key, id); out.push(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]); }
    remap[i] = id;
  }
  const idx = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = remap[mesh.indices[t]], b = remap[mesh.indices[t + 1]], c = remap[mesh.indices[t + 2]];
    if (a !== b && b !== c && c !== a) idx.push(a, b, c);
  }
  return { positions: Float32Array.from(out), indices: Uint32Array.from(idx) };
}

export function merge(meshes) {
  let vtotal = 0, itotal = 0;
  for (const m of meshes) { vtotal += m.positions.length; itotal += m.indices.length; }
  const positions = new Float32Array(vtotal);
  const indices = new Uint32Array(itotal);
  let vo = 0, io = 0;
  for (const m of meshes) {
    positions.set(m.positions, vo);
    for (let i = 0; i < m.indices.length; i++) indices[io + i] = m.indices[i] + vo / 3;
    vo += m.positions.length; io += m.indices.length;
  }
  return { positions, indices };
}

// Keep only the largest connected component (removes atlas speckles).
export function largestComponents(mesh, keep = 1, minFraction = 0) {
  const n = mesh.positions.length / 3;
  const adj = adjacency(mesh.indices, n);
  const comp = new Int32Array(n).fill(-1);
  const sizes = [];
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const id = sizes.length;
    let count = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const v = stack.pop(); count++;
      for (let k = adj.start[v]; k < adj.start[v + 1]; k++) {
        const w = adj.list[k];
        if (comp[w] < 0) { comp[w] = id; stack.push(w); }
      }
    }
    sizes.push(count);
  }
  const order = sizes.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]);
  const keepSet = new Set(order.filter((o, r) => r < keep || o[0] >= minFraction * n).slice(0, Math.max(keep, 1)).map((o) => o[1]));
  if (minFraction > 0) for (const [s, i] of order) if (s >= minFraction * n) keepSet.add(i);
  const idx = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    if (keepSet.has(comp[mesh.indices[t]])) idx.push(mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]);
  }
  return compact({ positions: mesh.positions, indices: Uint32Array.from(idx) }).mesh;
}

// Drop unreferenced vertices; returns remap old->new (or 0xffffffff).
export function compact(mesh, extra = []) {
  const n = mesh.positions.length / 3;
  const remap = new Uint32Array(n).fill(0xffffffff);
  let next = 0;
  for (let i = 0; i < mesh.indices.length; i++) {
    const v = mesh.indices[i];
    if (remap[v] === 0xffffffff) remap[v] = next++;
  }
  const positions = new Float32Array(next * 3);
  for (let i = 0; i < n; i++) if (remap[i] !== 0xffffffff) positions.set(mesh.positions.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  const indices = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < indices.length; i++) indices[i] = remap[mesh.indices[i]];
  const extras = extra.map(({ data, size }) => {
    const out = new data.constructor(next * size);
    for (let i = 0; i < n; i++) if (remap[i] !== 0xffffffff) for (let c = 0; c < size; c++) out[remap[i] * size + c] = data[i * size + c];
    return out;
  });
  return { mesh: { positions, indices }, remap, extras };
}

export async function simplify(mesh, ratio, error = 0.01, attrs = null) {
  await MeshoptSimplifier.ready;
  const target = Math.max(3, Math.floor((mesh.indices.length * ratio) / 3) * 3);
  let out;
  if (attrs) {
    [out] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, attrs.data, attrs.stride, attrs.weights, null, target, error, []);
  } else {
    [out] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, target, error, []);
  }
  return out;
}

export function bbox(pos) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) {
    if (pos[i + c] < min[c]) min[c] = pos[i + c];
    if (pos[i + c] > max[c]) max[c] = pos[i + c];
  }
  return { min, max };
}

export function centroid(pos) {
  let x = 0, y = 0, z = 0; const n = pos.length / 3;
  for (let i = 0; i < pos.length; i += 3) { x += pos[i]; y += pos[i + 1]; z += pos[i + 2]; }
  return [x / n, y / n, z / n];
}

export function surfaceArea(mesh) {
  const p = mesh.positions, idx = mesh.indices;
  let a = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const i = idx[t] * 3, j = idx[t + 1] * 3, k = idx[t + 2] * 3;
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2];
    const vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
    a += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return a;
}

// Loop-free midpoint subdivision (each triangle -> 4). Positions only.
export function subdivide(mesh) {
  const pos = Array.from(mesh.positions);
  const cache = new Map();
  const mid = (a, b) => {
    const key = a < b ? a + '_' + b : b + '_' + a;
    let m = cache.get(key);
    if (m === undefined) {
      m = pos.length / 3;
      pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
      cache.set(key, m);
    }
    return m;
  };
  const idx = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t], b = mesh.indices[t + 1], c = mesh.indices[t + 2];
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    idx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
