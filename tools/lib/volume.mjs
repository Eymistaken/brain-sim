// Label volume -> smooth closed surface (Gaussian-filtered mask + naive surface nets).

export function invertAffine(m) {
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
  ];
  const t = [m[3], m[7], m[11]];
  return [
    inv[0], inv[1], inv[2], -(inv[0] * t[0] + inv[1] * t[1] + inv[2] * t[2]),
    inv[3], inv[4], inv[5], -(inv[3] * t[0] + inv[4] * t[1] + inv[5] * t[2]),
    inv[6], inv[7], inv[8], -(inv[6] * t[0] + inv[7] * t[1] + inv[8] * t[2]),
  ];
}

function blur1D(src, dst, nx, ny, nz, axis, kernel) {
  const r = (kernel.length - 1) / 2;
  const stride = axis === 0 ? 1 : axis === 1 ? nx : nx * ny;
  const len = axis === 0 ? nx : axis === 1 ? ny : nz;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const pos = axis === 0 ? x : axis === 1 ? y : z;
    const base = x + y * nx + z * nx * ny;
    let acc = 0;
    for (let k = -r; k <= r; k++) {
      const q = pos + k;
      if (q < 0 || q >= len) continue;
      acc += src[base + k * stride] * kernel[k + r];
    }
    dst[base] = acc;
  }
}

export function gaussian3D(field, nx, ny, nz, sigma) {
  if (sigma <= 0) return field;
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = [];
  let sum = 0;
  for (let k = -r; k <= r; k++) { const w = Math.exp(-(k * k) / (2 * sigma * sigma)); kernel.push(w); sum += w; }
  for (let k = 0; k < kernel.length; k++) kernel[k] /= sum;
  const a = new Float32Array(field.length), b = new Float32Array(field.length);
  blur1D(field, a, nx, ny, nz, 0, kernel);
  blur1D(a, b, nx, ny, nz, 1, kernel);
  blur1D(b, a, nx, ny, nz, 2, kernel);
  return a;
}

// Crop a binary mask of the given labels with padding. Returns float field and voxel offset.
export function cropMask(vol, labelTest, pad = 4) {
  const [nx, ny, nz] = vol.dims;
  const lo = [Infinity, Infinity, Infinity], hi = [-1, -1, -1];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = x + y * nx + z * nx * ny;
    if (labelTest(vol.data[i], x, y, z)) {
      if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z;
      if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
    }
  }
  if (hi[0] < 0) return null;
  const o = lo.map((v) => v - pad);
  const d = [hi[0] - lo[0] + 1 + 2 * pad, hi[1] - lo[1] + 1 + 2 * pad, hi[2] - lo[2] + 1 + 2 * pad];
  const f = new Float32Array(d[0] * d[1] * d[2]);
  let count = 0;
  for (let z = 0; z < d[2]; z++) for (let y = 0; y < d[1]; y++) for (let x = 0; x < d[0]; x++) {
    const X = x + o[0], Y = y + o[1], Z = z + o[2];
    if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
    const i = X + Y * nx + Z * nx * ny;
    if (labelTest(vol.data[i], X, Y, Z)) { f[x + y * d[0] + z * d[0] * d[1]] = 1; count++; }
  }
  return { field: f, dims: d, offset: o, count };
}

