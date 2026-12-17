// Builds every anatomical asset of the viewer from openly licensed scientific data.
//   node tools/build-data.mjs
// Raw inputs are cached in tools/.raw (see tools/SOURCES.md for URLs and licenses).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer';
import { readGifti, readSurface, readNifti, readObj } from './lib/io.mjs';
import { volumeToMesh, labelSampler, invertAffine } from './lib/volume.mjs';
import * as M from './lib/mesh.mjs';
import { voxelize, bakeAO } from './lib/ao.mjs';
import { traceVessels, mulberry32 } from './lib/vessels.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'tools/.raw');
const OUT = path.join(ROOT, 'public/data');
fs.mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// ---------------------------------------------------------------- downloads
const TF = 'https://templateflow.s3.amazonaws.com';
const BP = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST';
const files = [];
for (const h of ['L', 'R']) for (const f of ['pial.surf', 'white.surf', 'sulc.shape', 'curv.shape', 'atlas-Desikan2006_seg-aparc_desc-curated_dseg.label'])
  files.push(`${TF}/tpl-fsaverage/tpl-fsaverage_hemi-${h}_den-164k_${f}.gii`);
files.push(`${TF}/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_atlas-MASSP20_res-1_dseg.nii.gz`);
files.push(`${TF}/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_atlas-Diedrichsen2009_res-1_dseg.nii.gz`);
files.push(`${TF}/tpl-MNI152NLin6Asym/tpl-MNI152NLin6Asym_atlas-HOSPA_seg-th25_res-1_dseg.nii.gz`);
files.push(`${BP}/partof_BP3D_4.0_obj_99.zip`);
fs.mkdirSync(RAW, { recursive: true });
for (const url of files) {
  const dest = path.join(RAW, path.basename(url));
  if (!fs.existsSync(dest)) { log('download', url); execSync(`curl -sfL -o "${dest}" "${url}"`); }
}
const bpDir = path.join(RAW, 'bp3d');
if (!fs.existsSync(bpDir)) execSync(`mkdir -p "${bpDir}" && unzip -o -q -j "${RAW}/partof_BP3D_4.0_obj_99.zip" 'partof_BP3D_4.0_obj_99/FJ17*' 'partof_BP3D_4.0_obj_99/FJ18*' -d "${bpDir}"`);

// ---------------------------------------------------------------- helpers
const MNI305_TO_152 = [0.9975, -0.0073, 0.0176, -0.0429, 0.0146, 1.0009, -0.0024, 1.5496, -0.013, -0.0093, 0.9971, 1.184];
const raw = (f) => path.join(RAW, f);

function meshVolumeCentroid(m) {
  const p = m.positions, idx = m.indices;
  let V = 0, cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const v = (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
    V += v;
    cx += v * (p[a] + p[b] + p[c]) / 4; cy += v * (p[a + 1] + p[b + 1] + p[c + 1]) / 4; cz += v * (p[a + 2] + p[b + 2] + p[c + 2]) / 4;
  }
  return { volume: Math.abs(V), centroid: [cx / V, cy / V, cz / V] };
}

function signedVolume(m) {
  const p = m.positions, idx = m.indices;
  let V = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    V += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return V;
}

function voxelCentroid(vol, test) {
  const [nx, ny, nz] = vol.dims; const A = vol.affine;
  let x = 0, y = 0, z = 0, n = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!test(vol.data[i + j * nx + k * nx * ny])) continue;
    x += A[0] * i + A[1] * j + A[2] * k + A[3]; y += A[4] * i + A[5] * j + A[6] * k + A[7]; z += A[8] * i + A[9] * j + A[10] * k + A[11]; n++;
  }
  return [x / n, y / n, z / n];
}

// Umeyama similarity transform (src -> dst), returns 3x4 row-major
function similarity(src, dst) {
  const n = src.length;
  const ms = [0, 0, 0], md = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { ms[c] += src[i][c] / n; md[c] += dst[i][c] / n; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let vs = 0;
  for (let i = 0; i < n; i++) {
    const a = src[i].map((v, c) => v - ms[c]), b = dst[i].map((v, c) => v - md[c]);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += b[r] * a[c] / n;
    vs += (a[0] ** 2 + a[1] ** 2 + a[2] ** 2) / n;
  }
  // SVD of 3x3 via Jacobi on S^T S
  const { U, D, V } = svd3(S);
  const det = detM(U) * detM(V);
  const E = [1, 1, det < 0 ? -1 : 1];
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) R[r][c] += U[r][k] * E[k] * V[c][k];
  const scale = (D[0] * E[0] + D[1] * E[1] + D[2] * E[2]) / vs;
  const t = [0, 1, 2].map((r) => md[r] - scale * (R[r][0] * ms[0] + R[r][1] * ms[1] + R[r][2] * ms[2]));
  return [scale * R[0][0], scale * R[0][1], scale * R[0][2], t[0], scale * R[1][0], scale * R[1][1], scale * R[1][2], t[1], scale * R[2][0], scale * R[2][1], scale * R[2][2], t[2]];
}
function detM(m) { return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]); }
function svd3(A) {
  // eigen-decomposition of A^T A (Jacobi) -> V, singular values, U = A V / s
  const AtA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) AtA[r][c] += A[k][r] * A[k][c];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const a = AtA.map((r) => r.slice());
  for (let sweep = 0; sweep < 50; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-12) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  const D = [0, 1, 2].map((i) => Math.sqrt(Math.max(a[i][i], 0)));
  const U = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    const col = [0, 1, 2].map((r) => A[r][0] * V[0][i] + A[r][1] * V[1][i] + A[r][2] * V[2][i]);
    const l = Math.hypot(...col) || 1;
    for (let r = 0; r < 3; r++) U[r][i] = col[r] / l;
  }
  return { U, D, V };
}

