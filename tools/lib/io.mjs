// Readers for the raw scientific formats used by the data build:
// GIfTI surfaces/labels/shapes, gzipped NIfTI-1 volumes and Wavefront OBJ meshes.
import fs from 'node:fs';
import zlib from 'node:zlib';

function decodeDataArray(attrs, payload) {
  const enc = attrs.Encoding;
  let bytes;
  if (enc === 'GZipBase64Binary') bytes = zlib.inflateSync(Buffer.from(payload.trim(), 'base64'));
  else if (enc === 'Base64Binary') bytes = Buffer.from(payload.trim(), 'base64');
  else if (enc === 'ASCII') {
    const nums = payload.trim().split(/\s+/).map(Number);
    return attrs.DataType.includes('FLOAT') ? Float32Array.from(nums) : Int32Array.from(nums);
  } else throw new Error('Unsupported GIfTI encoding ' + enc);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  switch (attrs.DataType) {
    case 'NIFTI_TYPE_FLOAT32': return new Float32Array(ab);
    case 'NIFTI_TYPE_INT32': return new Int32Array(ab);
    case 'NIFTI_TYPE_UINT8': return new Uint8Array(ab);
    default: throw new Error('Unsupported GIfTI type ' + attrs.DataType);
  }
}

function parseAttrs(s) {
  const out = {};
  for (const m of s.matchAll(/([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

export function readGifti(file) {
  const xml = fs.readFileSync(file, 'utf8');
  const arrays = [];
  for (const m of xml.matchAll(/<DataArray([^>]*)>([\s\S]*?)<\/DataArray>/g)) {
    const attrs = parseAttrs(m[1]);
    const data = m[2].match(/<Data>([\s\S]*?)<\/Data>/);
    arrays.push({ attrs, data: decodeDataArray(attrs, data ? data[1] : '') });
  }
  const labels = {};
  const lt = xml.match(/<LabelTable>([\s\S]*?)<\/LabelTable>/);
  if (lt) {
    for (const m of lt[1].matchAll(/<Label([^>]*)>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/Label>/g)) {
      const a = parseAttrs(m[1]);
      labels[Number(a.Key ?? a.Index)] = m[2].trim();
    }
  }
  return { arrays, labels };
}

export function readSurface(file) {
  const g = readGifti(file);
  const pos = g.arrays.find((a) => a.attrs.Intent === 'NIFTI_INTENT_POINTSET').data;
  const tri = g.arrays.find((a) => a.attrs.Intent === 'NIFTI_INTENT_TRIANGLE').data;
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(tri) };
}

export function readNifti(file) {
  let buf = fs.readFileSync(file);
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const le = dv.getInt32(0, true) === 348;
  const i16 = (o) => dv.getInt16(o, le);
  const f32 = (o) => dv.getFloat32(o, le);
  const dims = [i16(42), i16(44), i16(46)];
  const datatype = i16(70);
  const voxOffset = Math.round(f32(108));
  let slope = f32(112);
  const inter = f32(116);
  if (!slope) slope = 1;
  const sform = i16(254);
  const affine = [];
  if (sform > 0) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) affine.push(f32(280 + r * 16 + c * 4));
  } else {
    // qform fallback (pixdim scaling, identity rotation) is enough for TemplateFlow files
    const px = [f32(80), f32(84), f32(88)];
    affine.push(px[0], 0, 0, f32(268), 0, px[1], 0, f32(272), 0, 0, px[2], f32(276));
  }
  const n = dims[0] * dims[1] * dims[2];
  const data = new Float32Array(n);
  const body = buf.subarray(voxOffset);
  const bdv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let i = 0; i < n; i++) {
    let v;
    switch (datatype) {
      case 2: v = bdv.getUint8(i); break;
      case 4: v = bdv.getInt16(i * 2, le); break;
      case 8: v = bdv.getInt32(i * 4, le); break;
      case 16: v = bdv.getFloat32(i * 4, le); break;
      case 64: v = bdv.getFloat64(i * 8, le); break;
      case 256: v = bdv.getInt8(i); break;
      case 512: v = bdv.getUint16(i * 2, le); break;
      case 768: v = bdv.getUint32(i * 4, le); break;
      default: throw new Error('Unsupported NIfTI datatype ' + datatype);
    }
    data[i] = v * slope + inter;
  }
  return { dims, affine, data };
}

export function readObj(text) {
  const pos = [];
  const idx = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      pos.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('f ')) {
      const p = line.trim().split(/\s+/).slice(1).map((t) => parseInt(t.split('/')[0], 10) - 1);
      for (let k = 1; k + 1 < p.length; k++) idx.push(p[0], p[k], p[k + 1]);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
