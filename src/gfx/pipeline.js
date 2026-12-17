import * as THREE from 'three';

const FS_VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

function fsMaterial(fragmentShader, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
}

const DOWN = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold; uniform float uFirst;
in vec2 vUv;
vec3 pre(vec3 c) {
  if (uFirst < 0.5) return c;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + 0.5, 0.0, 1.0);
  soft = soft * soft * 0.5;
  float w = max(soft, br - uThreshold) / max(br, 1e-4);
  return c * w;
}
void main() {
  vec2 o = uTexel;
  vec3 c = pre(texture(tSrc, vUv).rgb) * 4.0;
  c += pre(texture(tSrc, vUv + vec2(-o.x, -o.y)).rgb);
  c += pre(texture(tSrc, vUv + vec2(o.x, -o.y)).rgb);
  c += pre(texture(tSrc, vUv + vec2(-o.x, o.y)).rgb);
  c += pre(texture(tSrc, vUv + vec2(o.x, o.y)).rgb);
  fragColor = vec4(min(c / 8.0, vec3(64.0)), 1.0);
}
`;
const UP = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform sampler2D tSrc; uniform vec2 uTexel;
in vec2 vUv;
void main() {
  vec2 o = uTexel;
  vec3 c = texture(tSrc, vUv + vec2(-o.x * 2.0, 0.0)).rgb;
  c += texture(tSrc, vUv + vec2(-o.x, o.y)).rgb * 2.0;
  c += texture(tSrc, vUv + vec2(0.0, o.y * 2.0)).rgb;
  c += texture(tSrc, vUv + vec2(o.x, o.y)).rgb * 2.0;
  c += texture(tSrc, vUv + vec2(o.x * 2.0, 0.0)).rgb;
  c += texture(tSrc, vUv + vec2(o.x, -o.y)).rgb * 2.0;
  c += texture(tSrc, vUv + vec2(0.0, -o.y * 2.0)).rgb;
  c += texture(tSrc, vUv + vec2(-o.x, -o.y)).rgb * 2.0;
  fragColor = vec4(c / 12.0, 1.0);
}
`;
const COMPOSITE = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform sampler2D tMain; uniform sampler2D tDepth; uniform sampler2D tGlow; uniform sampler2D tBloom;
uniform float uBloom; uniform float uGlow; uniform float uHasGlow; uniform float uHasBloom;
uniform float uTime; uniform vec2 uRes; uniform float uExposure; uniform float uFog; uniform vec3 uFogColor;
uniform float uNear; uniform float uFar; uniform float uFogDist; uniform float uFogStart;
in vec2 vUv;
vec3 agx(vec3 c) {
  const mat3 inm = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 outm = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = inm * c;
  c = clamp(log2(max(c, 1e-10)), -12.47393, 4.026069);
  c = (c + 12.47393) / 16.5;
  vec3 x2 = c * c; vec3 x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = outm * c;
  // AgX "punchy" look, output stays display-encoded
  c = pow(max(c, 0.0), vec3(1.18));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * 1.25;
  return clamp(c, 0.0, 1.0);
}
float linDepth(float d) { float z = d * 2.0 - 1.0; return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 m = texture(tMain, vUv);
  float d = texture(tDepth, vUv).x;
  vec2 q = vUv - 0.5;
  q.x *= uRes.x / uRes.y;
  float r = length(q);
  vec3 bg = mix(vec3(0.028, 0.024, 0.026), vec3(0.0055, 0.006, 0.008), smoothstep(0.0, 0.95, r));
  bg += vec3(0.02, 0.012, 0.01) * (1.0 - smoothstep(0.0, 0.55, length(q - vec2(0.0, 0.08))));
  vec3 c = d >= 0.999999 ? bg + m.rgb : m.rgb;
  if (uFog > 0.0) {
    float z = d >= 0.999999 ? 1e6 : linDepth(d);
    float f = 1.0 - exp(-max(z - uFogStart, 0.0) / max(uFogDist, 1e-5));
    c = mix(c, uFogColor, clamp(f * uFog, 0.0, 1.0));
  }
  if (uHasGlow > 0.5) c += texture(tGlow, vUv).rgb * uGlow;
  if (uHasBloom > 0.5) c += texture(tBloom, vUv).rgb * uBloom;
  c *= uExposure;
  c = agx(c);
  c *= 1.0 - smoothstep(0.55, 1.25, r) * 0.55;
  float g = hash(vUv * uRes + fract(uTime) * 91.0) - 0.5;
  c += g * 0.008;
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export class Pipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.quality = { msaa: 4, bloom: true, glow: true, glowScale: 0.5, pixelRatio: 1 };
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.quad);
    this.downMat = fsMaterial(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.6 }, uFirst: { value: 0 } });
    this.upMat = fsMaterial(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.compMat = fsMaterial(COMPOSITE, {
      tMain: { value: null }, tDepth: { value: null }, tGlow: { value: null }, tBloom: { value: null },
      uBloom: { value: 0.22 }, uGlow: { value: 1 }, uHasGlow: { value: 0 }, uHasBloom: { value: 0 },
      uTime: { value: 0 }, uRes: { value: new THREE.Vector2() }, uExposure: { value: 1.0 },
      uFog: { value: 0 }, uFogColor: { value: new THREE.Color(0.05, 0.02, 0.025) }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uFogDist: { value: 10 }, uFogStart: { value: 0 },
    });
    this.size = new THREE.Vector2(1, 1);
    this.main = null;
    this.glow = null;
    this.mips = [];
  }

  setQuality(q) {
    Object.assign(this.quality, q);
    this.allocate();
  }

  setSize(w, h) {
    this.size.set(w, h);
    this.allocate();
  }

  allocate() {
    const pr = this.quality.pixelRatio;
    const w = Math.max(1, Math.round(this.size.x * pr)), h = Math.max(1, Math.round(this.size.y * pr));
    this.pixel = new THREE.Vector2(w, h);
    this.main?.dispose();
    this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.quality.msaa, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.main.depthTexture.format = THREE.DepthFormat;
    this.glow?.dispose();
    const gs = this.quality.glowScale;
    this.glow = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w * gs)), Math.max(1, Math.round(h * gs)), { type: THREE.HalfFloatType });
    for (const m of this.mips) m.dispose();
    this.mips = [];
    let mw = w, mh = h;
    for (let i = 0; i < 6; i++) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      this.mips.push(new THREE.WebGLRenderTarget(mw, mh, { type: THREE.HalfFloatType }));
    }
    this.compMat.uniforms.uRes.value.set(w, h);
  }

  blit(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.camera);
  }

  render(scene, camera, glowScene, t) {
    const r = this.renderer;
    r.setRenderTarget(this.main);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, true);
    r.render(scene, camera);

    const q = this.quality;
    const hasGlow = q.glow && glowScene && glowScene.children.some((c) => c.visible);
    if (hasGlow) {
      r.setRenderTarget(this.glow);
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
      glowScene.userData.depthTexture = this.main.depthTexture;
      r.render(glowScene, camera);
    }
    if (q.bloom) {
      let src = this.main.texture;
      for (let i = 0; i < this.mips.length; i++) {
        this.downMat.uniforms.tSrc.value = src;
        const prevW = i === 0 ? this.pixel.x : this.mips[i - 1].width;
        const prevH = i === 0 ? this.pixel.y : this.mips[i - 1].height;
        this.downMat.uniforms.uTexel.value.set(1 / prevW, 1 / prevH);
        this.downMat.uniforms.uFirst.value = i === 0 ? 1 : 0;
        this.blit(this.downMat, this.mips[i]);
        src = this.mips[i].texture;
      }
      r.autoClear = false;
      for (let i = this.mips.length - 1; i > 0; i--) {
        this.upMat.uniforms.tSrc.value = this.mips[i].texture;
        this.upMat.uniforms.uTexel.value.set(0.5 / this.mips[i].width, 0.5 / this.mips[i].height);
        this.blit(this.upMat, this.mips[i - 1]);
      }
      r.autoClear = true;
    }
    const u = this.compMat.uniforms;
    u.tMain.value = this.main.texture;
    u.tDepth.value = this.main.depthTexture;
    u.tGlow.value = this.glow.texture;
    u.tBloom.value = this.mips[0].texture;
    u.uHasGlow.value = hasGlow ? 1 : 0;
    u.uHasBloom.value = q.bloom ? 1 : 0;
    u.uTime.value = t;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    this.blit(this.compMat, null);
  }
}