function valueNoise3(seed) {
  const perm = new Uint8Array(512); const r = mulberry32(seed);
  const p = [...Array(256).keys()].sort(() => r() - 0.5);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const h = (x, y, z) => perm[(perm[(perm[x & 255] + y) & 255] + z) & 255] / 255;
  const f = (t) => t * t * (3 - 2 * t);
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const u = f(x - X), v = f(y - Y), w = f(z - Z);
    const L = (a, b, t) => a + (b - a) * t;
    return L(L(L(h(X, Y, Z), h(X + 1, Y, Z), u), L(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
      L(L(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), L(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v), w) * 2 - 1;
  };
}

// ---------------------------------------------------------------- registries
const regions = []; // {id, mesh, side}
const regionIndex = new Map();
function region(id, extra = {}) {
  if (!regionIndex.has(id)) { regionIndex.set(id, regions.length + 1); regions.push({ id, ...extra }); }
  return regionIndex.get(id);
}
const meshes = []; // {id, part, kind, mesh(MNI), region(Uint16) , sulc, curv, white, aux}

// ---------------------------------------------------------------- cortex
log('cortex');
const DESIKAN = ['unknown', 'bankssts', 'caudalanteriorcingulate', 'caudalmiddlefrontal', 'corpuscallosum', 'cuneus', 'entorhinal', 'fusiform', 'inferiorparietal', 'inferiortemporal', 'isthmuscingulate', 'lateraloccipital', 'lateralorbitofrontal', 'lingual', 'medialorbitofrontal', 'middletemporal', 'parahippocampal', 'paracentral', 'parsopercularis', 'parsorbitalis', 'parstriangularis', 'pericalcarine', 'postcentral', 'posteriorcingulate', 'precentral', 'precuneus', 'rostralanteriorcingulate', 'rostralmiddlefrontal', 'superiorfrontal', 'superiorparietal', 'superiortemporal', 'supramarginal', 'frontalpole', 'temporalpole', 'transversetemporal', 'insula'];
const cortex = {};
for (const h of ['L', 'R']) {
  const pial = readSurface(raw(`tpl-fsaverage_hemi-${h}_den-164k_pial.surf.gii`));
  const white = readSurface(raw(`tpl-fsaverage_hemi-${h}_den-164k_white.surf.gii`));
  const sulc = readGifti(raw(`tpl-fsaverage_hemi-${h}_den-164k_sulc.shape.gii`)).arrays[0].data;
  const curv = readGifti(raw(`tpl-fsaverage_hemi-${h}_den-164k_curv.shape.gii`)).arrays[0].data;
  const lab = readGifti(raw(`tpl-fsaverage_hemi-${h}_den-164k_atlas-Desikan2006_seg-aparc_desc-curated_dseg.label.gii`)).arrays[0].data;
  const n = pial.positions.length / 3;
  const reg = new Uint16Array(n);
  const medial = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const name = lab[i] > 0 && lab[i] < DESIKAN.length ? DESIKAN[lab[i]] : 'medialwall';
    if (name === 'medialwall' || name === 'unknown' || name === 'corpuscallosum') medial[i] = 1;
    reg[i] = region(`ctx.${medial[i] ? 'medialwall' : name}.${h}`, { mesh: `cortex.${h}`, side: h });
  }
  const p = M.transform(pial.positions, MNI305_TO_152);
  const w = M.transform(white.positions, MNI305_TO_152);
  // Sharpen the averaged fsaverage folding: crowns swell slightly, fundi deepen, so sulci
  // read as the narrow clefts of an individual brain. The sulcal pattern itself is unchanged.
  {
    const adj = M.adjacency(pial.indices, n);
    let nrm = M.normals(p, pial.indices);
    const c = M.centroid(p);
    let sgn = 0;
    for (let i = 0; i < n; i += 97) sgn += (p[i * 3] - c[0]) * nrm[i * 3] + (p[i * 3 + 1] - c[1]) * nrm[i * 3 + 1] + (p[i * 3 + 2] - c[2]) * nrm[i * 3 + 2];
    if (sgn < 0) for (let i = 0; i < nrm.length; i++) nrm[i] = -nrm[i];
    const sm = M.smoothScalar(sulc, adj, 3);
    for (let i = 0; i < n; i++) {
      if (medial[i]) continue;
      const s = Math.max(-1, Math.min(1, sm[i] / 1.1));
      const d = 0.3 + 0.55 * Math.max(0, -s) - 0.85 * Math.pow(Math.max(0, s), 1.3);
      for (let k = 0; k < 3; k++) p[i * 3 + k] += nrm[i * 3 + k] * d;
    }
    const pin = medial;
    const sp = M.taubin(p, adj, 1, 0.3, -0.31, pin);
    p.set(sp);
  }
  cortex[h] = { mesh: { positions: p, indices: pial.indices }, white: w, sulc, curv, reg, medial };
}

// ---------------------------------------------------------------- atlas volumes
log('volumes');
const massp = readNifti(raw('tpl-MNI152NLin2009cAsym_atlas-MASSP20_res-1_dseg.nii.gz'));
const cereb = readNifti(raw('tpl-MNI152NLin6Asym_atlas-Diedrichsen2009_res-1_dseg.nii.gz'));
const hospa = readNifti(raw('tpl-MNI152NLin6Asym_atlas-HOSPA_seg-th25_res-1_dseg.nii.gz'));

function atlasMesh(vol, labels, opts = {}) {
  const set = new Set(labels);
  const r = volumeToMesh(vol, (l) => set.has(Math.round(l)), { sigma: opts.sigma ?? 0.75, up: opts.up ?? 2, iso: opts.iso ?? 0.5 });
  if (!r) throw new Error('empty ' + labels);
  let m = M.weld(r.mesh, 1e-5);
  m = M.largestComponents(m, opts.keep ?? 1, opts.minFraction ?? 0.15);
  const adj = M.adjacency(m.indices, m.positions.length / 3);
  m.positions = M.taubin(m.positions, adj, opts.smooth ?? 10);
  return m;
}

function addMesh(id, part, kind, mesh, regionFn, extra = {}) {
  const n = mesh.positions.length / 3;
  const reg = new Uint16Array(n);
  for (let i = 0; i < n; i++) reg[i] = regionFn(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2], i);
  meshes.push({ id, part, kind, mesh, reg, ...extra });
}
const single = (rid, side) => () => region(rid, { side });

