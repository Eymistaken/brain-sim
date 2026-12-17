import * as THREE from 'three';
import { buildNeuronGeometry, PART, TYPE, rng } from '../neurons/morphology.js';
import { TYPE_COLORS } from '../neurons/field.js';
import { CELL_SURFACE } from '../neurons/cellSurface.js';
import { Synapse } from './synapse.js';
import { shared } from '../brain/tissueMaterial.js';

// Close-up inspection of a single neuron: labeled parts, a step-by-step signaling lesson
// and a chemical synapse with vesicles and neurotransmitter release.

export const CELL_PARTS = {
  soma: { name: 'Hücre gövdesi (soma)', text: 'Çekirdeği ve protein üretim makinelerini barındırır. Dendritlerden gelen sinyaller burada toplanır.' },
  nucleus: { name: 'Çekirdek', text: 'DNA\'yı taşır; hücrenin hangi proteinleri üreteceğini belirler.' },
  dendrite: { name: 'Dendritler', text: 'Diğer nöronlardan gelen sinyalleri alan dallı uzantılar. Üzerlerindeki küçük dikenler sinapsların çoğunu taşır.' },
  apical: { name: 'Apikal dendrit', text: 'Piramidal nöronun korteks yüzeyine (pia) doğru uzanan ana dendriti; üst katmanlardan gelen bilgiyi toplar.' },
  hillock: { name: 'Akson tepeciği', text: 'Aksonun başladığı yer. Toplanan sinyal burada eşiği (yaklaşık −55 mV) aşarsa aksiyon potansiyeli doğar.' },
  myelin: { name: 'Miyelin kılıf', text: 'Destek hücrelerinin (oligodendrositler) aksonu saran yağlı zarları; elektrik yalıtımı sağlar.' },
  node: { name: 'Ranvier boğumu', text: 'Miyelin kılıflar arasındaki açıklık. Sinyal boğumdan boğuma "sıçrayarak" ilerler; bu, iletimi 10–100 kat hızlandırır.' },
  terminal: { name: 'Akson ucu (sinaps butonu)', text: 'Aksonun dallanan uçları. İçlerindeki keseciklerde nörotransmiter depolanır.' },
  synapse: { name: 'Sinaptik aralık', text: 'Akson ucu ile hedef hücre arasındaki yaklaşık 20 nm\'lik boşluk; burada gösterimi büyütülmüştür.' },
};

const LESSON = [
  { title: 'Sinyal alınır', text: 'Diğer nöronların akson uçlarından salınan glutamat, dendritlerdeki reseptörlere bağlanır. Küçük uyarıcı potansiyeller dendritler boyunca hücre gövdesine doğru akar.', focus: 'dendrite', v: -64, d: 5 },
  { title: 'Hücre gövdesinde bütünleştirme', text: 'Yüzlerce küçük girdi toplanır. Uyarıcılar zar potansiyelini yükseltir, baskılayıcılar (GABA) düşürür. Toplam, akson tepeciğinde eşiğe yaklaşır.', focus: 'soma', v: -56, d: 5 },
  { title: 'Aksiyon potansiyeli oluşur', text: 'Eşik (≈ −55 mV) aşıldığında akson tepeciğindeki voltaja duyarlı sodyum kanalları açılır. Zar potansiyeli bir milisaniyede yaklaşık +30 mV\'a fırlar: "hep ya da hiç" kuralı.', focus: 'hillock', v: 30, d: 5 },
  { title: 'Miyelinli akson boyunca iletim', text: 'Sinyal miyelinle yalıtılmış bölgeleri atlayıp Ranvier boğumlarında yeniden üretilir (sıçramalı iletim). Gerçekte saniyede 100 metreye kadar ulaşabilir; burada izlenebilmesi için çok yavaşlatılmıştır.', focus: 'node', v: -70, d: 8 },
  { title: 'Akson ucunda salınım', text: 'Sinyal akson ucuna ulaşınca kalsiyum kanalları açılır. Nörotransmiter dolu kesecikler zarla kaynaşır ve içeriklerini sinaptik aralığa boşaltır.', focus: 'terminal', v: -70, d: 7 },
  { title: 'Sinapsta bir sonraki hücre', text: 'Nörotransmiter molekülleri aralığı geçer ve karşı hücrenin dendritik dikenindeki reseptörlere bağlanır. İyon kanalları açılır ve sinyal yeni hücrede küçük bir potansiyel olarak devam eder. Kullanılan moleküller geri alınır veya parçalanır.', focus: 'synapse', v: -70, d: 7 },
];

