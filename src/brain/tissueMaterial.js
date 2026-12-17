import * as THREE from 'three';
import { NOISE, DEFORM, LIGHTING } from '../gfx/glsl.js';

export const KIND = { cortex: 0, cerebellum: 1, brainstem: 2, deep: 3, ventricle: 4, whitematter: 5 };

// Uniforms shared by every tissue material (lights, region tables, time...).
export const shared = {
  uTime: { value: 0 },
  uRegionColor: { value: null },
  uRegionState: { value: null },
  uColorMode: { value: 0 },
  uDetail: { value: 1 },
  uHover: { value: -1 },
  uContext: { value: 0 },
  uKeyDir: { value: new THREE.Vector3() }, uKeyColor: { value: new THREE.Color(1.55, 1.42, 1.3) },
  uFillDir: { value: new THREE.Vector3() }, uFillColor: { value: new THREE.Color(0.22, 0.27, 0.36) },
  uRimDir: { value: new THREE.Vector3() }, uRimColor: { value: new THREE.Color(0.55, 0.5, 0.55) },
  uSkyColor: { value: new THREE.Color(0.075, 0.07, 0.075) }, uGroundColor: { value: new THREE.Color(0.02, 0.016, 0.018) },
  uBoxDir: { value: new THREE.Vector3() },
  uLensCenter: { value: new THREE.Vector3() },
  uLensRadius: { value: 10 },
  uLensStrength: { value: 0 },
  uAccent: { value: new THREE.Color(0.95, 0.4, 0.1) },
  uSignal: { value: new THREE.Color(1.0, 0.7, 0.36) },
};