const MASSP_SETS = {
  caudate: [[1], [2]], putamen: [[38], [39]], pallidum: [[9, 11], [10, 12]], accumbens: [[40], [41]],
  thalamus: [[13, 60, 62], [14, 61, 63]], stn: [[3], [4]], nigra: [[5], [6]], rednucleus: [[7], [8]],
  amygdala: [[19], [20]], hippocampus: [[42, 44, 46, 48, 50, 52], [43, 45, 47, 49, 51, 53]],
  latventricle: [[15], [16]], habenula: [[36], [37]], claustrum: [[30], [31]],
};
const deepRaw = {};
for (const [key, [l, r]] of Object.entries(MASSP_SETS)) {
  for (const [side, labs] of [['L', l], ['R', r]]) {
    const small = ['stn', 'nigra', 'rednucleus', 'habenula'].includes(key);
    const m = atlasMesh(massp, labs, { up: small ? 3 : 2, sigma: small ? 0.6 : 0.8, smooth: small ? 6 : 10, iso: key === 'claustrum' ? 0.35 : 0.5 });
    deepRaw[`${key}.${side}`] = m;
  }
}
log('deep structures');
for (const [k, m] of Object.entries(deepRaw)) {
  const [key, side] = k.split('.');
  const kind = key === 'latventricle' ? 'ventricle' : 'deep';
  if (key === 'thalamus') {
    const sideLabs = side === 'L' ? [13, 60, 62] : [14, 61, 63];
    const sampler = labelSampler(massp, (l) => sideLabs.includes(Math.round(l)), 2);
    addMesh(`thalamus.${side}`, 'core', kind, m, (x, y, z) => {
      const l = Math.round(sampler(x, y, z));
      return region(l === 60 || l === 61 ? `lgn.${side}` : l === 62 || l === 63 ? `mgn.${side}` : `thalamus.${side}`, { side });
    });
  } else addMesh(`${key}.${side}`, 'core', kind, m, single(`${key}.${side}`, side));
}
for (const [key, labs, up] of [['thirdventricle', [17], 2], ['fourthventricle', [18], 2], ['fornix', [25], 3], ['anteriorcommissure', [54], 3], ['pag', [26, 27], 3]]) {
  const m = atlasMesh(massp, labs, { up, sigma: 0.65, smooth: 8 });
  addMesh(key, key === 'pag' ? 'brainstem' : 'core', key.includes('ventricle') ? 'ventricle' : 'deep', m, single(key, null));
}

// colliculi + nuclei centroids for brainstem labeling
const colliculus = labelSampler(massp, (l) => [32, 33, 34, 35].includes(Math.round(l)), 2);

// ---------------------------------------------------------------- brainstem (+ upper spinal cord)
log('brainstem');
{
  const [nx, ny, nz] = hospa.dims;
  const extra = 30;
  const dims = [nx, ny, nz + extra];
  const data = new Float32Array(dims[0] * dims[1] * dims[2]);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (Math.round(hospa.data[i + j * nx + k * nx * ny]) === 8) data[i + j * nx + (k + extra) * nx * ny] = 1;
  }
  // cord: continue the lowest slice downward, tapering slightly and drifting posteriorly
  let kmin = 0;
  outer: for (; kmin < nz; kmin++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (Math.round(hospa.data[i + j * nx + kmin * nx * ny]) === 8) break outer;
  const base = [];
  let cx = 0, cy = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (Math.round(hospa.data[i + j * nx + (kmin + 1) * nx * ny]) === 8) { base.push([i, j]); cx += i; cy += j; }
  cx /= base.length; cy /= base.length;
  log('brainstem lowest slice', kmin, 'base voxels', base.length);
  let rx = 0, ry = 0;
  for (const [i, j] of base) { rx = Math.max(rx, Math.abs(i - cx)); ry = Math.max(ry, Math.abs(j - cy)); }
  for (let k = 0; k < kmin + extra; k++) {
    const depth = kmin + extra - k; // voxels below the lowest labeled slice
    const s = 1 - depth * 0.004;
    const ex = Math.max(3.2, rx * 0.95) * s, ey = Math.max(2.8, ry * 0.9) * s;
    const ccy = cy - depth * 0.2;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (((i - cx) / ex) ** 2 + ((j - ccy) / ey) ** 2 <= 1) data[i + j * nx + k * nx * ny] = 1;
    }
  }
  const A = hospa.affine.slice(); A[11] -= extra * A[10];
  const vol = { dims, affine: A, data };
  const m = atlasMesh(vol, [1], { up: 2, sigma: 0.9, smooth: 12 });
  // midbrain / pons / medulla / cord by planes perpendicular to the brainstem axis.
  // Boundaries follow the cross-sectional profile: the pons is the anterior bulge.
  const profile = new Map();
  for (let i = 0; i < m.positions.length; i += 3) {
    const z = Math.round(m.positions[i + 2]);
    const y = m.positions[i + 1];
    const e = profile.get(z) || { min: Infinity, max: -Infinity };
    e.min = Math.min(e.min, y); e.max = Math.max(e.max, y);
    profile.set(z, e);
  }
  const zs = [...profile.keys()].sort((a, b) => b - a);
  const depthAP = zs.map((z) => [z, profile.get(z).max - profile.get(z).min]);
  log('brainstem AP depth profile', depthAP.filter((_, i) => i % 3 === 0).map(([z, d]) => `${z}:${d.toFixed(0)}`).join(' '));
  meshes.push({ id: 'brainstem', part: 'brainstem', kind: 'brainstem', mesh: m, reg: null, profile: depthAP });
}