const VERT = /* glsl */ `
in vec4 aSurface;
out vec4 vSurface;
out vec3 vLocal;
out float vScale;
in float aDist;
in float aPart; in float aTerminalBranch;
flat out float vBranch;
out vec3 vN; out vec3 vW; out float vDist; out float vPart;
void main() {
  vec4 local = vec4(position, 1.);
  vec3 norm = normal;
  #ifdef USE_INSTANCING
    local = instanceMatrix * local;
    norm = mat3(instanceMatrix) * norm;
  #endif
  vSurface = aSurface;
  vLocal = position;
  vScale = length(modelMatrix[0].xyz);
  vec4 wp = modelMatrix * local;
  vBranch = aTerminalBranch;
  vW = wp.xyz; vN = normalize(transpose(mat3(viewMatrix)) * normalMatrix * norm); vDist = aDist; vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FRAG = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform vec3 uColor; uniform float uTime; uniform float uStep; uniform float uStepT; uniform float uFront; uniform vec3 uKeyDir;
uniform float uHighlight[10];
uniform vec4 uTerminal;
flat in float vBranch;
in vec3 vN; in vec3 vW; in float vDist; in float vPart;
${CELL_SURFACE}
void main() {
  int part = int(vPart + 0.5);
  bool soma = part == 0;
  float focus = uTerminal.w > 0.0 ? smoothstep(.86, .985, uStep < 3.5 ? uStepT : 1.) : 0.;
  if (uTerminal.w > 0.0 && (part == 5 || vBranch > 0.5) && distance(vW, uTerminal.xyz) < uTerminal.w) discard;
  if (vBranch < .5 && focus >= 1.) discard;

  vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
  if (dot(N, V) < 0.0) N = -N;
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - NoV, 2.2);
  vec3 base = uColor;
  vec3 albedo = base * 0.5;
  float emis = 0.15;
  if (part == 6) { albedo = vec3(0.32, 0.36, 0.7); emis = 0.35; }
  if (part == 3) { albedo = vec3(0.92, 0.9, 0.84) * 0.75; emis = 0.03; }
  if (part == 5) { albedo = mix(base, vec3(1.0, 0.8, 0.55), 0.6) * 0.65; }
  float hl = uHighlight[part];
  float ndl = clamp(dot(N, uKeyDir) * 0.6 + 0.4, 0.0, 1.0);
  vec3 col = albedo * (0.3 + ndl * 0.85);
  col += vec3(1.0) * pow(clamp(dot(reflect(-V, N), uKeyDir), 0.0, 1.0), 48.0) * 0.5;
  col += base * fres * 0.9;
  // Skip expensive texture samples on distant or subpixel branches.
  float pixels = uPixel * vSurface.w * vScale / max(.00001, distance(cameraPosition, vW));
  float detail = smoothstep(2.5, 11., pixels);
  float stain;
  col = cellSurface(part, col + base * emis, N, V, detail, stain);
  // lesson animation
  float sig = 0.0;
  if (uStep < 0.0) sig = 0.0;
  else if (uStep < 0.5) { if (part == 1 || part == 7) sig = pow(max(0.0, sin(-vDist * 60.0 - uStepT * 30.0)), 18.0) * 1.6; }
  else if (uStep < 1.5) { if (soma || part == 1) sig = smoothstep(-0.25, 0.0, vDist) * (0.4 + 0.6 * uStepT); }
  else if (uStep < 2.5) { if (part == 8 || soma) sig = exp(-pow(abs(vDist - uFront * 0.1) / 0.02, 2.0)) * 3.0 + (part == 8 ? 0.6 : 0.0); }
  else if (uStep < 3.5) {
    float delta = (vDist - uFront) / 0.028;
    if (part == 4 || part == 8) sig = exp(-delta * delta) * 5.0;
    if (part == 2 || part == 3) sig = exp(-delta * delta) * 1.4;
  }
  else if (vBranch > .5) sig = 1.4 * (1. - smoothstep(0.,.14,uStepT)) * (1. - step(4.5,uStep));
  col += vec3(1.0, 0.7, 0.35) * sig * mix(1., .56 + .38*fres, detail);
  col += base * hl * (0.5 + 0.3 * sin(uTime * 4.0));
  float a = 1.0;
  if (soma) {
    #ifdef FLIP_SIDED
      col *= .59;
    #else
      a = .12 + fres * .6 + .29 * stain;
    #endif
  }
  if (vBranch > .5) col = mix(col, vec3(.79,.24,.086) * (.32 + ndl) + fres * vec3(1.,.52,.33), focus * .88 * (1. - detail * .38));
  fragColor = vec4(col, vBranch > .5 ? a : a * (1. - focus));
}`;

