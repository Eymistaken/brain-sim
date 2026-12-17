import * as THREE from 'three';
import { buildPrototypes, TYPE, PART, rng } from './morphology.js';
import { DEFORM, NOISE } from '../gfx/glsl.js';
import { shared } from '../brain/tissueMaterial.js';

// ---------------------------------------------------------------------------------------------
// A hierarchical, deterministic population of neurons covering every gray-matter surface.
// Level L adds LEVEL_DENSITY[L]·rho0 neurons/mm² on top of the previous levels; cells of level L
// are S0/2^L mm wide. Growth slows at the finest levels: once a single arbor is larger than the
// view, more cells only pile up in projection instead of adding visible detail. A neuron fades in continuously with its distance to the camera, so zooming
// reveals more cells smoothly and a region always shows the same cells.
// ---------------------------------------------------------------------------------------------

const S0 = 40;
const FINE = 2.5;
const LEVELS = 5;
// like a Golgi stain, only a sparse subset is drawn at the finest scales so single cells stay legible
const LEVEL_DENSITY = [1, 2, 4, 4, 2.5];

export const NEURON_QUALITY = {
  low: { rho0: 0.05, K: 70, always: false, meshBudget: 90, budget: 26000, radial: 4, minPx: 10 },
  medium: { rho0: 0.1, K: 150, always: false, meshBudget: 260, budget: 60000, radial: 5, minPx: 14 },
  high: { rho0: 0.16, K: 260, always: true, meshBudget: 420, budget: 110000, radial: 6, minPx: 22 },
};

const TYPE_COLOR = [
  [0.55, 0.86, 1.0], // pyramidal
  [0.45, 1.0, 0.78], // stellate
  [0.9, 0.52, 1.0], // basket
  [1.0, 0.74, 0.36], // purkinje
  [0.62, 0.72, 1.0], // granule
  [0.86, 0.98, 0.55], // multipolar
];
export const TYPE_COLORS = TYPE_COLOR;

const SENSORY = new Set(['pericalcarine', 'postcentral', 'transversetemporal']);

function hash3(a, b, c) {
  let h = 2166136261 ^ a;
  h = Math.imul(h ^ b, 16777619);
  h = Math.imul(h ^ c, 16777619);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}

function poisson(lambda, r) {
  if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gauss(r)));
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= r(); } while (p > L);
  return k - 1;
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r()); }

const cellKey = (x, y, z) => (x + 512) + (y + 512) * 1024 + (z + 512) * 1048576;

// ---------------------------------------------------------------- sprite shaders (glow pass)
const SPRITE_VERT = /* glsl */ `
${DEFORM}
in vec2 corner;
in vec3 iPos;
in vec3 iAxis;
in vec3 iRight;
in vec4 iP1; // proto, scaleXZ, scaleY, level
in vec4 iP2; // phase, rate, region, meshed
uniform sampler2D uRegionState;
uniform vec4 uCells[16]; // per proto: side cell (u0, v0, uSize) + extent
uniform vec4 uCellsTop[16];
uniform float uCellV;
uniform float uK;
uniform float uAlways;
uniform float uTime;
uniform float uPixel; // pixels per unit at distance 1
uniform float uGlobal;
uniform vec3 uLensCenter;
uniform float uLensRadius;
uniform float uLensStrength;
uniform float uMinPx;
out vec2 vUvSide;
out vec2 vUvTop;
out float vBlend;
out vec3 vColor;
out float vAlpha;
out float vDepth;
out float vLens;
out float vFlash;
out vec2 vCorner;
out float vBlob;
const vec3 TC[6] = vec3[6](vec3(0.55, 0.86, 1.0), vec3(0.45, 1.0, 0.78), vec3(0.9, 0.52, 1.0), vec3(1.0, 0.74, 0.36), vec3(0.62, 0.72, 1.0), vec3(0.86, 0.98, 0.55));
uniform float uProtoType[16];
vec3 hueShift(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
void main() {
  int proto = int(iP1.x + 0.5);
  vec4 cell = uCells[proto];
  vec4 cellT = uCellsTop[proto];
  vec3 p = applyDeform(iPos);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec3 axis = normalize(mat3(modelMatrix) * iAxis);
  vec3 toCam = cameraPosition - wp.xyz;
  float D = length(toCam);
  vec3 V = toCam / D;
  // level fade (continuous with distance)
  float lv = log2(uK / max(D, 1e-4));
  float lev = iP1.w;
  float a = clamp(lv - lev + 0.0, 0.0, 1.0);
  if (lev < 0.5 && uAlways > 0.5) a = max(a, 1.0);
  // size in pixels
  float ext = cell.w * max(iP1.y, iP1.z);
  float px = ext / D * uPixel;
  // hand over to the 3D mesh tier when the neuron is large on screen
  float meshed = iP2.w;
  a *= meshed > 1.5 ? 0.0 : 1.0 - meshed * smoothstep(150.0, 230.0, px);
  // energy-conserving minimum size: sub-pixel neurons become a soft, dim haze instead of noise
  float grow = max(1.0, uMinPx / max(px, 1e-4));
  // cells too small to show their shape are drawn as larger, dimmer soft blobs: overlapping, they
  // merge into a smooth inner glow instead of speckle; the real silhouette takes over as they grow
  vBlob = 1.0 - smoothstep(14.0, 34.0, px);
  a /= grow * grow;
  // seen from afar the whole population is a faint glow, not a field of points
  a *= mix(1.0, 0.2, smoothstep(8.0, 30.0, D));
  vAlpha = a * uGlobal;
  if (vAlpha < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // axial billboard with foreshortening
  vec3 ap = axis - V * dot(axis, V);
  float alen = length(ap);
  vec3 up = alen > 1e-3 ? ap / alen : normalize(cross(V, vec3(0.0, 1.0, 0.0)) + 1e-4);
  vec3 right = normalize(cross(up, V));
  float topw = smoothstep(0.55, 0.95, abs(dot(axis, V)));
  vBlend = topw;
  float sy = mix(max(alen, 0.2), 1.0, topw);
  float sx = 1.0;
  int type = int(uProtoType[proto] + 0.5);
  if (type == 3) {
    vec3 fanN = normalize(mat3(modelMatrix) * cross(iRight, iAxis));
    sx = mix(max(abs(dot(fanN, V)), 0.14), 1.0, topw);
  }
  float E = ext * grow;
  vec3 offset = right * corner.x * E * sx + up * corner.y * E * sy;
  vec4 mv = viewMatrix * vec4(wp.xyz + offset, 1.0);
  gl_Position = projectionMatrix * mv;
  vDepth = -mv.z;
  vCorner = corner;
  vUvSide = cell.xy + (corner * 0.5 + 0.5) * vec2(cell.z, uCellV);
  float sp = iP2.x * 6.2831;
  vec2 rc = mat2(cos(sp), -sin(sp), sin(sp), cos(sp)) * corner * 0.92;
  vUvTop = cellT.xy + (rc * 0.5 + 0.5) * vec2(cellT.z, uCellV);
  int reg = int(iP2.z + 0.5);
  float act = texelFetch(uRegionState, ivec2(reg % 512, reg / 512), 0).b;
  float vis = texelFetch(uRegionState, ivec2(reg % 512, reg / 512), 0).a;
  vAlpha *= vis;
  float rate = iP2.y * (1.0 + act * 5.0);
  float tc = fract(uTime * rate + iP2.x * 17.0);
  vFlash = exp(-tc * 9.0) * (0.6 + act);
  vColor = max(hueShift(TC[type], (fract(iP2.x * 7.31) - 0.5) * 0.9), 0.0);
  float dl = distance(wp.xyz, uLensCenter);
  vLens = (1.0 - smoothstep(uLensRadius * 0.45, uLensRadius, dl)) * uLensStrength;
}
`;