// ---------------------------------------------------------------- cerebellum
log('cerebellum');
{
  const lobules = [];
  for (let l = 1; l <= 28; l++) lobules.push(l);
  let m = atlasMesh(cereb, lobules, { up: 3, sigma: 0.9, smooth: 14 });
  const sampler = labelSampler(cereb, (l) => l >= 1 && l <= 28, 3);
  const n = m.positions.length / 3;
  const lob = new Uint8Array(n);
  for (let i = 0; i < n; i++) lob[i] = Math.round(sampler(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]));
  // lobule group (ignoring side): used for primary/horizontal fissures
  const group = (l) => [0, 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10][l] || 0;
  let adj = M.adjacency(m.indices, n);
  // BFS distance (rings) to a lobule boundary
  const ring = new Float32Array(n).fill(99);
  const queue = [];
  for (let i = 0; i < n; i++) for (let k = adj.start[i]; k < adj.start[i + 1]; k++) if (group(lob[adj.list[k]]) !== group(lob[i])) { ring[i] = 0; queue.push(i); break; }
  for (let q = 0; q < queue.length; q++) {
    const v = queue[q];
    for (let k = adj.start[v]; k < adj.start[v + 1]; k++) { const w = adj.list[k]; if (ring[w] > ring[v] + 1) { ring[w] = ring[v] + 1; queue.push(w); } }
  }
  // folia: concentric ridges about a transverse axis through the fastigium, warped by noise
  const c4 = voxelCentroid(massp, (l) => Math.round(l) === 18);
  const C = [0, c4[1] - 4, c4[2] - 2];
  const noise = valueNoise3(7);
  const nrm = M.normals(m.positions, m.indices);
  const P = 2.1, depth = 0.6;
  const fol = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
    // folia are transverse folds: fissures are (warped) level sets of the sagittal angle about
    // a transverse axis near the fastigium, converging toward the cerebellar peduncles laterally
    const th = Math.atan2(z - C[2], C[1] - y); // seam lies anteriorly, against the brainstem
    const warp = noise(x * 0.05, y * 0.05, z * 0.05) * 1.6 + noise(x * 0.16, y * 0.16, z * 0.16) * 0.45 + (x * x) * 0.0009;
    const g = (((th * 32) / P + warp) % 1 + 1) % 1;
    const ridge = Math.pow(Math.sin(Math.PI * g), 0.55);
    const fiss = Math.exp(-(ring[i] * ring[i]) / 4.5);
    const d = -depth * (1 - ridge) - 1.9 * fiss;
    fol[i] = 1 - ridge * (1 - fiss);
    for (let c = 0; c < 3; c++) m.positions[i * 3 + c] += nrm[i * 3 + c] * d;
  }
  adj = M.adjacency(m.indices, n);
  m.positions = M.taubin(m.positions, adj, 2, 0.35, -0.37);
  const names = { 6: 'vermis', 9: 'vermis', 12: 'vermis', 15: 'vermis', 18: 'vermis', 21: 'vermis', 24: 'vermis', 27: 'vermis' };
  const regFn = (x, y, z, i) => {
    const l = lob[i];
    if (names[l] || (Math.abs(x) < 5 && l <= 4)) return region('vermis', { side: null });
    return region(x < 0 ? 'cerebellum.L' : 'cerebellum.R', { side: x < 0 ? 'L' : 'R' });
  };
  addMesh('cerebellum', 'cerebellum', 'cerebellum', m, regFn, { auxData: fol });
  for (const [side, l] of [['L', 29], ['R', 30]]) {
    const d = atlasMesh(cereb, [l], { up: 3, sigma: 0.6, smooth: 6 });
    addMesh(`dentate.${side}`, 'cerebellum', 'deep', d, single(`dentate.${side}`, side));
  }
}

// ---------------------------------------------------------------- corpus callosum (midline white matter of HOSPA)
log('corpus callosum');
{
  const fornixS = labelSampler(massp, (l) => Math.round(l) === 25, 1);
  const A = hospa.affine;
  const test = (l, i, j, k) => {
    const lab = Math.round(l);
    if (lab !== 1 && lab !== 12) return false;
    const x = A[0] * i + A[3], y = A[5] * j + A[7], z = A[10] * k + A[11];
    if (Math.abs(x) > 9 || z < -2 || y < -46 || y > 42) return false;
    return !fornixS(x, y, z);
  };
  const r = volumeToMesh(hospa, test, { sigma: 0.85, up: 2 });
  let m = M.largestComponents(M.weld(r.mesh, 1e-5), 1);
  const adj = M.adjacency(m.indices, m.positions.length / 3);
  m.positions = M.taubin(m.positions, adj, 12);
  addMesh('corpuscallosum', 'core', 'whitematter', m, single('corpuscallosum', null));
}

