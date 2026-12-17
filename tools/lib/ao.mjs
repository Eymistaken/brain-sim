// Ambient occlusion baked on a solid voxelization of every closed mesh in the scene.

export function voxelize(meshes, h = 0.75, margin = 6) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], m.positions[i + c]); max[c] = Math.max(max[c], m.positions[i + c]);
  }
  for (let c = 0; c < 3; c++) { min[c] -= margin; max[c] += margin; }
  const dims = [0, 1, 2].map((c) => Math.ceil((max[c] - min[c]) / h) + 1);
  const [nx, ny, nz] = dims;
  const grid = new Uint8Array(nx * ny * nz); // 1 = shell, 2 = exterior, 0 = interior
  const mark = (x, y, z) => {
    const i = Math.floor((x - min[0]) / h), j = Math.floor((y - min[1]) / h), k = Math.floor((z - min[2]) / h);
    grid[i + j * nx + k * nx * ny] = 1;
  };
  for (const m of meshes) {
    const p = m.positions, idx = m.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const lab = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
      const lac = Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]);
      const n = Math.max(1, Math.ceil(Math.max(lab, lac) / (h * 0.45)));
      for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
        const s = u / n, r = v / n, q = 1 - s - r;
        mark(p[a] * q + p[b] * s + p[c] * r, p[a + 1] * q + p[b + 1] * s + p[c + 1] * r, p[a + 2] * q + p[b + 2] * s + p[c + 2] * r);
      }
    }
  }
  // flood exterior
  const stack = [0];
  grid[0] = 2;
  while (stack.length) {
    const i = stack.pop();
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / (nx * ny)) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, y > 0 ? i - nx : -1, y < ny - 1 ? i + nx : -1, z > 0 ? i - nx * ny : -1, z < nz - 1 ? i + nx * ny : -1];
    for (const j of nb) if (j >= 0 && grid[j] === 0) { grid[j] = 2; stack.push(j); }
  }
  const solid = new Uint8Array(grid.length);
  for (let i = 0; i < grid.length; i++) solid[i] = grid[i] !== 2 ? 1 : 0;
  return { solid, dims, min, h };
}

function fibonacciDirs(n) {
  const dirs = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    dirs.push([Math.cos(ga * i) * r, y, Math.sin(ga * i) * r]);
  }
  return dirs;
}

export function bakeAO(vox, positions, nrm, { rays = 64, maxDist = 26 } = {}) {
  const { solid, dims, min, h } = vox;
  const [nx, ny, nz] = dims;
  const dirs = fibonacciDirs(rays);
  const n = positions.length / 3;
  const out = new Float32Array(n);
  const steps = [];
  for (let t = h * 1.1; t < maxDist; t *= 1.09) steps.push(Math.max(t, h * 0.9));
  for (let v = 0; v < n; v++) {
    const px = positions[v * 3], py = positions[v * 3 + 1], pz = positions[v * 3 + 2];
    const nx0 = nrm[v * 3], ny0 = nrm[v * 3 + 1], nz0 = nrm[v * 3 + 2];
    const ox = px + nx0 * h * 1.3, oy = py + ny0 * h * 1.3, oz = pz + nz0 * h * 1.3;
    let occ = 0, wsum = 0;
    for (const d of dirs) {
      const c = d[0] * nx0 + d[1] * ny0 + d[2] * nz0;
      if (c <= 0.02) continue;
      wsum += c;
      for (const t of steps) {
        const i = Math.floor((ox + d[0] * t - min[0]) / h);
        const j = Math.floor((oy + d[1] * t - min[1]) / h);
        const k = Math.floor((oz + d[2] * t - min[2]) / h);
        if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) break;
        if (solid[i + j * nx + k * nx * ny]) { occ += c * (1 - Math.pow(t / maxDist, 0.7)); break; }
      }
    }
    out[v] = 1 - occ / Math.max(wsum, 1e-6);
  }
  return out;
}