const SPRITE_FRAG = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform sampler2D uAtlas;
uniform sampler2D uDepth;
uniform vec2 uDepthRes;
uniform float uNear;
uniform float uFar;
uniform float uScatter;
uniform float uFog;
uniform float uFogStart;
uniform float uFogDist;
in vec2 vUvSide;
in vec2 vUvTop;
in float vBlend;
in vec3 vColor;
in float vAlpha;
in float vDepth;
in float vLens;
in float vFlash;
in vec2 vCorner;
in float vBlob;
float linDepth(float d) { float z = d * 2.0 - 1.0; return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear)); }
void main() {
  vec4 c = vec4(0.0);
  if (vBlob < 0.999) c = mix(texture(uAtlas, vUvSide), texture(uAtlas, vUvTop), vBlend);
  // soft blob carrying the same average light as the silhouette it stands for
  float blob = exp(-dot(vCorner, vCorner) * 3.2) * 0.42;
  c = mix(c, vec4(vec3(0.8), blob), vBlob);
  float m = c.a;
  if (m < 0.003) discard;
  vec2 uv = gl_FragCoord.xy / uDepthRes;
  float sceneD = linDepth(texture(uDepth, uv).x);
  float thick = vDepth - sceneD;
  float att = thick > 0.0 ? exp(-thick / uScatter) : 1.0;
  att = mix(att, 1.0, vLens);
  vec3 col = vColor * (c.rgb * 0.9 + 0.1) * (1.0 + vFlash * 2.2);
  col += vec3(1.0, 0.82, 0.6) * c.r * vFlash * 1.6;
  float fog = uFog * (1.0 - exp(-max(vDepth - uFogStart, 0.0) / max(uFogDist, 1e-5)));
  fragColor = vec4(col * m * vAlpha * att * (1.0 - fog) * 0.65, 1.0);
}
`;

// ---------------------------------------------------------------- mesh-tier shaders (main pass)
const MESH_VERT = /* glsl */ `
${DEFORM}
in float aDist;
in float aPart;
in vec4 iP2; // phase, rate, region, type
in vec4 iP3; // px threshold hint, level, extent, unused
uniform sampler2D uRegionState;
uniform float uTime;
uniform float uK;
uniform float uAlways;
uniform float uPixel;
uniform float uInflate;
uniform vec3 uLensCenter;
uniform float uLensRadius;
uniform float uLensStrength;
out vec3 vN;
out vec3 vW;
out float vViewZ;
out float vLens;
out float vDist;
out float vPart;
out float vFade;
out float vAct;
out float vPhase;
out float vRate;
flat out int vType;
out vec4 vTissue;
void main() {
  mat4 im = instanceMatrix;
  vTissue = vec4(position, length(im[0].xyz) * .001 * uPixel);
  vec3 c = (im * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  // keep thin processes at least ~half a pixel wide so they never shimmer: inflate along the tube normal
  vec3 cw0 = (modelMatrix * vec4(c, 1.0)).xyz;
  float wpp = distance(cameraPosition, cw0) / uPixel; // world size of one pixel at the cell
  vec3 lnrm = normalize(mat3(im) * normal);
  vec3 lp = (im * vec4(position, 1.0)).xyz + lnrm * (aPart > 0.5 && aPart < 5.5 ? wpp * uInflate : 0.0);
  vec3 d = applyDeform(c) - c;
  vec4 wp = modelMatrix * vec4(lp + d, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(im) * normal);
  vDist = aDist;
  vPart = aPart;
  vec3 cw = (modelMatrix * vec4(c + d, 1.0)).xyz;
  float D = distance(cameraPosition, cw);
  float px = iP3.z / D * uPixel;
  float lv = log2(uK / max(D, 1e-4));
  float a = clamp(lv - iP3.y, 0.0, 1.0);
  if (iP3.y < 0.5 && uAlways > 0.5) a = 1.0;
  vFade = a * smoothstep(140.0, 210.0, px);
  int reg = int(iP2.z + 0.5);
  vec4 st = texelFetch(uRegionState, ivec2(reg % 512, reg / 512), 0);
  vAct = st.b;
  vFade *= st.a;
  vPhase = iP2.x;
  vRate = iP2.y;
  vType = int(iP2.w + 0.5);
  vec4 mv = viewMatrix * wp;
  vViewZ = -mv.z;
  vLens = (1.0 - smoothstep(uLensRadius * 0.45, uLensRadius, distance(wp.xyz, uLensCenter))) * uLensStrength;
  gl_Position = projectionMatrix * mv;
}
`;

const MESH_FRAG = /* glsl */ `
precision highp float;
${NOISE}
in vec4 vTissue;
out highp vec4 fragColor;
uniform float uTime;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uRimDir;
uniform float uFocusFade;
uniform float uNearFade;
uniform sampler2D uDepth;
uniform vec2 uDepthRes;
uniform float uNear;
uniform float uFar;
uniform float uScatter;
uniform float uFog;
uniform float uFogStart;
uniform float uFogDist;
in float vViewZ;
in float vLens;
in vec3 vN;
in vec3 vW;
in float vDist;
in float vPart;
in float vFade;
in float vAct;
in float vPhase;
in float vRate;
flat in int vType;
const vec3 TC[6] = vec3[6](vec3(0.55, 0.86, 1.0), vec3(0.45, 1.0, 0.78), vec3(0.9, 0.52, 1.0), vec3(1.0, 0.74, 0.36), vec3(0.62, 0.72, 1.0), vec3(0.86, 0.98, 0.55));
float linDepth(float d) { float z = d * 2.0 - 1.0; return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear)); }
vec3 hueShift(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a);
  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