// ---------------------------------------------------------------- BodyParts3D: hypothalamus, pineal, pituitary
log('bodyparts3d alignment');
{
  const obj = (ids) => M.merge(ids.map((id) => readObj(fs.readFileSync(path.join(bpDir, `FJ${id}.obj`), 'utf8'))));
  const pairs = [
    [obj([1767]), voxelCentroid(massp, (l) => Math.round(l) === 15)],
    [obj([1814]), voxelCentroid(massp, (l) => Math.round(l) === 16)],
    [obj([1730]), voxelCentroid(massp, (l) => Math.round(l) === 17)],
    [obj([1731]), voxelCentroid(massp, (l) => Math.round(l) === 18)],
    [obj([1759]), voxelCentroid(massp, (l) => [42, 44, 46, 48, 50, 52].includes(Math.round(l)))],
    [obj([1807]), voxelCentroid(massp, (l) => [43, 45, 47, 49, 51, 53].includes(Math.round(l)))],
    [obj([1781, 1830]), voxelCentroid(cereb, (l) => l >= 1 && l <= 28)],
  ];
  const src = pairs.map(([m]) => meshVolumeCentroid(m).centroid);
  const dst = pairs.map(([, c]) => c);
  const T = similarity(src, dst);
  const res = src.map((s, i) => { const p = M.transform(Float32Array.from(s), T); return Math.hypot(p[0] - dst[i][0], p[1] - dst[i][1], p[2] - dst[i][2]).toFixed(1); });
  log('BP3D->MNI residuals (mm)', res.join(' '), 'scale', Math.hypot(T[0], T[4], T[8]).toFixed(3));
  for (const [id, ids, kind] of [['hypothalamus', [1760, 1808, 1780, 1828], 'deep'], ['pineal', [1795], 'deep'], ['pituitary', [1796], 'deep']]) {
    let m = M.weld(obj(ids), 1e-4);
    m.positions = M.transform(m.positions, T);
    const adj = M.adjacency(m.indices, m.positions.length / 3);
    m.positions = M.taubin(m.positions, adj, 4);
    addMesh(id, 'core', kind, m, single(id, null));
  }
}

