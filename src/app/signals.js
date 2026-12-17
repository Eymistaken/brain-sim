import * as THREE from 'three';
import { PROCESSES, PORTS } from '../data/processes.js';
import { NODES } from '../data/anatomy.js';

// Glowing signal pulses rendered into the glow target, plus per-region activity values that
// the tissue and neuron shaders read from the region state texture.

const VERT = /* glsl */ `
in vec2 corner;
in vec4 iPos;   // xyz, size (mm)
in vec4 iCol;   // rgb, intensity
uniform float uPixel;
out vec2 vC;
out vec4 vCol;
out float vDepth;
void main() {
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  float D = -mv.z;
  float px = iPos.w / max(D, 1e-4) * uPixel;
  float grow = max(1.0, 3.0 / max(px, 1e-4));
  mv.xy += corner * iPos.w * grow;
  gl_Position = projectionMatrix * mv;
  vC = corner;
  vCol = vec4(iCol.rgb, iCol.a / (grow * grow));
  vDepth = D;
}
`;
const FRAG = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform sampler2D uDepth;
uniform vec2 uDepthRes;
uniform float uNear;
uniform float uFar;
uniform float uScatter;
in vec2 vC;
in vec4 vCol;
in float vDepth;
float linDepth(float d) { float z = d * 2.0 - 1.0; return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear)); }
void main() {
  float r2 = dot(vC, vC);
  if (r2 > 1.0) discard;
  float g = exp(-r2 * 4.5) + exp(-r2 * 30.0) * 0.8;
  float sceneD = linDepth(texture(uDepth, gl_FragCoord.xy / uDepthRes).x);
  float thick = vDepth - sceneD;
  float att = thick > 0.0 ? mix(0.18, 1.0, exp(-thick / uScatter)) : 1.0;
  fragColor = vec4(vCol.rgb * g * vCol.a * att, 1.0);
}
`;

const MAX = 6000;

export class Signals {
  constructor(app) {
    this.app = app;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.iPos);
    geo.setAttribute('iCol', this.iCol);
    geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uPixel: { value: 1000 }, uDepth: { value: null }, uDepthRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uScatter: { value: 3 } },
      vertexShader: VERT, fragmentShader: FRAG,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.onBeforeRender = (renderer, scene, camera) => {
      this.material.uniforms.uDepth.value = scene.userData.depthTexture;
      const t = renderer.getRenderTarget();
      if (t) this.material.uniforms.uDepthRes.value.set(t.width, t.height);
      this.material.uniforms.uNear.value = camera.near;
      this.material.uniforms.uFar.value = camera.far;
    };
    app.engine.glowScene.add(this.mesh);
    const n = app.brain.regions.length + 1;
    this.act = new Float32Array(n);
    this.bg = new Float32Array(n);
    this.events = []; // background propagation events
    this.pulses = []; // background traveling pulses
    this.backgroundOn = true;
    this.process = null; // {def, stage, t, playing, speed}
    this.listeners = new Set();
    this.regionPos = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this.cortical = app.brain.regions.filter((r) => r.id.startsWith('ctx.') && !r.id.includes('medialwall')).map((r) => r.index);
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type) { for (const fn of this.listeners) fn(type, this.process); }

  // ------------------------------------------------------------------ endpoints
  endpoint(spec) {
    if (PORTS[spec]) {
      if (spec === 'chiasm') {
        const pit = this.app.regionWorld('pituitary', 'centroid');
        return pit ? pit.clone().add(new THREE.Vector3(0, 9, 5)) : new THREE.Vector3(0, -14, 6);
      }
      return new THREE.Vector3(...PORTS[spec].at);
    }
    const [node, side] = spec.split(':');
    return this.app.nodeWorld(node, side || null);
  }

  chainCurve(chain) {
    const pts = chain.map((s) => this.endpoint(s)).filter(Boolean);
    if (pts.length < 2) return null;
    if (pts.length === 2 && pts[0].distanceTo(pts[1]) < 0.5) {
      // self loop (e.g. local circuit): small orbit around the structure
      const c = pts[0];
      const out = [];
      for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; out.push(new THREE.Vector3(c.x + Math.cos(a) * 4, c.y + Math.sin(a) * 3, c.z + Math.sin(a * 2) * 2)); }
      return new THREE.CatmullRomCurve3(out);
    }
    // bow long cortico-cortical arcs inward so they travel through white matter
    const center = new THREE.Vector3(0, 12, -10);
    const all = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const len = a.distanceTo(b);
      const pull = Math.min(0.35, len / 160);
      mid.lerp(center, pull);
      all.push(mid, b);
    }
    return new THREE.CatmullRomCurve3(all, false, 'centripetal');
  }

  // ------------------------------------------------------------------ process control
  start(id) {
    const def = PROCESSES.find((p) => p.id === id);
    if (!def) return;
    this.process = { def, stage: 0, t: 0, playing: true, speed: 1, curves: [] };
    this.prepareStage();
    this.emit('start');
  }
  stop() { this.process = null; this.emit('stop'); }
  toggle() { if (this.process) { this.process.playing = !this.process.playing; this.emit('state'); } }
  setSpeed(s) { if (this.process) { this.process.speed = s; this.emit('state'); } }
  step(dir) {
    const p = this.process; if (!p) return;
    p.stage = Math.max(0, Math.min(p.def.stages.length - 1, p.stage + dir));
    p.t = 0;
    this.prepareStage();
    this.emit('stage');
  }
  goto(i) { const p = this.process; if (!p) return; p.stage = i; p.t = 0; this.prepareStage(); this.emit('stage'); }
  restart() { if (!this.process) return; this.process.stage = 0; this.process.t = 0; this.process.playing = true; this.prepareStage(); this.emit('stage'); }

  prepareStage() {
    const p = this.process;
    const st = p.def.stages[p.stage];
    p.curves = st.chains.map((c) => this.chainCurve(c)).filter(Boolean);
    p.lengths = p.curves.map((c) => c.getLength());
    p.activeRegions = new Set();
    for (const a of st.active) for (const r of this.app.regionsFor(...a.split(':'))) p.activeRegions.add(r);
    // the chain end points also light up when the pulse arrives
    p.chainRegions = st.chains.map((c) => c.map((s) => (PORTS[s] ? null : this.app.regionsFor(...s.split(':')))));
  }

  // ------------------------------------------------------------------ per frame
  update(dt, time) {
    const act = this.act;
    act.fill(0);
    let n = 0;
    const P = this.iPos.array, C = this.iCol.array;
    const push = (v, size, r, g, b, a) => {
      if (n >= MAX) return;
      P[n * 4] = v.x; P[n * 4 + 1] = v.y; P[n * 4 + 2] = v.z; P[n * 4 + 3] = size;
      C[n * 4] = r; C[n * 4 + 1] = g; C[n * 4 + 2] = b; C[n * 4 + 3] = a;
      n++;
    };
    const cam = this.app.engine.camera;
    this.material.uniforms.uPixel.value = this.app.neurons?.uniforms.uPixel.value ?? 1000;
    const scale = Math.max(0.35, Math.min(2.2, this.app.engine.controls.distance / 160));

    // ---------------- background activity: spreading waves between neighboring regions
    if (this.backgroundOn && !this.process) {
      this.material.uniforms.uScatter.value = 2.5;
      if (Math.random() < dt * 1.6) {
        const r = this.cortical[(Math.random() * this.cortical.length) | 0];
        this.events.push({ r, t: 0, gen: 0 });
      }
      for (const e of this.events) {
        e.t += dt;
        if (!e.spawned && e.t > 0.35 && e.gen < 3) {
          e.spawned = true;
          const reg = this.app.brain.regions[e.r - 1];
          const nb = (reg.neighbors || []).map((id) => this.app.brain.regionById.get(id)).filter((x) => x && x.id.startsWith('ctx.'));
          const k = Math.min(nb.length, 1 + ((Math.random() * 2) | 0));
          for (let i = 0; i < k; i++) {
            const to = nb[(Math.random() * nb.length) | 0];
            const a = this.app.regionWorld(reg.id, 'anchor'), b = this.app.regionWorld(to.id, 'anchor');
            if (a && b) {
              const mid = a.clone().add(b).multiplyScalar(0.5);
              const out = mid.clone().sub(new THREE.Vector3(0, 10, -10)).normalize().multiplyScalar(a.distanceTo(b) * 0.18);
              mid.add(out);
              this.pulses.push({ curve: new THREE.QuadraticBezierCurve3(a, mid, b), t: 0, dur: 0.9 + a.distanceTo(b) / 60, to: to.index, gen: e.gen + 1 });
            }
          }
        }
        const w = Math.exp(-Math.pow((e.t - 0.25) / 0.35, 2));
        this.bg[e.r] = Math.max(this.bg[e.r], w * 0.55);
      }
      this.events = this.events.filter((e) => e.t < 1.4);
      for (const p of this.pulses) {
        p.t += dt / p.dur;
        if (p.t >= 1 && !p.done) { p.done = true; if (this.events.length < 40) this.events.push({ r: p.to, t: 0, gen: p.gen }); }
        const Dc = this.app.engine.controls.distance;
        const vis = Math.min(1, Math.max(0, (Dc - 60) / 90)); // sparks arc above the surface: hide them up close
        if (p.t < 1 && vis > 0) {
          for (let k = 0; k < 6; k++) {
            const u = p.t - k * 0.035;
            if (u < 0) break;
            p.curve.getPoint(u, this.tmp);
            push(this.tmp, 0.8 * scale * (1 - k * 0.12), 1.0, 0.74, 0.4, 0.9 * (1 - k / 6) * vis);
          }
        }
      }
      this.pulses = this.pulses.filter((p) => p.t < 1.05);
      for (let i = 0; i < this.bg.length; i++) { this.bg[i] *= Math.exp(-dt * 1.8); act[i] = this.bg[i]; }
    } else {
      this.bg.fill(0); this.events.length = 0; this.pulses.length = 0;
    }

    // ---------------- process playback
    const p = this.process;
    if (p) {
      this.material.uniforms.uScatter.value = 40;
      const st = p.def.stages[p.stage];
      const dur = st.d;
      if (p.playing) {
        p.t += dt * p.speed;
        if (p.t >= dur) {
          if (p.stage < p.def.stages.length - 1) { p.stage++; p.t = 0; this.prepareStage(); this.emit('stage'); }
          else { p.t = dur; p.playing = false; this.emit('end'); }
        }
      }
      const prog = Math.min(1, p.t / (dur * 0.75));
      for (const r of p.activeRegions) act[r] = Math.max(act[r], 0.55 + 0.35 * Math.sin(time * 5 + r));
      p.curves.forEach((curve, ci) => {
        const len = p.lengths[ci];
        // faint trace of the whole pathway
        const steps = Math.min(400, Math.max(20, Math.round(len / (1.2 * scale))));
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          curve.getPoint(u, this.tmp);
          const lit = u <= prog ? 1 : 0;
          push(this.tmp, 0.55 * scale, 0.35 + lit * 0.65, 0.75 + lit * 0.05, 0.95 - lit * 0.6, (0.22 + lit * 0.5));
        }
        // traveling pulse heads (repeat while the stage lasts)
        for (let h = 0; h < 3; h++) {
          const u = ((p.t * p.speed * 0 + p.t) / (dur * 0.75) - h * 0.33);
          const uu = u - Math.floor(u);
          if (u < 0) continue;
          for (let k = 0; k < 10; k++) {
            const v = uu - k * 0.012;
            if (v < 0) break;
            curve.getPoint(v, this.tmp);
            push(this.tmp, (1.8 - k * 0.13) * scale, 1.0, 0.7, 0.35, 3.2 * (1 - k / 10));
          }
        }
        // regions along the chain light up as the front passes
        const regs = p.chainRegions[ci];
        regs.forEach((list, k) => {
          if (!list) return;
          const at = regs.length > 1 ? k / (regs.length - 1) : 0;
          const w = prog >= at ? 1 : Math.max(0, 1 - (at - prog) * 6);
          for (const r of list) act[r] = Math.max(act[r], 0.4 + 0.6 * w);
        });
      });
      // organ ports
      for (const chain of st.chains) for (const s of chain) if (PORTS[s]) {
        const v = this.endpoint(s);
        push(v, 2.6 * scale, 0.5, 0.85, 1.0, 1.4 + Math.sin(time * 4) * 0.4);
      }
    }
    this.iPos.needsUpdate = true; this.iCol.needsUpdate = true;
    this.iPos.clearUpdateRanges?.(); this.iPos.addUpdateRange?.(0, n * 4);
    this.iCol.clearUpdateRanges?.(); this.iCol.addUpdateRange?.(0, n * 4);
    this.mesh.geometry.instanceCount = n;
  }

  // positions of organ ports (for DOM labels during processes)
  activePorts() {
    const p = this.process; if (!p) return [];
    const out = new Set();
    for (const chain of p.def.stages[p.stage].chains) for (const s of chain) if (PORTS[s]) out.add(s);
    return [...out].map((s) => ({ id: s, label: PORTS[s].label, pos: this.endpoint(s) }));
  }
}

export { PROCESSES, NODES };