float bayer(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[q.x + q.y * 4]) + 0.5) / 16.0;
}
void main() {
  float depth = distance(cameraPosition, vW);
  float fade = vFade * smoothstep(uNearFade * 0.45, uNearFade, depth);
  if (fade < 0.004) discard;
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  if (dot(N, V) < 0.0) N = -N;
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  int part = int(vPart + 0.5);
  // per-cell hue drift, as in multi-label fluorescence images
  vec3 base = max(hueShift(TC[vType], (fract(vPhase * 7.31) - 0.5) * 0.9), 0.0);
  base = mix(vec3(dot(base, vec3(0.3, 0.5, 0.2))), base, 1.35);
  // firing cycle
  float rate = vRate * (1.0 + vAct * 5.0);
  float period = 1.0 / rate;
  float tc = fract(uTime * rate + vPhase * 17.0) * period; // seconds since last spike
  float vAP = 0.9; // illustrative conduction speed in mm per second (slowed for viewing)
  float front = tc * vAP;
  float body = 0.16;
  float emis = 0.2;
  vec3 tint = base;
  if (part == ${PART.soma}) { body = 0.4; emis = 0.75 + exp(-tc * 10.0) * 3.0; tint = mix(base, vec3(1.0), 0.18); }
  else if (part == ${PART.nucleus}) { body = 0.2; emis = 0.25; tint = base * vec3(0.55, 0.6, 1.0); }
  else if (part == ${PART.myelin}) { body = 0.55; emis = 0.06; tint = vec3(0.92, 0.88, 0.8); }
  else if (part == ${PART.node} || part == ${PART.hillock}) { emis = 0.35 + 3.0 * exp(-pow((vDist - front) / 0.03, 2.0)); }
  else if (part == ${PART.axon}) { emis = 0.16 + 2.2 * exp(-pow((vDist - front) / 0.025, 2.0)); }
  else if (part == ${PART.bouton}) { emis = 0.45 + 2.6 * exp(-pow((vDist - front) / 0.04, 2.0)); tint = mix(base, vec3(1.0, 0.8, 0.5), 0.5); }
  else if (part == ${PART.dendrite} || part == ${PART.spine}) {
    // excitatory potentials flowing toward the soma
    float w = pow(max(0.0, sin(-vDist * 55.0 - uTime * (4.0 + vAct * 8.0) + vPhase * 40.0)), 24.0);
    emis = 0.22 + w * (0.6 + vAct * 1.5);
  }
  // rendered additively, like a fluorescence image: thin processes glow along their edges,
  // overlapping arbors add up, the cell body is the brightest part
  float ndl = clamp(dot(N, uKeyDir) * 0.5 + 0.5, 0.0, 1.0);
  float rim = pow(1.0 - NoV, 1.5);
  vec3 col = tint * emis * (0.3 + rim * 1.25 + ndl * 0.25);
  col += tint * body * ndl * 0.18;
  // A single octave only on nearby, unselected cells. Sprites and the
  // atlas keep their original low-cost path, even at full population.
  float coverage = vTissue.w / max(depth, .00001);
  if (uFocusFade > .5 && coverage > 1.6) {
    vec4 grain = noised(vTissue.xyz * 545.);
    float strength = smoothstep(1.6, 6., coverage);
    col *= 1. + strength * (.85*grain.x + .08*grain.y);
  }
  float sceneD = linDepth(texture(uDepth, gl_FragCoord.xy / uDepthRes).x);
  float thick = vViewZ - sceneD;
  float att = thick > 0.0 ? exp(-thick / uScatter) : 1.0;
  att = mix(att, 1.0, vLens);
  float fog = uFog * (1.0 - exp(-max(vViewZ - uFogStart, 0.0) / max(uFogDist, 1e-5)));
  fragColor = vec4(max(col, 0.0) * fade * uFocusFade * att * (1.0 - fog) * 0.6, 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
export class NeuronField {
  constructor(engine, brain) {
    this.engine = engine;
    this.brain = brain;
    this.prototypes = buildPrototypes();
    this.substrates = [];
    this.chunks = new Map();
    this.chunkUse = new Map();
    this.parts = new Map();
    this.quality = NEURON_QUALITY.high;
    this.enabled = true;
    this.tickTimer = 0;
    this.lastCam = new THREE.Vector3(1e9, 0, 0);
    this.visibleCount = 0;
    this.meshCount = 0;
    this.globalAlpha = 1;
    this.focusFade = { value: 1 };
    // the atlas is drawn after the first rendered frames: drawn during start-up it can come out empty
    this.atlasUniform = { value: null };
    this.atlasFrames = 0;
    this.layoutAtlas();
    this.uniforms = {
      uK: { value: 260 },
      uAlways: { value: 1 },
      uPixel: { value: 1000 },
      uGlobal: { value: 1 },
      uScatter: { value: 0.45 },
      uMinPx: { value: 4 },
      uNearFade: { value: 0 },
      uInflate: { value: 0.7 },
      uDepth: { value: null },
      uDepthRes: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
    };
  }

  setQuality(name) {
    this.qualityName = name;
    this.quality = NEURON_QUALITY[name];
    this.uniforms.uK.value = this.quality.K;
    this.uniforms.uAlways.value = this.quality.always ? 1 : 0;
    this.uniforms.uMinPx.value = this.quality.minPx;
    this.chunks.clear();
    this.lastCam.set(1e9, 0, 0);
  }

  // ------------------------------------------------------------ atlas of pre-rendered cells
  // cell placement in the atlas (needed by the sprite materials before the atlas is drawn)
  layoutAtlas() {
    const cellPx = 256, cols = 8;
    const rows = Math.ceil((this.prototypes.length * 2) / cols);
    const W = cellPx * cols, H = cellPx * rows;
    this.atlasDims = { cellPx, cols, rows, W, H };
    this.cells = new Float32Array(16 * 4);
    this.cellsTop = new Float32Array(16 * 4);
    this.protoType = new Float32Array(16);
    this.prototypes.forEach((p, i) => {
      const E = p.extent * 1.02;
      this.protoType[i] = p.type;
      for (let view = 0; view < 2; view++) {
        const slot = i * 2 + view;
        const cx = slot % cols, cy = Math.floor(slot / cols);
        const arr = view === 0 ? this.cells : this.cellsTop;
        arr[i * 4] = (cx * cellPx) / W; arr[i * 4 + 1] = (cy * cellPx) / H; arr[i * 4 + 2] = cellPx / W; arr[i * 4 + 3] = E;
      }
    });
    // cells are square in pixels but the atlas is not square in UV: store per-axis size
    this.cellUV = [cellPx / W, cellPx / H];
  }

  ensureAtlas(attempt) {
    setTimeout(() => {
      this.buildAtlas();
      const px = new Uint8Array(64 * 64 * 4);
      const { cellPx } = this.atlasDims;
      this.engine.renderer.readRenderTargetPixels(this.atlasRT, cellPx / 2 - 32, cellPx / 2 - 32, 64, 64, px);
      let sum = 0;
      for (let i = 3; i < px.length; i += 4) sum += px[i];
      if (sum > 0) this.atlasReady = true;
      else if (attempt < 6) this.ensureAtlas(attempt + 1);
    }, attempt ? 400 : 0);
  }

  // pre-rendered silhouettes of every prototype, side and top view, for the sprite tier
  buildAtlas() {
    const r = this.engine.renderer;
    const { cols, rows, W, H } = this.atlasDims;
    const rt = new THREE.WebGLRenderTarget(W, H, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 0 });
    const scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `in float aPart; out float vPart; out vec3 vN; void main(){ vPart = aPart; vN = normalMatrix * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `precision highp float; out highp vec4 fragColor; in float vPart; in vec3 vN; void main(){ int p = int(vPart + 0.5); float s = p == 0 ? 1.0 : p == 3 ? 0.55 : p == 5 ? 0.9 : 0.62; float rim = 0.7 + 0.3 * abs(normalize(vN).z); fragColor = vec4(vec3(s) * rim, 1.0); }`,
      blending: THREE.AdditiveBlending, depthTest: false, transparent: true,
    });
    // all cells in one scene and one pass: a single multisample resolve and mipmap chain
    const cam = new THREE.OrthographicCamera(0, cols * 2, rows * 2, 0, -10, 10);
    cam.position.set(0, 0, 5);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    this.prototypes.forEach((p, i) => {
      // the atlas geometry has thicker strokes so small sprites stay legible
      const E = p.extent * 1.02;
      for (let view = 0; view < 2; view++) {
        const slot = i * 2 + view;
        const mesh = new THREE.Mesh(p.atlasGeometry, mat);
        mesh.frustumCulled = false;
        mesh.position.set((slot % cols) * 2 + 1, Math.floor(slot / cols) * 2 + 1, 0);
        mesh.scale.setScalar(1 / E);
        if (view === 1) mesh.rotation.x = Math.PI / 2; // seen from above: the cell axis points at the viewer
        scene.add(mesh);
      }
    });
    const prevTarget = r.getRenderTarget();
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(prevTarget);
    this.atlasMat?.dispose();
    this.atlasMat = mat;
    this.atlasRT?.dispose();
    this.atlas = rt.texture;
    this.atlasRT = rt;
    this.atlasUniform.value = rt.texture;
  }

  // ------------------------------------------------------------ substrates from mesh data
  setSubstrates(dataByMesh) {
    this.substrates = [];
    this.chunks.clear();
    const kinds = { cortex: 1, cerebellum: 1, deep: 1, brainstem: 1 };
    for (const [id, entry] of this.brain.meshes) {
      if (!kinds[entry.kind]) continue;
      if (['pineal', 'pituitary', 'habenula.L', 'habenula.R', 'anteriorcommissure', 'fornix', 'corpuscallosum'].includes(id)) continue;
      const d = dataByMesh[id];
      if (!d) continue;
      const geo = entry.mesh.geometry;
      const pos = d.position;
      const nrm = geo.attributes.normal.array;
      const index = geo.index.array;
      const triCount = index.length / 3;
      const area = new Float32Array(triCount);
      const fine = new Map();
      const levelCells = Array.from({ length: LEVELS }, () => new Map());
      const medial = new Uint8Array(this.brain.regions.length + 1);
      for (const r of this.brain.regions) if (r.id.includes('medialwall')) medial[r.index] = 1;
      for (let t = 0; t < triCount; t++) {
        const a = index[t * 3], b = index[t * 3 + 1], c = index[t * 3 + 2];
        if (medial[d.region[a]]) continue;
        const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
        const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
        area[t] = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        const cx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3, cy = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3, cz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
        const fx = Math.floor(cx / FINE), fy = Math.floor(cy / FINE), fz = Math.floor(cz / FINE);
        const k = cellKey(fx, fy, fz);
        let list = fine.get(k);
        if (!list) fine.set(k, (list = []));
        list.push(t);
        for (let L = 0; L < LEVELS; L++) {
          const S = S0 / 2 ** L;
          const kx = Math.floor(cx / S), ky = Math.floor(cy / S), kz = Math.floor(cz / S);
          const lk = cellKey(kx, ky, kz);
          let cell = levelCells[L].get(lk);
          if (!cell) levelCells[L].set(lk, (cell = { L, key: lk, ix: kx, iy: ky, iz: kz, area: 0, min: [kx * S, ky * S, kz * S], S }));
          cell.area += area[t];
        }
      }
      for (const lc of levelCells) for (const cell of lc.values()) {
        // tighten cell center for distance tests
        cell.center = new THREE.Vector3(cell.min[0] + cell.S / 2, cell.min[1] + cell.S / 2, cell.min[2] + cell.S / 2);
      }
      this.substrates.push({ ord: this.substrates.length, id, kind: entry.kind, part: entry.part, pos, white: d.white, nrm, tri: index, region: d.region, area, fine, levelCells, mesh: entry.mesh });
    }
    this.ensureParts();
  }

  ensureParts() {
    for (const part of this.brain.parts.values()) {
      if (this.parts.has(part.id)) continue;
      const uniformsDeform = {
        uGrabPoint: { value: new THREE.Vector3() },
        uGrabOffset: { value: new THREE.Vector3() },
        uGrabRadius: { value: 20 },
        uSquash: { value: new THREE.Vector4(0, 1, 0, 0) },
      };
      // glow sprites (rendered into the half-resolution glow target)
      const max = { 'hemi.L': 70000, 'hemi.R': 70000, cerebellum: 40000, brainstem: 12000, core: 24000 }[part.id] ?? 12000;
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      const attrs = {
        iPos: new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3),
        iAxis: new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3),
        iRight: new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3),
        iP1: new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4),
        iP2: new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4),
      };
      for (const [k, a] of Object.entries(attrs)) { a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(k, a); }
      geo.instanceCount = 0;
      const smat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: {
          ...uniformsDeform,
          uRegionState: shared.uRegionState,
          uCells: { value: this.cellVectors(this.cells) },
          uCellsTop: { value: this.cellVectors(this.cellsTop) },
          uProtoType: { value: Array.from(this.protoType) },
          uCellV: { value: this.cellUV[1] },
          uK: this.uniforms.uK, uAlways: this.uniforms.uAlways, uPixel: this.uniforms.uPixel, uGlobal: this.uniforms.uGlobal,
          uTime: shared.uTime,
          uLensCenter: shared.uLensCenter, uLensRadius: shared.uLensRadius, uLensStrength: shared.uLensStrength,
          uAtlas: this.atlasUniform,
          uDepth: this.uniforms.uDepth, uDepthRes: this.uniforms.uDepthRes, uNear: this.uniforms.uNear, uFar: this.uniforms.uFar,
          uScatter: this.uniforms.uScatter, uMinPx: this.uniforms.uMinPx,
          uFog: this.engine.pipeline.compMat.uniforms.uFog, uFogStart: this.engine.pipeline.compMat.uniforms.uFogStart, uFogDist: this.engine.pipeline.compMat.uniforms.uFogDist,
        },
        vertexShader: SPRITE_VERT,
        fragmentShader: SPRITE_FRAG,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      });
      const sprites = new THREE.Mesh(geo, smat);
      sprites.frustumCulled = false;
      const proxy = new THREE.Group(); // mirrors the part transform inside the glow scene
      proxy.add(sprites);
      this.engine.glowScene.add(proxy);
      // mesh tier: one instanced mesh per prototype, parented to the part
      const meshes = this.prototypes.map((p) => {
        const g = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'aDist', 'aPart']) g.setAttribute(k, p.geometry.attributes[k]);
        g.setIndex(p.geometry.index);
        const im = new THREE.InstancedMesh(g, null, 64);
        g.setAttribute('iP2', new THREE.InstancedBufferAttribute(new Float32Array(64 * 4), 4));
        g.setAttribute('iP3', new THREE.InstancedBufferAttribute(new Float32Array(64 * 4), 4));
        im.material = new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          uniforms: {
            ...uniformsDeform,
            uRegionState: shared.uRegionState, uTime: shared.uTime,
            uK: this.uniforms.uK, uAlways: this.uniforms.uAlways, uPixel: this.uniforms.uPixel,
            uKeyDir: shared.uKeyDir, uKeyColor: shared.uKeyColor, uRimDir: shared.uRimDir,
            uFocusFade: this.focusFade, uNearFade: this.uniforms.uNearFade, uInflate: this.uniforms.uInflate,
            uLensCenter: shared.uLensCenter, uLensRadius: shared.uLensRadius, uLensStrength: shared.uLensStrength,
            uDepth: this.uniforms.uDepth, uDepthRes: this.uniforms.uDepthRes, uNear: this.uniforms.uNear, uFar: this.uniforms.uFar,
            uScatter: this.uniforms.uScatter,
            uFog: this.engine.pipeline.compMat.uniforms.uFog, uFogStart: this.engine.pipeline.compMat.uniforms.uFogStart, uFogDist: this.engine.pipeline.compMat.uniforms.uFogDist,
          },
          vertexShader: MESH_VERT,
          fragmentShader: MESH_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
        });
        // drawn in the glow pass like the sprites: tissue in front attenuates them by its thickness
        im.count = 0;
        im.frustumCulled = false;
        im.visible = false;
        proxy.add(im);
        return im;
      });
      this.parts.set(part.id, { part, sprites, proxy, attrs, meshes, uniformsDeform, count: 0 });
    }
  }

  cellVectors(arr) {
    const out = [];
    for (let i = 0; i < 16; i++) out.push(new THREE.Vector4(arr[i * 4], arr[i * 4 + 1], arr[i * 4 + 2], arr[i * 4 + 3]));
    // atlas is wider than tall: v size differs from u size
    for (const v of out) v.userData = null;
    return out;
  }

  // ------------------------------------------------------------ generation
  chunk(sub, cell) {
    const key = `${sub.ord}:${cell.L}:${cell.key}`;
    let ch = this.chunks.get(key);
    if (ch) return ch;
    const r = rng(hash3(sub.ord * 31 + 7, cell.L * 1009 + 3, cell.key));
    const q = this.quality;
    const density = q.rho0 * LEVEL_DENSITY[cell.L];
    const kindBoost = sub.kind === 'cerebellum' ? 1.6 : sub.kind === 'cortex' ? 1 : 0.5;
    // gather triangles whose centroid lies in this cell
    const S = cell.S;
    const n = Math.round(S / FINE);
    const fx0 = Math.round(cell.min[0] / FINE), fy0 = Math.round(cell.min[1] / FINE), fz0 = Math.round(cell.min[2] / FINE);
    const tris = [];
    let total = 0;
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const list = sub.fine.get(cellKey(fx0 + x, fy0 + y, fz0 + z));
      if (!list) continue;
      for (const t of list) { total += sub.area[t]; tris.push(t, total); }
    }
    const count = Math.min(4000, poisson(total * density * kindBoost, r));
    ch = { key, L: cell.L, count: 0, pos: new Float32Array(count * 3), axis: new Float32Array(count * 3), right: new Float32Array(count * 3), p1: new Float32Array(count * 4), p2: new Float32Array(count * 4), ext: new Float32Array(count), part: sub.part };
    const P = sub.pos, W = sub.white, Nn = sub.nrm, idx = sub.tri;
    const tmpA = new THREE.Vector3(), tmpR = new THREE.Vector3(), ref = new THREE.Vector3();
    let k = 0;
    for (let i = 0; i < count; i++) {
      // area-weighted triangle choice
      const u0 = r() * total;
      let lo = 0, hi = tris.length / 2 - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (tris[mid * 2 + 1] < u0) lo = mid + 1; else hi = mid; }
      const t = tris[lo * 2];
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      let s1 = r(), s2 = r();
      if (s1 + s2 > 1) { s1 = 1 - s1; s2 = 1 - s2; }
      const s0 = 1 - s1 - s2;
      const px = P[a * 3] * s0 + P[b * 3] * s1 + P[c * 3] * s2;
      const py = P[a * 3 + 1] * s0 + P[b * 3 + 1] * s1 + P[c * 3 + 1] * s2;
      const pz = P[a * 3 + 2] * s0 + P[b * 3 + 2] * s1 + P[c * 3 + 2] * s2;
      let nx = Nn[a * 3] * s0 + Nn[b * 3] * s1 + Nn[c * 3] * s2;
      let ny = Nn[a * 3 + 1] * s0 + Nn[b * 3 + 1] * s1 + Nn[c * 3 + 1] * s2;
      let nz = Nn[a * 3 + 2] * s0 + Nn[b * 3 + 2] * s1 + Nn[c * 3 + 2] * s2;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const regIdx = sub.region[a];
      const reg = this.brain.regions[regIdx - 1];
      const base = reg ? reg.id.split('.')[1] ?? reg.id : '';
      let proto = 0, sxz = 1, sy = 1, x, y, z, ax = nx, ay = ny, az = nz;
      if (sub.kind === 'cortex' && W) {
        const wx = W[a * 3] * s0 + W[b * 3] * s1 + W[c * 3] * s2;
        const wy = W[a * 3 + 1] * s0 + W[b * 3 + 1] * s1 + W[c * 3 + 1] * s2;
        const wz = W[a * 3 + 2] * s0 + W[b * 3 + 2] * s1 + W[c * 3 + 2] * s2;
        let dx = px - wx, dy = py - wy, dz = pz - wz;
        let thick = Math.hypot(dx, dy, dz);
        if (thick < 0.6) { dx = nx; dy = ny; dz = nz; thick = 2.4; } else { dx /= thick; dy /= thick; dz /= thick; }
        thick = Math.min(Math.max(thick, 1.5), 4.5);
        ax = dx; ay = dy; az = dz;
        const roll = r();
        let depth;
        if (roll < 0.06) { depth = 0.03 + r() * 0.07; proto = 6 + (r() < 0.5 ? 0 : 1); sxz = sy = 0.6 + r() * 0.3; }
        else {
          depth = 0.1 + r() * 0.85;
          const q2 = r();
          if (depth < 0.45) {
            if (q2 < 0.74) { proto = r() < 0.5 ? 0 : 1; sxz = 0.75 + r() * 0.3; sy = depth * thick * 0.95; }
            else { proto = 6 + (r() < 0.5 ? 0 : 1); sxz = sy = 0.8 + r() * 0.4; }
          } else if (depth < 0.58) {
            const st = SENSORY.has(base) ? 0.85 : 0.55;
            if (q2 < st) { proto = 4 + (r() < 0.5 ? 0 : 1); sxz = sy = 0.9 + r() * 0.35; }
            else if (q2 < st + 0.25) { proto = 1; sxz = 0.8 + r() * 0.2; sy = depth * thick * 0.95; }
            else { proto = 6; sxz = sy = 0.9 + r() * 0.3; }
          } else if (depth < 0.78) {
            if (q2 < 0.8) { proto = 2; sxz = (base === 'precentral' ? 1.55 : 1.05) + r() * 0.3; sy = depth * thick * 0.95; }
            else { proto = 7; sxz = sy = 0.9 + r() * 0.3; }
          } else {
            if (q2 < 0.75) { proto = 3; sxz = 0.75 + r() * 0.25; sy = depth * thick * 0.95; }
            else { proto = 11 + (r() < 0.5 ? 0 : 1); sxz = sy = 0.6 + r() * 0.3; }
          }
        }
        const dd = depth * thick;
        x = px - ax * dd; y = py - ay * dd; z = pz - az * dd;
      } else if (sub.kind === 'cerebellum') {
        const roll = r();
        let depth;
        if (roll < 0.33) { proto = 8 + (r() < 0.5 ? 0 : 1); depth = 0.3 + r() * 0.05; sxz = sy = 0.9 + r() * 0.25; }
        else if (roll < 0.88) { proto = 10; depth = 0.42 + r() * 0.4; sxz = sy = 0.8 + r() * 0.4; }
        else { proto = 6; depth = 0.06 + r() * 0.2; sxz = sy = 0.5 + r() * 0.2; }
        x = px - nx * depth; y = py - ny * depth; z = pz - nz * depth;
      } else {
        const depth = 0.15 + r() * 2.2;
        if (sub.id.startsWith('hippocampus')) { proto = r() < 0.5 ? 0 : 3; sxz = 0.8; sy = 0.5 + r() * 0.3; }
        else { proto = 11 + (r() < 0.5 ? 0 : 1); sxz = sy = 0.8 + r() * 0.5; const j = 0.9; ax += (r() - 0.5) * j; ay += (r() - 0.5) * j; az += (r() - 0.5) * j; const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al; }
        x = px - nx * depth; y = py - ny * depth; z = pz - nz * depth;
      }
      // spin: reference perpendicular, Purkinje fans face across the folia (folia run along X)
      tmpA.set(ax, ay, az);
      if (this.prototypes[proto].type === TYPE.purkinje) ref.set(1, 0, 0);
      else ref.set(r() - 0.5, r() - 0.5, r() - 0.5);
      tmpR.copy(ref).addScaledVector(tmpA, -ref.dot(tmpA));
      if (tmpR.lengthSq() < 1e-6) tmpR.set(0, 0, 1).addScaledVector(tmpA, -tmpA.z);
      tmpR.normalize();
      if (this.prototypes[proto].type === TYPE.purkinje) tmpR.crossVectors(tmpA, tmpR).normalize(); // local Z := fan normal -> X axis
      ch.pos[k * 3] = x; ch.pos[k * 3 + 1] = y; ch.pos[k * 3 + 2] = z;
      ch.axis[k * 3] = ax; ch.axis[k * 3 + 1] = ay; ch.axis[k * 3 + 2] = az;
      ch.right[k * 3] = tmpR.x; ch.right[k * 3 + 1] = tmpR.y; ch.right[k * 3 + 2] = tmpR.z;
      ch.p1[k * 4] = proto; ch.p1[k * 4 + 1] = sxz; ch.p1[k * 4 + 2] = sy; ch.p1[k * 4 + 3] = cell.L;
      ch.p2[k * 4] = r(); ch.p2[k * 4 + 1] = 0.25 + r() * 0.9; ch.p2[k * 4 + 2] = regIdx; ch.p2[k * 4 + 3] = 0;
      ch.ext[k] = this.prototypes[proto].extent * Math.max(sxz, sy);
      k++;
    }
    ch.count = k;
    this.chunks.set(key, ch);
    if (this.chunks.size > 1600) this.evict();
    return ch;
  }

  evict() {
    const keys = [...this.chunkUse.entries()].sort((a, b) => a[1] - b[1]).slice(0, 400).map((e) => e[0]);
    for (const k of keys) { this.chunks.delete(k); this.chunkUse.delete(k); }
  }

  // ------------------------------------------------------------ per-frame
  update(dt, t, force = false) {
    // built between frames once the renderer is running, then verified: on some drivers the very
    // first draw into a fresh target can come out empty
    if (!this.atlasReady && ++this.atlasFrames === 3) this.ensureAtlas(0);
    const cam = this.engine.camera;
    const vp = this.engine.viewport;
    this.uniforms.uPixel.value = (vp.h * this.engine.pipeline.quality.pixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    this.uniforms.uGlobal.value = this.globalAlpha;
    const Dc = this.engine.controls.distance;
    // light scatters further through tissue when seen from afar: neurons read as a soft inner glow
    this.uniforms.uScatter.value = Math.max(0.35, Dc * 0.022);
    this.uniforms.uNearFade.value = Dc * 0.8;
    const pl = this.engine.pipeline;
    this.uniforms.uDepth.value = pl.main?.depthTexture ?? null;
    if (pl.glow) this.uniforms.uDepthRes.value.set(pl.glow.width, pl.glow.height);
    this.uniforms.uNear.value = cam.near;
    this.uniforms.uFar.value = cam.far;
    // sync part transforms and deformation uniforms
    for (const [id, P] of this.parts) {
      const g = P.part.group;
      P.proxy.position.copy(g.position);
      P.proxy.quaternion.copy(g.quaternion);
      P.proxy.visible = g.visible && this.enabled;
      const d = P.part.deform;
      P.uniformsDeform.uGrabPoint.value.copy(d.point);
      P.uniformsDeform.uGrabOffset.value.copy(d.offset);
      P.uniformsDeform.uGrabRadius.value = d.radius;
    }
    this.tickTimer -= dt;
    const moved = this.lastCam.distanceTo(cam.position);
    const D = this.engine.controls.distance;
    if (!force && (this.tickTimer > 0 || moved < Math.max(D * 0.04, 0.002)) && this.tickTimer > -0.6) return;
    this.tickTimer = 0.12;
    this.lastCam.copy(cam.position);
    this.rebuild();
  }

  rebuild() {
    if (!this.enabled || !this.substrates.length) {
      for (const P of this.parts.values()) { P.sprites.geometry.instanceCount = 0; for (const m of P.meshes) { m.count = 0; m.visible = false; } }
      return;
    }
    const cam = this.engine.camera;
    const q = this.quality;
    const K = q.K;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const sphere = new THREE.Sphere();
    const camLocal = new THREE.Vector3();
    const per = new Map();
    for (const id of this.parts.keys()) per.set(id, []);
    const now = performance.now();
    let generated = 0;
    const exposed = this.exposedParts();
    for (const sub of this.substrates) {
      const P = this.parts.get(sub.part);
      if (!P || !sub.mesh.visible || !P.part.group.visible) continue;
      if (sub.kind !== 'cortex' && sub.kind !== 'cerebellum' && !exposed.has(sub.id)) continue;
      const g = P.part.group;
      g.updateMatrixWorld();
      camLocal.copy(cam.position).applyMatrix4(new THREE.Matrix4().copy(g.matrixWorld).invert());
      for (let L = 0; L < LEVELS; L++) {
        const R = K / 2 ** L;
        for (const cell of sub.levelCells[L].values()) {
          const c = cell.center;
          const h = cell.S / 2;
          const dx = Math.max(Math.abs(camLocal.x - c.x) - h, 0), dy = Math.max(Math.abs(camLocal.y - c.y) - h, 0), dz = Math.max(Math.abs(camLocal.z - c.z) - h, 0);
          const dmin = Math.hypot(dx, dy, dz);
          const always = L === 0 && q.always;
          if (!always && dmin > R) continue;
          sphere.center.copy(c).applyMatrix4(g.matrixWorld);
          sphere.radius = h * 1.75 + 2;
          if (!frustum.intersectsSphere(sphere)) continue;
          if (!this.chunks.has(`${sub.ord}:${L}:${cell.key}`)) { if (generated > 60) continue; generated++; }
          const ch = this.chunk(sub, cell);
          this.chunkUse.set(ch.key, now);
          per.get(sub.part).push({ ch, d: dmin, L });
        }
      }
    }
    if (generated > 60) this.tickTimer = 0; // keep filling next frame
    // write instance buffers (budget: nearest / coarsest chunks first)
    let total = 0;
    const meshCands = [];
    const hid = this.hidden;
    const pix = this.uniforms.uPixel.value;
    for (const [id, list] of per) {
      const P = this.parts.get(id);
      list.sort((a, b) => a.L - b.L || a.d - b.d);
      const A = P.attrs;
      let n = 0;
      const max = A.iPos.count;
      const g = P.part.group;
      camLocal.copy(cam.position).applyMatrix4(new THREE.Matrix4().copy(g.matrixWorld).invert());
      for (const { ch } of list) {
        if (total + ch.count > q.budget || n + ch.count > max) break;
        A.iPos.array.set(ch.pos.subarray(0, ch.count * 3), n * 3);
        A.iAxis.array.set(ch.axis.subarray(0, ch.count * 3), n * 3);
        A.iRight.array.set(ch.right.subarray(0, ch.count * 3), n * 3);
        A.iP1.array.set(ch.p1.subarray(0, ch.count * 4), n * 4);
        A.iP2.array.set(ch.p2.subarray(0, ch.count * 4), n * 4);
        // mesh-tier candidates: big on screen
        for (let i = 0; i < ch.count; i++) {
          const x = ch.pos[i * 3], y = ch.pos[i * 3 + 1], z = ch.pos[i * 3 + 2];
          const lx = x - camLocal.x, ly = y - camLocal.y, lz = z - camLocal.z;
          const D = Math.hypot(lx, ly, lz);
          const px = (ch.ext[i] / D) * pix;
          if (hid && hid.part === id && Math.abs(x - hid.x) + Math.abs(y - hid.y) + Math.abs(z - hid.z) < 1e-4) {
            // the neuron opened in the cell view replaces this instance: hide its sprite, skip the mesh tier
            A.iP2.array[(n + i) * 4 + 3] = 2;
            continue;
          }
          if (px > 130) meshCands.push({ P, ch, i, px, slot: n + i, g });
        }
        n += ch.count;
        total += ch.count;
      }
      P.count = n;
      for (const a of Object.values(A)) { a.needsUpdate = true; a.clearUpdateRanges?.(); a.addUpdateRange?.(0, n * a.itemSize); }
      P.sprites.geometry.instanceCount = n;
    }
    this.visibleCount = total;
    // mesh tier
    meshCands.sort((a, b) => b.px - a.px);
    const chosen = meshCands.slice(0, q.meshBudget);
    const perProto = new Map();
    for (const c of chosen) {
      const key = c.P;
      let m = perProto.get(key);
      if (!m) perProto.set(key, (m = this.prototypes.map(() => [])));
      m[c.ch.p1[c.i * 4]].push(c);
      c.P.attrs.iP2.array[c.slot * 4 + 3] = 1;
    }
    const M = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
    for (const P of this.parts.values()) {
      const lists = perProto.get(P);
      P.meshes.forEach((im, pi) => {
        const list = lists ? lists[pi] : [];
        if (!list.length) { im.count = 0; im.visible = false; return; }
        if (im.instanceMatrix.count < list.length) {
          const cap = Math.ceil(list.length * 1.5);
          im.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
          im.geometry.setAttribute('iP2', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
          im.geometry.setAttribute('iP3', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
        }
        const p2 = im.geometry.attributes.iP2, p3 = im.geometry.attributes.iP3;
        list.forEach((c, j) => {
          const ch = c.ch, i = c.i;
          Y.set(ch.axis[i * 3], ch.axis[i * 3 + 1], ch.axis[i * 3 + 2]);
          X.set(ch.right[i * 3], ch.right[i * 3 + 1], ch.right[i * 3 + 2]);
          Z.crossVectors(X, Y);
          const sxz = ch.p1[i * 4 + 1], sy = ch.p1[i * 4 + 2];
          M.makeBasis(X.multiplyScalar(sxz), Y.multiplyScalar(sy), Z.multiplyScalar(sxz));
          M.setPosition(ch.pos[i * 3], ch.pos[i * 3 + 1], ch.pos[i * 3 + 2]);
          im.setMatrixAt(j, M);
          p2.array[j * 4] = ch.p2[i * 4]; p2.array[j * 4 + 1] = ch.p2[i * 4 + 1]; p2.array[j * 4 + 2] = ch.p2[i * 4 + 2]; p2.array[j * 4 + 3] = this.prototypes[pi].type;
          p3.array[j * 4] = c.px; p3.array[j * 4 + 1] = ch.p1[i * 4 + 3]; p3.array[j * 4 + 2] = ch.ext[i]; p3.array[j * 4 + 3] = 0;
        });
        im.count = list.length;
        im.visible = true;
        im.instanceMatrix.needsUpdate = true;
        p2.needsUpdate = true; p3.needsUpdate = true;
      });
      P.attrs.iP2.needsUpdate = true;
    }
    this.meshCount = chosen.length;
    // clear "meshed" flags for the next rebuild happen implicitly: chunks are re-copied each time
  }

  exposedParts() {
    // deep gray matter only gets cells when it can actually be seen
    const out = new Set();
    const b = this.brain;
    const cortexGhost = ['cortex.L', 'cortex.R'].some((id) => { const e = b.meshes.get(id); return !e.mesh.visible || e.material.uniforms.uGhost.value > 0.3; });
    if (cortexGhost || b.exploded > 0.25 || b.exposedAll) for (const id of b.meshes.keys()) out.add(id);
    return out;
  }
}