// ---------------------------------------------------------------- aqueduct + interventricular foramina (schematic tubes)
function tube(points, radius, seg = 10) {
  const pos = [], idx = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i], q = points[Math.min(i + 1, n - 1)], o = points[Math.max(i - 1, 0)];
    const t = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    const tl = Math.hypot(...t); t[0] /= tl; t[1] /= tl; t[2] /= tl;
    let a = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = [t[1] * a[2] - t[2] * a[1], t[2] * a[0] - t[0] * a[2], t[0] * a[1] - t[1] * a[0]];
    const ul = Math.hypot(...u); u[0] /= ul; u[1] /= ul; u[2] /= ul;
    const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    const r = typeof radius === 'function' ? radius(i / (n - 1)) : radius;
    for (let s = 0; s < seg; s++) {
      const ang = (s / seg) * Math.PI * 2;
      const c = Math.cos(ang), sn = Math.sin(ang);
      pos.push(p[0] + (u[0] * c + v[0] * sn) * r, p[1] + (u[1] * c + v[1] * sn) * r, p[2] + (u[2] * c + v[2] * sn) * r);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < seg; s++) {
    const a = i * seg + s, b = i * seg + ((s + 1) % seg), c = a + seg, d = b + seg;
    idx.push(a, c, b, b, c, d);
  }
  // caps
  for (const [ring, flip] of [[0, true], [n - 1, false]]) {
    const ci = pos.length / 3;
    pos.push(...points[ring]);
    for (let s = 0; s < seg; s++) {
      const a = ring * seg + s, b = ring * seg + ((s + 1) % seg);
      if (flip) idx.push(ci, a, b); else idx.push(ci, b, a);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
function bezier(a, b, c, n = 16) {
  const out = [];
  for (let i = 0; i <= n; i++) { const t = i / n; out.push([0, 1, 2].map((k) => (1 - t) ** 2 * a[k] + 2 * (1 - t) * t * b[k] + t * t * c[k])); }
  return out;
}
function extreme(m, f) { let best = null, bv = -Infinity; for (let i = 0; i < m.positions.length; i += 3) { const p = [m.positions[i], m.positions[i + 1], m.positions[i + 2]]; const v = f(p); if (v > bv) { bv = v; best = p; } } return best; }
{
  const v3 = meshes.find((m) => m.id === 'thirdventricle').mesh;
  const v4 = meshes.find((m) => m.id === 'fourthventricle').mesh;
  const a = extreme(v3, (p) => -p[1] * 0.6 - p[2]); // posterior-inferior of 3rd ventricle
  const b = extreme(v4, (p) => p[2] + p[1] * 0.4); // rostral tip of 4th ventricle
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 3, (a[2] + b[2]) / 2 + 1];
  addMesh('aqueduct', 'core', 'ventricle', tube(bezier(a, mid, b, 18), (t) => 0.85 + 0.25 * Math.sin(t * Math.PI), 10), single('aqueduct', null));
  for (const side of ['L', 'R']) {
    const lv = meshes.find((m) => m.id === `latventricle.${side}`).mesh;
    const sgn = side === 'L' ? -1 : 1;
    const top3 = extreme(v3, (p) => p[2] + p[1] * 0.7);
    const fr = extreme(lv, (p) => -Math.abs(p[0] - sgn * 6) * 2 - Math.abs(p[1] - top3[1] - 2) * 2 - Math.abs(p[2] - top3[2] - 6));
    addMesh(`monro.${side}`, 'core', 'ventricle', tube(bezier(top3, [(top3[0] + fr[0]) / 2, (top3[1] + fr[1]) / 2 + 1, (top3[2] + fr[2]) / 2], fr, 8), 1.1, 10), single('thirdventricle', null));
  }
}

// ---------------------------------------------------------------- brainstem labeling (needs profile)
{
  const bs = meshes.find((m) => m.id === 'brainstem');
  const prof = bs.profile; // [z, AP depth] from top to bottom
  // pons: contiguous run of the deepest AP extent; midbrain above, medulla below, cord below foramen magnum (~ -62)
  const maxD = Math.max(...prof.map(([, d]) => d));
  const ponsZ = prof.filter(([z, d]) => d > maxD * 0.83 && z < -5 && z > -55).map(([z]) => z);
  const ponsTop = Math.max(...ponsZ) + 1, ponsBot = Math.min(...ponsZ) - 1;
  log('pons z range', ponsTop, ponsBot);
  const tilt = 0.35; // boundary planes lean with the brainstem axis
  const cordZ = -64;
  bs.reg = new Uint16Array(bs.mesh.positions.length / 3);
  for (let i = 0; i < bs.reg.length; i++) {
    const x = bs.mesh.positions[i * 3], y = bs.mesh.positions[i * 3 + 1], z = bs.mesh.positions[i * 3 + 2];
    const zz = z - tilt * (y + 25);
    let id;
    const col = Math.round(colliculus(x, y, z));
    if (col === 34 || col === 35) id = 'superiorcolliculus';
    else if (col === 32 || col === 33) id = 'inferiorcolliculus';
    else if (zz > ponsTop) id = 'midbrain';
    else if (zz > ponsBot) id = 'pons';
    else if (z > cordZ) id = 'medulla';
    else id = 'spinalcord';
    bs.reg[i] = region(id, { side: null });
  }
}
// brainstem internal nuclei
for (const [key, [l, r]] of Object.entries({ nigra: [5, 6], rednucleus: [7, 8], stn: [3, 4] })) {
  for (const m of meshes) if (m.id === `${key}.L` || m.id === `${key}.R`) m.part = key === 'stn' ? 'core' : 'brainstem';
}

// ---------------------------------------------------------------- cortex meshes + vessels
log('cortex attributes');
const vesselsAll = [];
for (const h of ['L', 'R']) {
  const c = cortex[h];
  const n = c.mesh.positions.length / 3;
  const adj = M.adjacency(c.mesh.indices, n);
  const nrm = M.normals(c.mesh.positions, c.mesh.indices);
  // arachnoid envelope: outward-only smoothing that bridges sulci like the arachnoid mater
  let env = Float32Array.from(c.mesh.positions);
  for (let it = 0; it < 40; it++) {
    const sm = M.laplacianStep(env, adj, 0.8);
    for (let i = 0; i < n; i++) {
      const dx = sm[i * 3] - c.mesh.positions[i * 3], dy = sm[i * 3 + 1] - c.mesh.positions[i * 3 + 1], dz = sm[i * 3 + 2] - c.mesh.positions[i * 3 + 2];
      const d = dx * nrm[i * 3] + dy * nrm[i * 3 + 1] + dz * nrm[i * 3 + 2];
      if (d < 0) { sm[i * 3] -= nrm[i * 3] * d; sm[i * 3 + 1] -= nrm[i * 3 + 1] * d; sm[i * 3 + 2] -= nrm[i * 3 + 2] * d; }
    }
    env = sm;
  }
  const envN = M.normals(env, c.mesh.indices);
  const vs = traceVessels({ positions: c.mesh.positions, normals: nrm, adj, sulc: Float32Array.from(c.sulc, (v) => v * 7), isMedialWall: c.medial, side: h === 'L' ? -1 : 1, seed: h === 'L' ? 11 : 23, envelope: env, envNormals: envN });
  log(`vessels ${h}:`, vs.length);
  for (const v of vs) vesselsAll.push({ ...v, part: `hemi.${h}` });
  meshes.push({ id: `cortex.${h}`, part: `hemi.${h}`, kind: 'cortex', mesh: c.mesh, reg: c.reg, white: c.white, sulc: c.sulc, curv: c.curv });
}

// ---------------------------------------------------------------- ambient occlusion
log('ambient occlusion');
const groups = {
  hemiL: meshes.filter((m) => m.id === 'cortex.L'),
  hemiR: meshes.filter((m) => m.id === 'cortex.R'),
  cerebellum: meshes.filter((m) => m.id === 'cerebellum'),
  brainstem: meshes.filter((m) => m.id === 'brainstem'),
};
groups.inner = meshes.filter((m) => !Object.values(groups).flat().includes(m));
for (const [g, list] of Object.entries(groups)) {
  const vox = voxelize(list.map((m) => m.mesh), g === 'inner' ? 0.5 : 0.7);
  for (const m of list) {
    const nrm = M.normals(m.mesh.positions, m.mesh.indices);
    let ao = bakeAO(vox, m.mesh.positions, nrm, { rays: g === 'inner' ? 40 : 56, maxDist: g === 'inner' ? 10 : 28 });
    ao = M.smoothScalar(ao, M.adjacency(m.mesh.indices, m.mesh.positions.length / 3), 2);
    m.ao = ao;
  }
  log('AO', g, list.length);
}

// ---------------------------------------------------------------- per-vertex curvature for non-cortex meshes
for (const m of meshes) {
  const adj = M.adjacency(m.mesh.indices, m.mesh.positions.length / 3);
  const nrm = M.normals(m.mesh.positions, m.mesh.indices);
  m.ucurv = M.smoothScalar(M.curvature(m.mesh.positions, nrm, adj), adj, 2);
}

// ---------------------------------------------------------------- convert to viewer space
for (const m of meshes) {
  m.mesh = { positions: M.mniToView(m.mesh.positions), indices: m.mesh.indices };
  // enforce outward winding (positive signed volume) after the handedness change
  const idx = m.mesh.indices;
  if (signedVolume(m.mesh) < 0) for (let t = 0; t < idx.length; t += 3) { const a = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = a; }
  if (m.white) m.white = M.mniToView(m.white);
}
for (const v of vesselsAll) for (const p of v.points) { const [x, y, z] = p; p[0] = -x; p[1] = z; p[2] = y; }

// ---------------------------------------------------------------- region metadata: centroid, anchor, neighbors
log('regions');
const RN = regions.length + 1;
const acc = Array.from({ length: RN }, () => ({ s: [0, 0, 0], n: 0, verts: [] }));
for (const m of meshes) {
  for (let i = 0; i < m.reg.length; i++) {
    const r = m.reg[i]; const a = acc[r];
    a.s[0] += m.mesh.positions[i * 3]; a.s[1] += m.mesh.positions[i * 3 + 1]; a.s[2] += m.mesh.positions[i * 3 + 2]; a.n++;
    if (a.verts.length < 4000 || Math.random() < 4000 / a.n) a.verts.push([m, i]);
  }
}
const brainCenter = [0, 10, -5];
for (let r = 1; r < RN; r++) {
  const reg = regions[r - 1]; const a = acc[r];
  if (!a.n) { reg.empty = true; continue; }
  reg.centroid = a.s.map((v) => +(v / a.n).toFixed(2));
  reg.vertexCount = a.n;
}
// anchors: most interior vertex of each region (BFS rings from the region border)
for (const m of meshes) {
  const n = m.mesh.positions.length / 3;
  const adj = M.adjacency(m.mesh.indices, n);
  const nrm = M.normals(m.mesh.positions, m.mesh.indices);
  m.normals = nrm;
  const dist = new Float32Array(n).fill(1e9);
  const q = [];
  for (let i = 0; i < n; i++) for (let k = adj.start[i]; k < adj.start[i + 1]; k++) if (m.reg[adj.list[k]] !== m.reg[i]) { dist[i] = 0; q.push(i); break; }
  for (let h = 0; h < q.length; h++) { const v = q[h]; for (let k = adj.start[v]; k < adj.start[v + 1]; k++) { const w = adj.list[k]; if (dist[w] > dist[v] + 1) { dist[w] = dist[v] + 1; q.push(w); } } }
  const best = new Map();
  for (let i = 0; i < n; i++) {
    const r = m.reg[i];
    const reg = regions[r - 1];
    const c = reg.centroid;
    const p = [m.mesh.positions[i * 3], m.mesh.positions[i * 3 + 1], m.mesh.positions[i * 3 + 2]];
    const out = [c[0] - brainCenter[0], c[1] - brainCenter[1], c[2] - brainCenter[2]];
    const ol = Math.hypot(...out) || 1;
    const facing = (nrm[i * 3] * out[0] + nrm[i * 3 + 1] * out[1] + nrm[i * 3 + 2] * out[2]) / ol;
    const interior = dist[i] >= 1e8 ? 30 : dist[i];
    const score = Math.min(interior, 30) + facing * 6 - (m.sulc ? Math.max(0, m.sulc[i]) * 4 : 0);
    const b = best.get(r);
    if (!b || score > b.score) best.set(r, { score, i, mesh: m.id });
  }
  for (const [r, b] of best) {
    const reg = regions[r - 1];
    if (reg.anchorScore !== undefined && reg.anchorScore >= b.score) continue;
    reg.anchorScore = b.score;
    reg.anchor = [0, 1, 2].map((c) => +m.mesh.positions[b.i * 3 + c].toFixed(2));
    reg.normal = [0, 1, 2].map((c) => +nrm[b.i * 3 + c].toFixed(3));
    reg.mesh = m.id;
  }
}
// neighbors by proximity of surfaces
{
  const cell = 2.5;
  const map = new Map();
  for (let r = 1; r < RN; r++) for (const [m, i] of acc[r].verts) {
    const p = [m.mesh.positions[i * 3], m.mesh.positions[i * 3 + 1], m.mesh.positions[i * 3 + 2]];
    const k = p.map((v) => Math.floor(v / cell)).join(',');
    let s = map.get(k); if (!s) map.set(k, (s = new Set())); s.add(r);
  }
  const nb = Array.from({ length: RN }, () => new Map());
  for (const [k, s] of map) {
    const [x, y, z] = k.split(',').map(Number);
    const near = new Set();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const o = map.get(`${x + dx},${y + dy},${z + dz}`); if (o) for (const r of o) near.add(r); }
    for (const a of s) for (const b of near) if (a !== b) nb[a].set(b, (nb[a].get(b) || 0) + 1);
  }
  for (let r = 1; r < RN; r++) {
    regions[r - 1].neighbors = [...nb[r].entries()].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([b]) => regions[b - 1].id).filter((id) => !id.includes('medialwall'));
  }
}