const vertex = /* glsl */ `
${DEFORM}
in float aRegion;
in vec4 aAux;
uniform sampler2D uRegionColor;
uniform sampler2D uRegionState;
uniform float uHover;
out vec3 vWorldPos;
out vec3 vObjPos;
out vec3 vNormal;
out vec4 vAux;
out vec3 vPalette;
out vec4 vState;
out float vSel;
out float vHover;
flat out int vRegion;
void main() {
  vec3 p = applyDeform(position);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vObjPos = position;
  vNormal = normalize(mat3(modelMatrix) * normal);
  int r = int(aRegion + 0.5);
  vRegion = r;
  ivec2 tc = ivec2(r % 512, r / 512);
  vPalette = texelFetch(uRegionColor, tc, 0).rgb;
  vState = texelFetch(uRegionState, tc, 0);
  vSel = vState.r;
  vHover = r == int(uHover + 0.5) ? 1.0 : 0.0;
  vAux = aAux;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragment = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
${NOISE}
${LIGHTING}
uniform float uTime;
uniform float uColorMode;
uniform float uDetail;
uniform float uOpacity;
uniform float uGhost;
uniform float uContext;
uniform float uSelectionPass;
uniform vec3 uLensCenter;
uniform float uLensRadius;
uniform float uLensStrength;
uniform float uLensEnabled;
uniform vec3 uAccent;
uniform vec3 uSignal;
in vec3 vWorldPos;
in vec3 vObjPos;
in vec3 vNormal;
in vec4 vAux;
in vec3 vPalette;
in vec4 vState;
in float vSel;
in float vHover;
flat in int vRegion;

vec3 perturb(vec3 N, vec3 p, float freq, float amp, float fp) {
  float wl = 1.0 / freq;
  amp *= 1.0 - smoothstep(wl * 0.18, wl * 0.6, fp);
  if (amp <= 0.0) return N;
  vec3 g = noised(p * freq).yzw;
  g -= N * dot(g, N);
  return normalize(N - g * amp);
}

void main() {
  if (vState.a < 0.004) discard;
  if (uSelectionPass > 0.5 && vSel < 0.5) discard;
  if (uSelectionPass < -0.5 && vSel >= 0.5) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (!gl_FrontFacing) N = -N;
  float fp = length(fwidth(vObjPos));
  float sulc = vAux.x;          // 0 crown .. 1 fundus
  float ao = vAux.y;
  float curv = vAux.z;
  float fol = vAux.w;

  // ---------------------------------------------------------------- natural albedo
  float big = fbm3(vObjPos * 0.09);
  float mid = noised(vObjPos * 0.55).x;
  float fine = noised(vObjPos * 2.7).x;
  vec3 albedo;
  vec3 sss = vec3(0.55, 0.12, 0.08);
  float rough = 0.46;
  float wet = 1.0;
#if KIND == 0
  vec3 crown = vec3(0.63, 0.46, 0.39);
  vec3 wall = vec3(0.54, 0.34, 0.29);
  vec3 fundus = vec3(0.34, 0.12, 0.10);
  float depth = smoothstep(0.42, 0.78, sulc);
  albedo = mix(crown, wall, smoothstep(0.3, 0.55, sulc));
  albedo = mix(albedo, fundus, depth * 0.85);
  albedo *= 0.93 + big * 0.16 + mid * 0.05;
  albedo = mix(albedo, albedo * vec3(1.06, 0.92, 0.9), smoothstep(0.2, 0.6, big + 0.3));
#elif KIND == 1
  vec3 base = vec3(0.60, 0.38, 0.33);
  albedo = mix(base, vec3(0.30, 0.12, 0.11), smoothstep(0.35, 0.95, fol) * 0.8);
  albedo *= 0.94 + big * 0.12 + mid * 0.05;
  sss = vec3(0.5, 0.1, 0.07);
#elif KIND == 2
  albedo = vec3(0.78, 0.64, 0.56) * (0.95 + big * 0.1);
  float stria = noised(vec3(vObjPos.x * 1.6, vObjPos.y * 0.12, vObjPos.z * 1.6)).x;
  albedo *= 0.96 + stria * 0.06;
  rough = 0.5;
#elif KIND == 3
  albedo = vec3(0.56, 0.42, 0.38) * (0.94 + big * 0.12 + mid * 0.04);
  rough = 0.52;
#elif KIND == 4
  albedo = vec3(0.42, 0.62, 0.78);
  rough = 0.2;
#else
  albedo = vec3(0.86, 0.80, 0.70) * (0.96 + big * 0.06);
  float fib = noised(vec3(vObjPos.x * 0.25, vObjPos.y * 1.8, vObjPos.z * 0.25)).x;
  albedo *= 0.97 + fib * 0.05;
  sss = vec3(0.35, 0.22, 0.12);
  rough = 0.4;
#endif

  // ---------------------------------------------------------------- tertiary sulci (procedural)
  // Shallow, branching dimples on gyral crowns: the averaged template lacks these small
  // individual folds, so they are synthesized as visual detail only (no geometry change).
#if KIND == 0
  if (uDetail > 0.0) {
    float crownMask = 1.0 - smoothstep(0.38, 0.6, sulc);
    vec3 q = vObjPos * 0.13 + vec3(3.1, 7.7, 1.3);
    vec4 nw = noised(q * 0.5);
    vec4 nn = noised(q + nw.yzw * 0.35);
    float w = 0.085;
    float groove = exp(-(nn.x * nn.x) / (w * w));
    float fadeG = 1.0 - smoothstep(0.9, 2.4, fp);
    vec3 grad = -2.0 * nn.x / (w * w) * groove * nn.yzw * 0.13;
    grad -= N * dot(grad, N);
    float k = 0.07 * crownMask * fadeG * uDetail;
    N = normalize(N + grad * k);
    albedo *= 1.0 - groove * crownMask * fadeG * 0.1;
  }
#endif
  // ---------------------------------------------------------------- micro relief
  if (uDetail > 0.0) {
#if KIND == 0 || KIND == 1 || KIND == 2 || KIND == 3
    N = perturb(N, vObjPos, 0.6, 0.05 * uDetail, fp);
    N = perturb(N, vObjPos + 31.0, 2.4, 0.045 * uDetail, fp);
    if (uDetail > 0.6) N = perturb(N, vObjPos + 7.0, 8.0, 0.03 * uDetail, fp);
#endif
  }

  // ---------------------------------------------------------------- regional coloring
  float lum = dot(albedo, vec3(0.3, 0.55, 0.15));
  vec3 pal = vPalette * (0.62 + lum * 0.95);
#if KIND == 0
  pal *= mix(1.0, 0.72, smoothstep(0.45, 0.85, sulc));
#elif KIND == 1
  pal *= mix(1.0, 0.6, fol);
#endif
  albedo = mix(albedo, pal, uColorMode);

  // ---------------------------------------------------------------- selection / hover
  float edge = 1.0 - smoothstep(0.0, fwidth(vSel) * 2.4 + 1e-4, abs(vSel - 0.5));
  float inside = smoothstep(0.45, 0.55, vSel);
  albedo = mix(albedo, albedo * 0.78 + uAccent * 0.3, inside * 0.6);
  albedo = mix(albedo, albedo * 1.12 + 0.03, vHover * 0.6);
  float related = vState.g;
  albedo = mix(albedo, albedo * 0.85 + uAccent * 0.12, related * 0.35);

  // ---------------------------------------------------------------- lighting
  float aoL = mix(1.0, ao * ao, 0.9);
  float cav = mix(1.0, ao, 0.7);
  float spec = mix(0.25, 1.0, smoothstep(0.15, 0.75, ao));
  vec3 col = vec3(0.0);
  col += tissueLight(N, V, uKeyDir, uKeyColor, albedo, sss, rough, wet, spec) * cav;
  col += tissueLight(N, V, uFillDir, uFillColor, albedo, sss, rough + 0.1, wet * 0.6, spec) * cav;
  col += tissueLight(N, V, uRimDir, uRimColor, albedo, sss, rough, wet, spec) * cav;
  float hemi = N.y * 0.5 + 0.5;
  col += albedo * mix(uGroundColor, uSkyColor, hemi) * aoL * 1.4;
  vec3 R = reflect(-V, N);
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float fres = F_Schlick(0.025, NoV);
  col += softbox(R) * fres * spec * 0.9 * wet;
  // thin-film translucency at silhouettes (light bleeding through soft tissue)
  col += sss * albedo * pow(1.0 - NoV, 3.0) * 0.35 * aoL;

  // ---------------------------------------------------------------- emissive: selection, activity
  float pulse = 0.65 + 0.35 * sin(uTime * 2.4);
  col += uAccent * edge * (0.9 + 0.5 * pulse) * 1.4;
  col += uAccent * inside * 0.07 * pulse;
  float act = vState.b;
  if (act > 0.001) {
    // soft warm glow plus faint drifting streaks, never a flat paint
    float flow = noised(vObjPos * 0.42 + vec3(0.0, uTime * 0.7, uTime * 0.2)).x * 0.5 + 0.5;
    float streak = pow(flow, 5.0);
    col += uSignal * act * (0.07 + 1.1 * streak) * mix(0.6, 1.0, cav);
  }

  float alpha = uOpacity;
  // ---------------------------------------------------------------- ghost (glass) rendering
  if (uGhost > 0.0) {
    float fr = pow(1.0 - NoV, 2.2);
    vec3 glass = mix(albedo * 0.5, vec3(0.75, 0.82, 0.9), 0.35) * (0.35 + fr * 1.5);
    col = mix(col, glass, uGhost);
    alpha = mix(alpha, (0.03 + fr * 0.4 + edge * 0.6) * mix(1.0, 0.38, uContext), uGhost);
  }
  // ---------------------------------------------------------------- tissue lens (cellular zoom)
  if (uLensEnabled > 0.5 && uLensStrength > 0.0) {
    float dl = distance(vWorldPos, uLensCenter);
    float m = 1.0 - smoothstep(uLensRadius * 0.45, uLensRadius, dl);
    float fr = pow(1.0 - NoV, 2.5);
    float keep = clamp(0.05 + fr * 0.5, 0.0, 1.0);
    float k = m * uLensStrength;
    alpha *= mix(1.0, keep, k);
    // seen from within, gray matter is a dim translucent volume, not a glossy shell
    col = mix(col, col * 0.3 + vec3(0.035, 0.014, 0.017), k * 0.8);
  }
#if KIND == 5
  // the white-matter floor stays in the background while the cortex is opened
  col *= mix(1.0, 0.42, uLensStrength);
#endif
#if KIND == 4
  float frv = pow(1.0 - NoV, 2.0);
  alpha *= mix(mix(0.45, 0.9, frv), 1.0, uContext * inside);
#endif
  alpha *= clamp(vState.a, 0.0, 1.0);
  fragColor = vec4(col, alpha);
}
`;

export function createTissueMaterial(kind, opts = {}) {
  const k = KIND[kind] ?? 3;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    defines: { KIND: k },
    uniforms: {
      ...shared,
      uOpacity: { value: 1 },
      uGhost: { value: 0 },
      uSelectionPass: { value: 0 },
      uLensEnabled: { value: kind === 'cortex' || kind === 'cerebellum' ? 1 : 0 },
      uGrabPoint: { value: new THREE.Vector3() },
      uGrabOffset: { value: new THREE.Vector3() },
      uGrabRadius: { value: 20 },
      uSquash: { value: new THREE.Vector4(0, 1, 0, 0) },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.FrontSide,
    transparent: kind === 'ventricle',
    depthWrite: kind !== 'ventricle',
    ...opts,
  });
  mat.extensions = { derivatives: true };
  return mat;
}