// Follow one continuous path from the initial segment to a terminal bouton.
// Matching endpoints avoids jumping between sibling branches with equal lengths.
export function terminalPath(builder) {
  const branches = builder.branches.filter(b => b.sign > 0);
  let branch = branches.reduce((a, b) => a.dist1 >= b.dist1 ? a : b);
  const path = [];
  while (branch) {
    path.unshift(branch);
    branch = branches.find(b => b.dist1 === branch.dist0 && b.pts.at(-1).equals(branch.pts[0]));
  }
  return path;
}

// Use a conservative near bound so flying along a long axon keeps the
// local geometry detailed even if the cell body is behind the camera.
export function needsCloseMesh(nearDepth, pixelsPerUnit, somaRadius, wasClose) {
  return nearDepth <= 0 || somaRadius * pixelsPerUnit > nearDepth * (wasClose ? 6 : 8);
}

export class CellView {
  constructor(app) {
    this.app = app;
    this.active = null;
    this.lesson = null;
    this.listeners = new Set();
    this.group = new THREE.Group();
    this.group.visible = false;
    app.engine.scene.add(this.group);
    this.uniforms = {
      uTerminal: { value: new THREE.Vector4(0, 0, 0, 0) }, uColor: { value: new THREE.Color() }, uTime: shared.uTime, uStep: { value: -1 }, uStepT: { value: 0 }, uFront: { value: 0 }, uPixel: app.neurons.uniforms.uPixel, uDetail: shared.uDetail,
      uKeyDir: shared.uKeyDir, uHighlight: { value: new Array(10).fill(0) },
    };
    const shader = { glslVersion: THREE.GLSL3, uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG };
    this.matOpaque = new THREE.ShaderMaterial(shader);
    this.bounds = new THREE.Sphere();
    this.materials = [
      this.matOpaque,
      new THREE.ShaderMaterial({ ...shader, side: THREE.BackSide }),
      new THREE.ShaderMaterial({ ...shader, transparent: true, depthWrite: false }),
    ];
    this.labelRoot = document.createElement('div');
    this.labelRoot.className = 'labels cell-labels';
    document.body.appendChild(this.labelRoot);
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type) { for (const fn of this.listeners) fn(type, this); }