// ---------------------------------------------------------------- encode
log('encode');
await MeshoptEncoder.ready;
const all = meshes.flatMap((m) => [m.mesh.positions]);
const gmin = [Infinity, Infinity, Infinity], gmax = [-Infinity, -Infinity, -Infinity];
for (const p of all) { const b = M.bbox(p); for (let c = 0; c < 3; c++) { gmin[c] = Math.min(gmin[c], b.min[c]); gmax[c] = Math.max(gmax[c], b.max[c]); } }
for (let c = 0; c < 3; c++) { gmin[c] = Math.floor(gmin[c] - 1); gmax[c] = Math.ceil(gmax[c] + 1); }
const qscale = gmax.map((v, c) => (v - gmin[c]) / 65535);

const LOD = { lite: [], full: [] };
const manifest = { version: 1, bounds: { min: gmin, max: gmax }, quant: { offset: gmin, scale: qscale }, meshes: [], regions: [], sources: 'see /credits.html' };
const chunks = { lite: [], full: [] };
let offsets = { lite: 0, full: 0 };

function pack(m, indices, lodName) {
  // compact to referenced vertices
  const n0 = m.mesh.positions.length / 3;
  const { mesh, remap } = M.compact({ positions: m.mesh.positions, indices });
  const n = mesh.positions.length / 3;
  const inv = new Uint32Array(n);
  for (let i = 0; i < n0; i++) if (remap[i] !== 0xffffffff) inv[remap[i]] = i;
  // cache-friendly reorder
  const [order, unique] = MeshoptEncoder.reorderMesh(mesh.indices, true, false);
  const idx = mesh.indices; // reordered in place
  const vb = new Uint8Array(unique * 16);
  const dv = new DataView(vb.buffer);
  const sulcMin = -1.9, sulcMax = 1.9;
  for (let j = 0; j < n; j++) {
    const v = order[j]; if (v === 0xffffffff || v >= unique) continue;
    const i = inv[j];
    const o = v * 16;
    for (let c = 0; c < 3; c++) dv.setUint16(o + c * 2, Math.round((m.mesh.positions[i * 3 + c] - gmin[c]) / qscale[c]), true);
    dv.setUint16(o + 6, m.reg[i], true);
    const sulc = m.sulc ? (m.sulc[i] - sulcMin) / (sulcMax - sulcMin) : 0.5 - Math.max(-0.5, Math.min(0.5, m.ucurv[i] * 1.5));
    vb[o + 8] = Math.round(Math.max(0, Math.min(1, sulc)) * 255);
    vb[o + 9] = Math.round(Math.max(0, Math.min(1, m.ao[i])) * 255);
    const cv = m.curv ? m.curv[i] * 2.2 : m.ucurv[i] * 1.2;
    vb[o + 10] = Math.round(Math.max(0, Math.min(1, 0.5 + cv * 0.5)) * 255);
    vb[o + 11] = m.auxData ? Math.round(Math.max(0, Math.min(1, m.auxData[i])) * 255) : 0;
    if (m.white) {
      for (let c = 0; c < 3; c++) dv.setInt8(o + 12 + c, Math.max(-127, Math.min(127, Math.round((m.white[i * 3 + c] - m.mesh.positions[i * 3 + c]) / 0.05))));
      vb[o + 15] = 255;
    }
  }
  const ib = new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength);
  const evb = MeshoptEncoder.encodeVertexBuffer(vb, unique, 16);
  const eib = MeshoptEncoder.encodeIndexBuffer(ib, idx.length, 4);
  const rec = { vertexCount: unique, indexCount: idx.length, vb: [offsets[lodName], evb.length], ib: [offsets[lodName] + evb.length, eib.length] };
  chunks[lodName].push(evb, eib);
  offsets[lodName] += evb.length + eib.length;
  return rec;
}