export function upsample(field, dims, s) {
  const [nx, ny, nz] = dims;
  const mx = (nx - 1) * s + 1, my = (ny - 1) * s + 1, mz = (nz - 1) * s + 1;
  const out = new Float32Array(mx * my * mz);
  const at = (x, y, z) => field[x + y * nx + z * nx * ny];
  for (let z = 0; z < mz; z++) {
    const fz = z / s, z0 = Math.min(Math.floor(fz), nz - 2), tz = fz - z0;
    for (let y = 0; y < my; y++) {
      const fy = y / s, y0 = Math.min(Math.floor(fy), ny - 2), ty = fy - y0;
      for (let x = 0; x < mx; x++) {
        const fx = x / s, x0 = Math.min(Math.floor(fx), nx - 2), tx = fx - x0;
        const c00 = at(x0, y0, z0) * (1 - tx) + at(x0 + 1, y0, z0) * tx;
        const c10 = at(x0, y0 + 1, z0) * (1 - tx) + at(x0 + 1, y0 + 1, z0) * tx;
        const c01 = at(x0, y0, z0 + 1) * (1 - tx) + at(x0 + 1, y0, z0 + 1) * tx;
        const c11 = at(x0, y0 + 1, z0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1, z0 + 1) * tx;
        out[x + y * mx + z * mx * my] = (c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz;
      }
    }
  }
  return { field: out, dims: [mx, my, mz] };
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export function surfaceNets(field, dims, iso = 0.5) {
  const [nx, ny, nz] = dims;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const val = new Float32Array(8);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const [dx, dy, dz] = CORNERS[c];
      const v = field[(x + dx) + (y + dy) * nx + (z + dz) * nx * ny];
      val[c] = v;
      if (v > iso) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of EDGES) {
      const ia = (mask >> a) & 1, ib = (mask >> b) & 1;
      if (ia === ib) continue;
      const t = (iso - val[a]) / (val[b] - val[a]);
      const A = CORNERS[a], B = CORNERS[b];
      sx += A[0] + (B[0] - A[0]) * t; sy += A[1] + (B[1] - A[1]) * t; sz += A[2] + (B[2] - A[2]) * t;
      cnt++;
    }
    cellVert[x + y * cx + z * cx * cy] = pos.length / 3;
    pos.push(x + sx / cnt, y + sy / cnt, z + sz / cnt);
  }
  const idx = [];
  const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= cx || y >= cy || z >= cz ? -1 : cellVert[x + y * cx + z * cx * cy]);
  const p = [0, 0, 0];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const here = field[x + y * nx + z * nx * ny] > iso;
    for (let d = 0; d < 3; d++) {
      const qx = x + (d === 0), qy = y + (d === 1), qz = z + (d === 2);
      if (qx >= nx || qy >= ny || qz >= nz) continue;
      const there = field[qx + qy * nx + qz * nx * ny] > iso;
      if (here === there) continue;
      const u = (d + 1) % 3, v = (d + 2) % 3;
      const q = [];
      for (const [du, dv] of [[-1, -1], [0, -1], [0, 0], [-1, 0]]) {
        p[0] = x; p[1] = y; p[2] = z;
        p[u] += du; p[v] += dv;
        q.push(cell(p[0], p[1], p[2]));
      }
      if (q.some((i) => i < 0)) continue;
      if (here) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

// Grid coordinates of an (upsampled, cropped) field -> world mm via the volume affine.
export function gridToWorld(mesh, affine, offset, s) {
  const p = mesh.positions;
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = offset[0] + p[i] / s, y = offset[1] + p[i + 1] / s, z = offset[2] + p[i + 2] / s;
    out[i] = affine[0] * x + affine[1] * y + affine[2] * z + affine[3];
    out[i + 1] = affine[4] * x + affine[5] * y + affine[6] * z + affine[7];
    out[i + 2] = affine[8] * x + affine[9] * y + affine[10] * z + affine[11];
  }
  let det = affine[0] * (affine[5] * affine[10] - affine[6] * affine[9]) - affine[1] * (affine[4] * affine[10] - affine[6] * affine[8]) + affine[2] * (affine[4] * affine[9] - affine[5] * affine[8]);
  const indices = Uint32Array.from(mesh.indices);
  if (det < 0) for (let t = 0; t < indices.length; t += 3) { const tmp = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = tmp; }
  return { positions: out, indices };
}

export function volumeToMesh(vol, labelTest, { sigma = 0.8, up = 2, iso = 0.5, pad = 4 } = {}) {
  const c = cropMask(vol, labelTest, pad);
  if (!c) return null;
  const blurred = gaussian3D(c.field, c.dims[0], c.dims[1], c.dims[2], sigma);
  const fine = up > 1 ? upsample(blurred, c.dims, up) : { field: blurred, dims: c.dims };
  const grid = surfaceNets(fine.field, fine.dims, iso);
  return { mesh: gridToWorld(grid, vol.affine, c.offset, up), voxels: c.count };
}

// Nearest labeled voxel lookup in world space (searching a small neighborhood).
export function labelSampler(vol, allowed, radius = 3) {
  const inv = invertAffine(vol.affine);
  const [nx, ny, nz] = vol.dims;
  return (x, y, z) => {
    const fx = inv[0] * x + inv[1] * y + inv[2] * z + inv[3];
    const fy = inv[4] * x + inv[5] * y + inv[6] * z + inv[7];
    const fz = inv[8] * x + inv[9] * y + inv[10] * z + inv[11];
    const ix = Math.round(fx), iy = Math.round(fy), iz = Math.round(fz);
    let best = 0, bestD = Infinity;
    for (let dz = -radius; dz <= radius; dz++) for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const X = ix + dx, Y = iy + dy, Z = iz + dz;
      if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
      const l = vol.data[X + Y * nx + Z * nx * ny];
      if (!allowed(l)) continue;
      const d = (X - fx) ** 2 + (Y - fy) ** 2 + (Z - fz) ** 2;
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  };
}