  // Rank visible cell bodies by screen-space error, ignoring instances behind the eye.
  tryPick(ndc) {
    const ray = this.app.ndcRay(ndc[0], ndc[1]).ray;
    const field = this.app.neurons;
    let best = null;
    const M = new THREE.Matrix4(), p = new THREE.Vector3();
    for (const P of field.parts.values()) {
      P.part.group.updateMatrixWorld();
      P.meshes.forEach((im, pi) => {
        if (!im.visible) return;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, M);
          p.setFromMatrixPosition(M).applyMatrix4(P.part.group.matrixWorld);
          const proto = field.prototypes[pi];
          const sc = new THREE.Vector3().setFromMatrixScale(M);
          const depth = p.clone().sub(ray.origin).dot(ray.direction);
          if (depth <= 0) continue;
          const pixels = this.app.engine.frame.pixels / depth;
          const radius = proto.builder.soma.radius * Math.max(sc.x, sc.y) * pixels;
          const error = ray.distanceToPoint(p) * pixels;
          if (error > radius * 1.4 + 16) continue;
          const score = error / (radius + 6);
          if (!best || score < best.score) best = { score, P, pi, matrix: M.clone() };
        }
      });
    }
    if (!best) return false;
    this.open(best);
    return true;
  }

  // open the large (mesh-tier) neuron closest to the camera target; prefers pyramidal cells
  openNearest(preferType = TYPE.pyramidal) {
    const field = this.app.neurons;
    const target = this.app.engine.controls.target;
    const M = new THREE.Matrix4(), p = new THREE.Vector3();
    let best = null;
    for (const P of field.parts.values()) {
      P.part.group.updateMatrixWorld();
      P.meshes.forEach((im, pi) => {
        if (!im.visible) return;
        const preferred = field.prototypes[pi].type === preferType;
        if (best?.preferred && !preferred) return;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, M);
          p.setFromMatrixPosition(M).applyMatrix4(P.part.group.matrixWorld);
          const d = p.distanceToSquared(target);
          if (!best || (preferred && !best.preferred) || d < best.d) best = { preferred, d, P, pi, matrix: M.clone() };
        }
      });
    }
    if (!best) return false;
    this.open(best);
    return true;
  }

  open({ P, pi, matrix }) {
    this.close(true);
    const field = this.app.neurons;
    const proto = field.prototypes[pi];
    const B = proto.builder;
    this.axon = terminalPath(B);
    const options = { terminalBranch: this.axon.at(-1), nucleus: true, radiusScale: 1.7 };
    const geo = buildNeuronGeometry(B, { ...options, radial: 18 });
    const color = TYPE_COLORS[proto.type];
    this.uniforms.uColor.value.setRGB(...color);
    const holder = new THREE.Group();
    const body = new THREE.Mesh(geo, this.materials);
    body.renderOrder = 10;
    const distant = new THREE.Mesh(buildNeuronGeometry(B, { ...options, distant: true }), this.materials);
    distant.renderOrder = body.renderOrder;
    distant.visible = false;
    holder.add(body, distant);
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(matrix);
    // spines on dendrites
    const spines = this.makeSpines(B);
    if (spines) holder.add(spines);
    this.group.clear();
    P.part.group.add(this.group);
    this.group.add(holder);
    this.group.visible = true;
    const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    matrix.decompose(t, q, s);
    field.hidden = { part: P.part.id, x: t.x, y: t.y, z: t.z };
    field.focusFade.value = 0.12;
    field.rebuild();
    this.active = { proto, builder: B, holder, body, distant, spines, part: P.part, matrix: matrix.clone(), scale: s };
    this.anchors = this.computeAnchors(B, proto);
    this.app.select(null);
    this.emit('open');
    this.frameSubject(false, true);
  }

  world(local) {
    return local.clone().applyMatrix4(this.active.matrix).applyMatrix4(this.active.part.group.matrixWorld);
  }

  // The same path distance drives the shader pulse and the tracking camera.
  axonPoint(distance) {
    const branch = this.axon.find(b => distance <= b.dist1) || this.axon.at(-1);
    if (!branch) return new THREE.Vector3();
    const u = THREE.MathUtils.clamp((distance - branch.dist0) / (branch.dist1 - branch.dist0), 0, 1);
    const i = u * (branch.pts.length - 1), lo = Math.floor(i);
    return branch.pts[lo].clone().lerp(branch.pts[Math.ceil(i)], i - lo);
  }

  frameSubject(refit = false, opening = false) {
    const { controls: c, frame } = this.app.engine;
    const { scale, builder } = this.active;
    const stage = this.lesson?.stage;
    const radius = builder.soma.radius * Math.max(scale.x, scale.y * builder.soma.stretch);
    let target = this.world(new THREE.Vector3());
    let span = radius * 9;
    let yaw = c.yaw, pitch = c.pitch;
    let roll = 0;
    if (stage >= 4 && this.synapse) {
      target = this.synapse.group.localToWorld(new THREE.Vector3(0, stage === 4 ? -.61 : -1.025, 0));
      span = this.synapse.radius * (stage === 4 ? 3.68 : 1.65);
      ({ yaw, pitch, roll } = this.synapseAngles());
    } else if (stage != null) {
      // Look across the cell axis instead of down the axon.
      const axis = this.world(new THREE.Vector3(0, 1, 0)).sub(target).normalize();
      const side = c.direction.projectOnPlane(axis);
      if (side.lengthSq() < 0.01) side.set(1, 0, 0).projectOnPlane(axis);
      side.normalize();
      yaw = Math.atan2(side.x, side.z);
      pitch = Math.asin(THREE.MathUtils.clamp(side.y, -0.98, 0.98));
      if (stage === 0 && this.anchors.dendrite) {
        const dendrite = this.world(this.anchors.dendrite);
        span = Math.max(radius * 7, dendrite.distanceTo(target) * 1.7);
        target.lerp(dendrite, 0.44);
      } else if (stage === 1) {
        span = radius * 4.8;
      } else if (stage === 2) {
        const hill = this.world(this.anchors.hillock || this.axonPoint(0.015));
        span = Math.max(radius * 3, target.distanceTo(hill) * 1.95);
        target.lerp(hill, 0.74);
      } else if (stage === 3) {
        target = this.world(this.axonPoint(this.frontDistance()));
        span = 0.19 * scale.y;
        if (!refit || !this.trackingPose) this.trackingPose = { yaw, pitch, span };
      }
    }
    const distance = span * frame.pixels / Math.min(frame.width, frame.height);
    this.manual = false;
    if (stage === 3 && refit && !c.anim) return this.trackAxon();
    const timed = !refit && stage >= 4 && this.lesson.playing;
    const duration = refit ? .32 : timed ? 2.15 : stage >= 4 ? 1.15 : .72;
    c.flyTo({ target, distance: opening ? Math.min(c.distance, distance) : distance, yaw, pitch, roll, duration, timeline: timed ? this.lesson : null });
  }

  frontDistance() {
    const L = this.lesson;
    const progress = L.t / LESSON[3].d;
    return THREE.MathUtils.smoothstep(progress, 0, 1) * this.axon.at(-1).dist1;
  }

  makeSpines(B) {
    const r = rng(5);
    const pts = [];
    for (const br of B.branches) {
      if (br.part !== PART.dendrite) continue;
      for (let i = 1; i < br.pts.length; i++) if (r() < 0.55) pts.push({ p: br.pts[i], rad: br.radii[i] * 1.7, dir: br.pts[i].clone().sub(br.pts[i - 1]).normalize() });
    }
    if (!pts.length) return null;
    const profile = [[.33,0],[.26,.65],[.24,1.46],[.52,1.8],[.7,2.15],[.62,2.55],[.38,2.76],[0,2.82]];
    const g = new THREE.LatheGeometry(profile.map(([x,y]) => new THREE.Vector2(x*.001,y*.001)), 8);
    const n = g.attributes.position.count;
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(PART.spine), 1));
    g.setAttribute('aSurface', new THREE.Float32BufferAttribute(Array.from({ length: n*4 }, (_, i) => i%4 === 3 ? .0007 : 0), 4));
    for (const key of ['aDist','aTerminalBranch']) g.setAttribute(key, new THREE.BufferAttribute(new Float32Array(n), 1));
    const im = new THREE.InstancedMesh(g, this.matOpaque, pts.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    pts.forEach((s, i) => {
      const side = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(s.dir).normalize();
      q.setFromUnitVectors(up, side);
      M.compose(s.p.clone().addScaledVector(side, s.rad * 0.8), q, new THREE.Vector3(1, 0.6 + r() * 0.8, 1));
      im.setMatrixAt(i, M);
    });
    return im;
  }

  computeAnchors(B, proto) {
    const out = {};
    out.soma = new THREE.Vector3(B.soma.radius * 1.2, 0, 0);
    out.nucleus = new THREE.Vector3(0, 0, 0);
    const dendrites = B.branches.filter((b) => b.part === PART.dendrite);
    const basal = dendrites.find((b) => b.pts[0].y < 0) || dendrites[0];
    if (basal) out.dendrite = basal.pts[Math.floor(basal.pts.length * 0.6)].clone();
    if (proto.type === TYPE.pyramidal) { const ap = dendrites[0]; out.apical = ap.pts[Math.floor(ap.pts.length * 0.55)].clone(); }
    const hill = B.branches.find((b) => b.part === PART.hillock);
    if (hill) out.hillock = hill.pts[Math.floor(hill.pts.length / 2)].clone();
    const my = B.branches.filter((b) => b.part === PART.myelin);
    if (my.length) out.myelin = my[Math.min(1, my.length - 1)].pts[3]?.clone() || my[0].pts[0].clone();
    const nd = B.branches.filter((b) => b.part === PART.node);
    if (nd.length) out.node = nd[Math.min(1, nd.length - 1)].pts[0].clone();
    out.terminal = this.axon.at(-1).pts.at(-1).clone();
    return out;
  }

  // ------------------------------------------------------------------ synapse
  buildSynapse() {
    const { part, matrix, scale } = this.active;
    const branch = this.axon.at(-1);
    const end = this.anchors.terminal.clone().applyMatrix4(matrix);
    const up = branch.pts.at(-2).clone().applyMatrix4(matrix).sub(end);
    const radius = Math.min(.0046 * scale.x, up.length() * .52);
    up.normalize();
    const facing = this.app.engine.controls.direction.applyQuaternion(part.group.quaternion.clone().invert());
    const right = new THREE.Vector3().crossVectors(up, facing);
    if (right.lengthSq() < .0001) right.crossVectors(up, Math.abs(up.x) < .8 ? new THREE.Vector3(1,0,0) : new THREE.Vector3(0,0,1));
    right.normalize();
    const forward = new THREE.Vector3().crossVectors(right, up);
    const stalk = 1.7 * branch.radii.at(-1) * scale.x / radius;
    const synapse = this.synapse = new Synapse(radius, stalk);
    synapse.group.position.copy(end);
    synapse.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
    part.group.add(synapse.group);
    synapse.group.updateWorldMatrix(true, true);
  }

  // Rotate the camera gradually so that the terminal is viewed side-on, with
  // the receiving cell below it, regardless of how the neuron grew.
  synapseAngles() {
    const matrix = this.synapse.group.matrixWorld;
    const forward = new THREE.Vector3().setFromMatrixColumn(matrix, 2).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(matrix, 1).normalize();
    const yaw = Math.atan2(forward.x, forward.z);
    const pitch = Math.asin(THREE.MathUtils.clamp(forward.y, -.9999, .9999));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const roll = Math.atan2(-up.dot(right), up.dot(forward.cross(right)));
    return { yaw, pitch, roll };
  }

  trackAxon() {
    const { controls: c, frame } = this.app.engine;
    const target = this.world(this.axonPoint(this.frontDistance()));
    (c.anim ? c.anim.to.target : c.target).copy(target);
    c.anchor.copy(target);
    if (c.anim) return;

    const k = THREE.MathUtils.smoothstep(this.lesson.t / LESSON[3].d, .64, 1);
    const from = this.trackingPose, to = this.synapseAngles();
    const dy = to.yaw - from.yaw;
    c.yaw = from.yaw + k * Math.atan2(Math.sin(dy), Math.cos(dy));
    c.pitch = THREE.MathUtils.lerp(from.pitch, to.pitch, k);
    c.roll = k * to.roll;
    const span = THREE.MathUtils.lerp(Math.log(from.span), Math.log(this.synapse.radius * 9), k);
    c.anchorDist = c.distance = Math.exp(span) * frame.pixels / Math.min(frame.width, frame.height);
    c.apply();
  }

  // ------------------------------------------------------------------ lesson (player interface)
  startLesson() {
    this.lesson = { def: { name: 'Bir nöronda sinyal iletimi', stages: LESSON }, stage: 0, t: 0, playing: true, speed: 1, kind: 'cell' };
    this.enterStage();
  }
  stop() {
    this.lesson = null;
    this.matOpaque.transparent = false;
    this.uniforms.uStep.value = -1;
    if (this.synapse) this.synapse.group.visible = false;
    this.uniforms.uTerminal.value.w = 0;
    this.emit('lesson');
    this.frameSubject();
  }
  toggle() { if (this.lesson) { this.lesson.playing = !this.lesson.playing; this.emit('lesson'); } }
  setSpeed(s) { if (this.lesson) { this.lesson.speed = s; this.emit('lesson'); } }
  step(d) { if (!this.lesson) return; this.lesson.stage = Math.max(0, Math.min(LESSON.length - 1, this.lesson.stage + d)); this.lesson.t = 0; this.enterStage(); }
  goto(i) { if (!this.lesson) return; this.lesson.stage = i; this.lesson.t = 0; this.enterStage(); }
  restart() { if (!this.lesson) return; this.lesson.stage = 0; this.lesson.t = 0; this.lesson.playing = true; this.enterStage(); }

  enterStage() {
    this.uniforms.uStep.value = this.lesson.stage;
    const connected = this.lesson.stage >= 3;
    this.matOpaque.transparent = connected;
    if (connected && !this.synapse) this.buildSynapse();
    if (this.synapse) this.synapse.group.visible = connected;
    this.uniforms.uTerminal.value.w = 0;
    // Render the caption and controls before measuring the available space.
    this.emit('lesson');
    this.frameSubject();
  }

  close(silent) {
    if (!this.active) return;
    const geometries = new Set();
    const materials = new Set();
    const dispose = obj => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material && obj.material !== this.matOpaque && obj.material !== this.materials) materials.add(obj.material);
      if (obj.isInstancedMesh) obj.dispose();
    };
    this.group.traverse(dispose);
    this.synapse?.group.traverse(dispose);
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    this.app.engine.controls.roll = 0;
    this.active.part.group.remove(this.group);
    this.group.clear();
    this.group.visible = false;
    if (this.synapse) { this.synapse.group.removeFromParent(); this.synapse = null; }
    this.active = null;
    this.lesson = null;
    this.uniforms.uTerminal.value.w = 0;
    this.matOpaque.transparent = false;
    this.uniforms.uStep.value = -1;
    this.app.neurons.hidden = null;
    this.app.neurons.focusFade.value = 1;
    this.app.neurons.rebuild();
    this.labelRoot.innerHTML = '';
    if (!silent) this.emit('close');
  }

  update(dt) {
    if (!this.active) { this.labelRoot.style.display = 'none'; return; }
    const L = this.lesson;
    if (L) {
      let st = L.def.stages[L.stage];
      if (L.playing) {
        L.t += dt * L.speed;
        if (L.t > st.d) {
          if (L.stage < L.def.stages.length - 1) { L.stage++; L.t = 0; this.enterStage(); st = L.def.stages[L.stage]; }
          else { L.t = st.d; L.playing = false; this.emit('lesson'); }
        }
      }
      this.uniforms.uStepT.value = Math.min(1, L.t / st.d);
      this.uniforms.uFront.value = L.stage === 3 ? this.frontDistance() : L.t * 0.4;
      if (L.stage === 3 && !this.manual) this.trackAxon();
      // membrane potential readout (illustrative)
      const prev = L.stage > 0 ? L.def.stages[L.stage - 1].v : -70;
      let v = prev + (st.v - prev) * Math.min(1, L.t / (st.d * 0.6));
      if (L.stage === 2) v = L.t < 1.2 ? -55 + (L.t / 1.2) * 85 : 30 - Math.min(1, (L.t - 1.2) / 1.5) * 100 + Math.max(0, (L.t - 2.7)) * 6;
      L.voltage = Math.max(-80, Math.min(35, v));
      if (this.synapse?.group.visible) {
        const w = this.world(this.anchors.terminal);
        this.uniforms.uTerminal.value.set(w.x, w.y, w.z, this.synapse.radius * 1.45);
        const t = L.stage === 3 ? 0 : L.stage === 4 ? L.t : LESSON[4].d + L.t;
        if (t !== this.synapse.clock.value) this.synapse.update(t);
      }
      for (let i = 0; i < 10; i++) this.uniforms.uHighlight.value[i] = 0;
    }
    this.updateDetail();
    this.renderLabels();
  }

  updateDetail() {
    const { holder, body, distant, builder, scale, spines } = this.active;
    holder.updateWorldMatrix(true, false);
    this.bounds.copy(body.geometry.boundingSphere).applyMatrix4(holder.matrixWorld);
    const near = this.bounds.distanceToPoint(this.app.engine.camera.position);
    const pixels = this.uniforms.uPixel.value * Math.max(scale.x, scale.y, scale.z);
    const close = needsCloseMesh(near, pixels, builder.soma.radius, body.visible);
    body.visible = close;
    distant.visible = !close;
    if (spines) spines.visible = close && near < .0014 * pixels && !(this.lesson?.stage >= 4);
  }

  renderLabels() {
    const root = this.labelRoot;
    root.style.display = this.app.labels.enabled && this.app.settings.labels ? '' : 'none';
    const frame = this.app.engine.frame;
    const cam = this.app.engine.camera;
    const vw = this.app.engine.viewport.w, vh = this.app.engine.viewport.h;
    const items = [];
    const M = this.active.matrix.clone().premultiply(this.active.part.group.matrixWorld);
    const focus = this.lesson ? LESSON[this.lesson.stage].focus : null;
    for (const [key, p] of Object.entries(this.anchors)) {
      if (this.lesson?.stage >= 4) continue;
      if (this.lesson?.stage === 3 && key === 'node' && this.axon.some(b => b.part === PART.node)) {
        const d = this.frontDistance();
        const node = this.axon.filter(b => b.part === PART.node).reduce((a, b) => Math.abs(a.dist0 - d) < Math.abs(b.dist0 - d) ? a : b);
        items.push({ key, w: this.world(node.pts[0]) });
      } else items.push({ key, w: p.clone().applyMatrix4(M) });
    }
    if (this.synapse && this.lesson && this.lesson.stage >= 4) {
      const g = this.synapse.group;
      const label = (key, x, y, text) => items.push({ key, text, left: x < 0, w: new THREE.Vector3(x,y,0).applyMatrix4(g.matrixWorld) });
      if (this.lesson.stage === 4) label('terminal', .64, .51);
      label('vesicle', -.51, -.24, 'Sinaptik kesecikler');
      label('synapse', .82, -1.04);
      label('receptor', -.64, -1.26, 'Reseptörler');
    }
    // greedy placement: the focused part first, then try a few offsets around each anchor
    const placed = [];
    const OFF = [[14, -30, -0.9], [14, 8, 0.9], [-1, -30, -2.24], [-1, 8, 2.24], [14, -56, -1.2], [-1, -56, -1.95]];
    const cands = [];
    for (const it of items) {
      const v = it.w.clone().project(cam);
      if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      const name = it.text || CELL_PARTS[it.key]?.name || it.key;
      const on = focus === it.key || (focus === 'dendrite' && it.key === 'apical');
      cands.push({ left: it.left, x: (v.x * 0.5 + 0.5) * vw, y: (-v.y * 0.5 + 0.5) * vh, name, on, w: name.length * 7.2 + 18 });
    }
    cands.sort((a, b) => b.on - a.on);
    let html = '';
    for (const c of cands) {
      // Place callouts outside the cleft so the entire path stays visible.
      const offsets = c.left === undefined ? OFF : c.left ? [OFF[3], OFF[2], OFF[5]] : [OFF[0], OFF[1], OFF[4]];
      for (const [ox, oy, rot] of offsets) {
        const bx = ox < 0 ? c.x - c.w - 14 : c.x + ox, by = c.y + oy;
        const box = [bx - 3, by - 3, bx + c.w + 3, by + 25];
        if (box[0] < frame.left || box[1] < frame.top || box[2] > frame.right || box[3] > frame.bottom) continue;
        if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
        placed.push(box);
        const len = Math.hypot(ox < 0 ? 14 : ox, oy + 12) * 0.62;
        html += `<div class="label cell${c.on ? ' focus' : ''}" style="transform:translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)"><i style="width:${len.toFixed(0)}px;transform:rotate(${rot}rad)"></i><b style="transform:translate(${(bx - c.x).toFixed(1)}px,${oy}px)">${c.name}</b></div>`;
        break;
      }
    }
    root.innerHTML = html;
  }
}