const targets = { cortex: [0.16, 1], cerebellum: [0.12, 0.55], brainstem: [0.25, 1], deep: [0.35, 1], ventricle: [0.35, 1], whitematter: [0.3, 1] };
for (const m of meshes) {
  const [rl, rf] = targets[m.kind] ?? [0.3, 1];
  const n = m.mesh.positions.length / 3;
  const attrs = { data: new Float32Array(n), stride: 1, weights: [0.5] };
  for (let i = 0; i < n; i++) attrs.data[i] = m.sulc ? m.sulc[i] : m.ucurv[i] * 0.3;
  const full = rf < 1 ? await M.simplify(m.mesh, rf, 0.002, attrs) : m.mesh.indices;
  const lite = await M.simplify(m.mesh, rl, 0.02, attrs);
  const rec = { id: m.id, part: m.part, kind: m.kind, hasWhite: !!m.white, lods: {} };
  rec.lods.full = pack(m, Uint32Array.from(full), 'full');
  rec.lods.lite = pack(m, Uint32Array.from(lite), 'lite');
  const b = M.bbox(m.mesh.positions);
  rec.bounds = { min: b.min.map((v) => +v.toFixed(2)), max: b.max.map((v) => +v.toFixed(2)) };
  rec.area = +M.surfaceArea(m.mesh).toFixed(1);
  manifest.meshes.push(rec);
  log(`  ${m.id.padEnd(22)} verts ${n} -> full ${rec.lods.full.vertexCount} / lite ${rec.lods.lite.vertexCount}`);
}
manifest.regions = regions.map((r, i) => ({ index: i + 1, id: r.id, mesh: r.mesh, side: r.side ?? null, centroid: r.centroid, anchor: r.anchor, normal: r.normal, neighbors: r.neighbors, vertexCount: r.vertexCount }));

// vessels: Int16 quantised points (0.01 mm) + radius (0.005 mm)
{
  const head = [];
  const parts = [];
  let total = 0;
  for (const v of vesselsAll) { head.push([v.kind, v.part === 'hemi.L' ? 0 : 1, v.points.length]); total += v.points.length; }
  const buf = new Int16Array(total * 4);
  let o = 0;
  for (const v of vesselsAll) for (const p of v.points) { buf[o++] = Math.round(p[0] * 100); buf[o++] = Math.round(p[1] * 100); buf[o++] = Math.round(p[2] * 100); buf[o++] = Math.round(p[3] * 200); }
  fs.writeFileSync(path.join(OUT, 'vessels.bin'), Buffer.from(buf.buffer));
  manifest.vessels = { count: vesselsAll.length, points: total, list: head };
}

for (const lod of ['lite', 'full']) {
  const total = chunks[lod].reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const c of chunks[lod]) { out.set(c, o); o += c.length; }
  fs.writeFileSync(path.join(OUT, `brain-${lod}.bin`), out);
  log(`brain-${lod}.bin`, (total / 1048576).toFixed(2), 'MB', 'gzip', (zlib.gzipSync(out).length / 1048576).toFixed(2), 'MB');
}
fs.writeFileSync(path.join(OUT, 'brain.json'), JSON.stringify(manifest));
log('done', manifest.meshes.length, 'meshes', regions.length, 'regions');
