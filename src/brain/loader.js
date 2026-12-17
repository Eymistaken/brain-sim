import * as THREE from 'three';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

const BASE = './data/';

export async function loadManifest() {
  const res = await fetch(BASE + 'brain.json');
  if (!res.ok) throw new Error('Model verisi yüklenemedi');
  return res.json();
}

async function fetchBytes(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + ' yüklenemedi');
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Decodes one LOD of every mesh into plain typed arrays.
export async function loadLod(manifest, lod, onProgress) {
  await MeshoptDecoder.ready;
  const bin = await fetchBytes(`${BASE}brain-${lod}.bin`, onProgress);
  const { offset, scale } = manifest.quant;
  const out = {};
  for (const m of manifest.meshes) {
    const rec = m.lods[lod];
    const vcount = rec.vertexCount;
    const raw = new Uint8Array(vcount * 16);
    MeshoptDecoder.decodeVertexBuffer(raw, vcount, 16, bin.subarray(rec.vb[0], rec.vb[0] + rec.vb[1]));
    const idx = new Uint32Array(rec.indexCount);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), rec.indexCount, 4, bin.subarray(rec.ib[0], rec.ib[0] + rec.ib[1]));
    const dv = new DataView(raw.buffer);
    const position = new Float32Array(vcount * 3);
    const region = new Uint16Array(vcount);
    const aux = new Uint8Array(vcount * 4);
    const white = m.hasWhite ? new Float32Array(vcount * 3) : null;
    for (let i = 0; i < vcount; i++) {
      const o = i * 16;
      position[i * 3] = dv.getUint16(o, true) * scale[0] + offset[0];
      position[i * 3 + 1] = dv.getUint16(o + 2, true) * scale[1] + offset[1];
      position[i * 3 + 2] = dv.getUint16(o + 4, true) * scale[2] + offset[2];
      region[i] = dv.getUint16(o + 6, true);
      aux[i * 4] = raw[o + 8]; aux[i * 4 + 1] = raw[o + 9]; aux[i * 4 + 2] = raw[o + 10]; aux[i * 4 + 3] = raw[o + 11];
      if (white) {
        white[i * 3] = position[i * 3] + dv.getInt8(o + 12) * 0.05;
        white[i * 3 + 1] = position[i * 3 + 1] + dv.getInt8(o + 13) * 0.05;
        white[i * 3 + 2] = position[i * 3 + 2] + dv.getInt8(o + 14) * 0.05;
      }
    }
    out[m.id] = { position, index: idx, region, aux, white };
  }
  return out;
}

export function buildGeometry(d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('aRegion', new THREE.BufferAttribute(d.region, 1));
  g.setAttribute('aAux', new THREE.BufferAttribute(d.aux, 4, true));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export async function loadVessels(manifest) {
  const res = await fetch(BASE + 'vessels.bin');
  const buf = new Int16Array(await res.arrayBuffer());
  const list = [];
  let o = 0;
  for (const [kind, hemi, count] of manifest.vessels.list) {
    const pts = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      pts[i * 4] = buf[o++] / 100; pts[i * 4 + 1] = buf[o++] / 100; pts[i * 4 + 2] = buf[o++] / 100; pts[i * 4 + 3] = buf[o++] / 200;
    }
    list.push({ kind, hemi: hemi === 0 ? 'L' : 'R', points: pts });
  }
  return list;
}
