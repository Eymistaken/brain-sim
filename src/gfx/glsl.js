// Shared GLSL chunks (GLSL ES 3.00 through three.js ShaderMaterial with glslVersion GLSL3).

export const NOISE = /* glsl */ `
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash33(vec3 p) {
  uvec3 u = pcg3d(uvec3(ivec3(floor(p)) + 65536));
  return vec3(u) * (2.0 / 4294967295.0) - 1.0;
}
float hash13(vec3 p) {
  uvec3 u = pcg3d(uvec3(ivec3(floor(p)) + 65536));
  return float(u.x) / 4294967295.0;
}
// Gradient noise with analytic derivatives (value in .x, gradient in .yzw)
vec4 noised(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec3 ga = hash33(i + vec3(0.0, 0.0, 0.0));
  vec3 gb = hash33(i + vec3(1.0, 0.0, 0.0));
  vec3 gc = hash33(i + vec3(0.0, 1.0, 0.0));
  vec3 gd = hash33(i + vec3(1.0, 1.0, 0.0));
  vec3 ge = hash33(i + vec3(0.0, 0.0, 1.0));
  vec3 gf = hash33(i + vec3(1.0, 0.0, 1.0));
  vec3 gg = hash33(i + vec3(0.0, 1.0, 1.0));
  vec3 gh = hash33(i + vec3(1.0, 1.0, 1.0));
  float va = dot(ga, f - vec3(0.0, 0.0, 0.0));
  float vb = dot(gb, f - vec3(1.0, 0.0, 0.0));
  float vc = dot(gc, f - vec3(0.0, 1.0, 0.0));
  float vd = dot(gd, f - vec3(1.0, 1.0, 0.0));
  float ve = dot(ge, f - vec3(0.0, 0.0, 1.0));
  float vf = dot(gf, f - vec3(1.0, 0.0, 1.0));
  float vg = dot(gg, f - vec3(0.0, 1.0, 1.0));
  float vh = dot(gh, f - vec3(1.0, 1.0, 1.0));
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.z * (ve - va) + u.x * u.y * (va - vb - vc + vd)
    + u.y * u.z * (va - vc - ve + vg) + u.z * u.x * (va - vb - ve + vf) + (-va + vb + vc - vd + ve - vf - vg + vh) * u.x * u.y * u.z;
  vec3 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd)
    + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf) + (-ga + gb + gc - gd + ge - gf - gg + gh) * u.x * u.y * u.z
    + du * (vec3(vb, vc, ve) - va + u.yzx * vec3(va - vb - vc + vd, va - vc - ve + vg, va - vb - ve + vf)
    + u.zxy * vec3(va - vb - ve + vf, va - vb - vc + vd, va - vc - ve + vg) + u.yzx * u.zxy * (-va + vb + vc - vd + ve - vf - vg + vh));
  return vec4(v, d);
}
float fbm3(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * noised(p).x; p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`;

// Soft-body grab deformation shared by tissue, vessels and neurons.
export const DEFORM = /* glsl */ `
uniform vec3 uGrabPoint;
uniform vec3 uGrabOffset;
uniform float uGrabRadius;
uniform vec4 uSquash; // xyz axis, w amount
vec3 applyDeform(vec3 p) {
  vec3 d = p - uGrabPoint;
  float w = exp(-dot(d, d) / max(uGrabRadius * uGrabRadius, 1e-4));
  p += uGrabOffset * w;
  if (uSquash.w != 0.0) {
    float along = dot(d, uSquash.xyz);
    p += uSquash.xyz * along * uSquash.w * w;
    p -= (d - uSquash.xyz * along) * uSquash.w * 0.5 * w;
  }
  return p;
}
`;

export const LIGHTING = /* glsl */ `
uniform vec3 uKeyDir; uniform vec3 uKeyColor;
uniform vec3 uFillDir; uniform vec3 uFillColor;
uniform vec3 uRimDir; uniform vec3 uRimColor;
uniform vec3 uSkyColor; uniform vec3 uGroundColor;
uniform vec3 uBoxDir;
const float PI = 3.14159265;
float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float V_Smith(float NoV, float NoL, float a) { float gv = NoL * (NoV * (1.0 - a) + a); float gl = NoV * (NoL * (1.0 - a) + a); return 0.5 / (gv + gl + 1e-5); }
float F_Schlick(float f0, float VoH) { return f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0); }

// Wet soft tissue: wrapped diffuse with red-shifted scattering, a rough tissue lobe and a sharp water film lobe.
vec3 tissueLight(vec3 N, vec3 V, vec3 L, vec3 lc, vec3 albedo, vec3 sss, float rough, float wet, float spec) {
  float ndl = dot(N, L);
  float wrap = 0.5;
  float d = clamp((ndl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0);
  float term = clamp(ndl, 0.0, 1.0);
  vec3 scatter = sss * (d - term * 0.9) * 0.9;
  vec3 diff = albedo * (d + max(scatter, 0.0));
  vec3 H = normalize(L + V);
  float NoH = clamp(dot(N, H), 0.0, 1.0);
  float NoV = clamp(dot(N, V), 1e-3, 1.0);
  float VoH = clamp(dot(V, H), 0.0, 1.0);
  float nl = clamp(ndl, 0.0, 1.0);
  float a1 = rough * rough;
  float s1 = D_GGX(NoH, a1) * V_Smith(NoV, nl, a1) * F_Schlick(0.03, VoH);
  float a2 = 0.2 * 0.2;
  float s2 = D_GGX(NoH, a2) * V_Smith(NoV, nl, a2) * F_Schlick(0.02, VoH) * wet;
  return lc * (diff + vec3(min(s1 * 0.5 + s2 * 0.55, 6.0) * nl * spec));
}

vec3 softbox(vec3 R) {
  float b = smoothstep(0.82, 0.97, dot(R, uBoxDir));
  float g = smoothstep(-0.2, 1.0, R.y) * 0.08;
  return vec3(1.0, 0.97, 0.94) * (b * 1.6 + g);
}
`;
