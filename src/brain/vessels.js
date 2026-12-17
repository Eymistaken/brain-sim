import * as THREE from 'three';
import { NOISE, DEFORM, LIGHTING } from '../gfx/glsl.js';
import { shared } from './tissueMaterial.js';

const vertex = /* glsl */ `
${DEFORM}
in vec2 aInfo; // x: kind (0 vein, 1 artery), y: position along vessel
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vInfo;
out vec3 vObj;
void main() {
  vec3 p = applyDeform(position);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vObj = position;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragment = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
${NOISE}
${LIGHTING}
uniform float uOpacity;
uniform float uTime;
uniform vec3 uLensCenter;
uniform float uLensRadius;
uniform float uLensStrength;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vInfo;
in vec3 vObj;
void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  float artery = vInfo.x;
  // veins: deoxygenated blood seen through a thin wall reads dark purple; arteries are thinner and redder
  vec3 vein = vec3(0.085, 0.022, 0.05);
  vec3 art = vec3(0.26, 0.045, 0.04);
  vec3 albedo = mix(vein, art, artery);
  float n = noised(vObj * 1.3).x;
  albedo *= 0.9 + n * 0.15;
  vec3 sss = vec3(0.6, 0.05, 0.04);
  vec3 col = tissueLight(N, V, uKeyDir, uKeyColor, albedo, sss, 0.36, 0.7, 0.8);
  col += tissueLight(N, V, uFillDir, uFillColor, albedo, sss, 0.42, 0.4, 0.8);
  col += tissueLight(N, V, uRimDir, uRimColor, albedo, sss, 0.4, 0.7, 0.8);
  col += albedo * mix(uGroundColor, uSkyColor, N.y * 0.5 + 0.5) * 1.2;
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  col += softbox(reflect(-V, N)) * F_Schlick(0.03, NoV) * 0.55;
  // blood seen through the vessel wall glows at grazing angles
  col += albedo * vec3(1.2, 0.3, 0.25) * pow(1.0 - NoV, 2.0) * 0.5;
  float alpha = uOpacity;
  if (uLensStrength > 0.0) {
    float m = 1.0 - smoothstep(uLensRadius * 0.4, uLensRadius, distance(vWorldPos, uLensCenter));
    alpha *= 1.0 - m * uLensStrength * 0.85;
  }
  if (alpha < 0.01) discard;
  fragColor = vec4(col, alpha);
}
`;

function tubeGeometry(paths, segments) {
  let vcount = 0, icount = 0;
  for (const p of paths) { const n = p.points.length / 4; vcount += n * segments; icount += (n - 1) * segments * 6; }
  const pos = new Float32Array(vcount * 3);
  const nrm = new Float32Array(vcount * 3);
  const info = new Float32Array(vcount * 2);
  const idx = new Uint32Array(icount);
  let vo = 0, io = 0;
  const T = new THREE.Vector3(), Nn = new THREE.Vector3(), B = new THREE.Vector3(), prevT = new THREE.Vector3(), tmp = new THREE.Vector3();
  for (const p of paths) {
    const pts = p.points;
    const n = pts.length / 4;
    const base = vo;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      T.set(pts[b * 4] - pts[a * 4], pts[b * 4 + 1] - pts[a * 4 + 1], pts[b * 4 + 2] - pts[a * 4 + 2]).normalize();
      if (i === 0) {
        tmp.set(Math.abs(T.x) < 0.9 ? 1 : 0, Math.abs(T.x) < 0.9 ? 0 : 1, 0);
        Nn.crossVectors(T, tmp).normalize();
      } else {
        // parallel transport
        const axis = tmp.crossVectors(prevT, T);
        const s = axis.length();
        if (s > 1e-6) { axis.multiplyScalar(1 / s); Nn.applyAxisAngle(axis, Math.asin(Math.min(1, s))); }
      }
      B.crossVectors(T, Nn).normalize();
      prevT.copy(T);
      const u = i / (n - 1);
      // the traced radii describe the vessel with its sheath; the visible lumen is thinner
      let r = pts[i * 4 + 3] * (p.kind ? 0.5 : 0.6);
      if (i === n - 1 || i === 0) r *= 0.04;
      else if (i === n - 2 || i === 1) r *= 0.7;
      for (let s = 0; s < segments; s++) {
        const ang = (s / segments) * Math.PI * 2;
        const c = Math.cos(ang), sn = Math.sin(ang);
        const nx = Nn.x * c + B.x * sn, ny = Nn.y * c + B.y * sn, nz = Nn.z * c + B.z * sn;
        pos[vo * 3] = pts[i * 4] + nx * r; pos[vo * 3 + 1] = pts[i * 4 + 1] + ny * r; pos[vo * 3 + 2] = pts[i * 4 + 2] + nz * r;
        nrm[vo * 3] = nx; nrm[vo * 3 + 1] = ny; nrm[vo * 3 + 2] = nz;
        info[vo * 2] = p.kind; info[vo * 2 + 1] = u;
        vo++;
      }
    }
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < segments; s++) {
      const a = base + i * segments + s, b = base + i * segments + ((s + 1) % segments);
      const c = a + segments, d = b + segments;
      idx[io++] = a; idx[io++] = b; idx[io++] = c;
      idx[io++] = b; idx[io++] = d; idx[io++] = c;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

export function createVessels(list, segments = 8, minRadius = 0) {
  const byHemi = { L: [], R: [] };
  for (const v of list) {
    if (v.points.length / 4 < 3) continue;
    if (minRadius > 0 && v.points[3] < minRadius) continue;
    byHemi[v.hemi].push(v);
  }
  const out = {};
  for (const h of ['L', 'R']) {
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        ...shared,
        uOpacity: { value: 1 },
        uGrabPoint: { value: new THREE.Vector3() },
        uGrabOffset: { value: new THREE.Vector3() },
        uGrabRadius: { value: 20 },
        uSquash: { value: new THREE.Vector4(0, 1, 0, 0) },
      },
      vertexShader: vertex,
      fragmentShader: fragment,
    });
    const mesh = new THREE.Mesh(tubeGeometry(byHemi[h], segments), mat);
    mesh.name = `vessels.${h}`;
    mesh.userData.vessels = true;
    out[h] = mesh;
  }
  return out;
}
