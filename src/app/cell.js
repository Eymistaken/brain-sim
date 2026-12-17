import * as THREE from 'three';
import { buildNeuronGeometry, PART, TYPE, rng } from '../neurons/morphology.js';
import { TYPE_COLORS } from '../neurons/field.js';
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
  { title: 'Miyelinli akson boyunca iletim', text: 'Sinyal miyelinle yalıtılmış bölgeleri atlayıp Ranvier boğumlarında yeniden üretilir (sıçramalı iletim). Gerçekte saniyede 100 metreye kadar ulaşabilir; burada izlenebilmesi için çok yavaşlatılmıştır.', focus: 'node', v: -70, d: 6 },
  { title: 'Akson ucunda salınım', text: 'Sinyal akson ucuna ulaşınca kalsiyum kanalları açılır. Nörotransmiter dolu kesecikler zarla kaynaşır ve içeriklerini sinaptik aralığa boşaltır.', focus: 'terminal', v: -70, d: 6, synapse: true },
  { title: 'Sinapsta bir sonraki hücre', text: 'Nörotransmiter molekülleri aralığı geçer ve karşı hücrenin dendritik dikenindeki reseptörlere bağlanır. İyon kanalları açılır ve sinyal yeni hücrede küçük bir potansiyel olarak devam eder. Kullanılan moleküller geri alınır veya parçalanır.', focus: 'synapse', v: -70, d: 7, synapse: true },
];

const VERT = /* glsl */ `
in float aDist;
in float aPart;
out vec3 vN; out vec3 vW; out float vDist; out float vPart;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vDist = aDist; vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FRAG = /* glsl */ `
precision highp float;
out highp vec4 fragColor;
uniform vec3 uColor; uniform float uTime; uniform float uStep; uniform float uStepT; uniform float uFront; uniform float uPass; uniform vec3 uKeyDir;
uniform float uHighlight[10];
in vec3 vN; in vec3 vW; in float vDist; in float vPart;
void main() {
  int part = int(vPart + 0.5);
  bool soma = part == 0;
  if (uPass < 0.5 && soma) discard;
  if (uPass > 0.5 && !soma) discard;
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
  else { if (part == 5 || part == 2) sig = 0.6 + 0.6 * sin(uTime * 6.0); }
  col += vec3(1.0, 0.7, 0.35) * sig;
  col += base * emis + base * hl * (0.5 + 0.3 * sin(uTime * 4.0));
  float a = 1.0;
  if (soma) { a = 0.32 + fres * 0.6; col *= 1.1; }
  fragColor = vec4(col, a);
}`;

// translucent membrane: faint body, bright rim, like a cell-biology illustration
function membraneMaterial(color, base = 0.1) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uColor: { value: new THREE.Color(color) }, uBase: { value: base } },
    vertexShader: `out vec3 vN; out vec3 vV;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `precision highp float; out highp vec4 fragColor; uniform vec3 uColor; uniform float uBase; in vec3 vN; in vec3 vV;
void main() { vec3 N = normalize(vN); float f = pow(1.0 - abs(dot(N, normalize(vV))), 2.2); fragColor = vec4(uColor * (0.35 + f * 1.8), uBase + f * 0.75); }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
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
      uColor: { value: new THREE.Color() }, uTime: shared.uTime, uStep: { value: -1 }, uStepT: { value: 0 }, uFront: { value: 0 }, uPass: { value: 0 },
      uKeyDir: shared.uKeyDir, uHighlight: { value: new Array(10).fill(0) },
    };
    this.matOpaque = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...this.uniforms, uPass: { value: 0 } }, vertexShader: VERT, fragmentShader: FRAG });
    this.matSoma = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...this.uniforms, uPass: { value: 1 } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false });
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
    const geo = buildNeuronGeometry(B, { radial: 12, somaDetail: 4, nucleus: true, radiusScale: 1.7 });
    const color = TYPE_COLORS[proto.type];
    this.uniforms.uColor.value.setRGB(...color);
    const body = new THREE.Mesh(geo, this.matOpaque);
    const soma = new THREE.Mesh(geo, this.matSoma);
    soma.renderOrder = 10;
    const holder = new THREE.Group();
    holder.add(body, soma);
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
    this.active = { proto, builder: B, holder, part: P.part, matrix: matrix.clone(), scale: s };
    this.terminal = null;
    this.anchors = this.computeAnchors(B, proto);
    this.axon = B.branches.filter(b => [PART.hillock, PART.myelin, PART.node].includes(b.part));
    if (!this.axon.length) this.axon = B.branches.filter(b => b.part === PART.axon).slice(0, 1);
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
    if (stage >= 4 && this.synapse) {
      const r = this.synapse.R * scale.x;
      target = this.synapse.group.position.clone();
      target.y -= r * (stage === 4 ? 0.55 : 1.1);
      span = r * (stage === 4 ? 4.3 : 2.65);
      pitch = 0.06;
      yaw = 0;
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
      }
    }
    const distance = span * frame.pixels / Math.min(frame.width, frame.height);
    this.manual = false;
    c.flyTo({ target, distance: opening ? Math.min(c.distance, distance) : distance, yaw, pitch, duration: refit ? 0.32 : 0.72 });
  }

  frontDistance() {
    const L = this.lesson;
    const progress = L.t / LESSON[3].d;
    return progress * (this.axon.at(-1)?.dist1 || this.active.proto.axonLength);
  }

  makeSpines(B) {
    const r = rng(5);
    const pts = [];
    for (const br of B.branches) {
      if (br.part !== PART.dendrite) continue;
      for (let i = 1; i < br.pts.length; i++) if (r() < 0.55) pts.push({ p: br.pts[i], rad: br.radii[i] * 1.7, dir: br.pts[i].clone().sub(br.pts[i - 1]).normalize() });
    }
    if (!pts.length) return null;
    const g = new THREE.CapsuleGeometry(0.0006, 0.0016, 2, 6);
    g.translate(0, 0.0014, 0);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(...TYPE_COLORS[0]).multiplyScalar(0.55) });
    const im = new THREE.InstancedMesh(g, mat, pts.length);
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
    if (B.boutons.length) {
      const bt = B.boutons.reduce((a, b) => (b.dist > a.dist ? b : a));
      out.terminal = bt.p.clone();
      this.terminal = bt;
    }
    if (!this.terminal) {
      const end = B.branches.filter(b => b.part === PART.axon).at(-1);
      if (end) {
        this.terminal = { p: end.pts.at(-1), r: end.radii.at(-1) };
        out.terminal = this.terminal.p.clone();
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ synapse
  buildSynapse() {
    if (this.synapse || !this.terminal || !this.active) return;
    const bt = this.terminal;
    const g = new THREE.Group();
    const R = Math.max(0.0035, bt.r * 1.7);
    // bouton (translucent so the vesicles show)
    const bMat = membraneMaterial(0xffb070, 0.08);
    const bouton = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 28), bMat);
    bouton.renderOrder = 12;
    g.add(bouton);
    // vesicles
    const r = rng(17);
    const vg = new THREE.SphereGeometry(R * 0.075, 10, 8);
    const vm = new THREE.MeshStandardMaterial({ color: 0xffe6c4, emissive: 0x7a4412, roughness: 0.35 });
    const ves = new THREE.InstancedMesh(vg, vm, 70);
    const M = new THREE.Matrix4();
    const vesPos = [];
    for (let i = 0; i < 70; i++) {
      let p;
      do { p = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).multiplyScalar(R * 0.78); } while (p.length() > R * 0.78);
      if (i < 18) p.y = -R * (0.55 + r() * 0.2);
      vesPos.push(p);
      M.makeTranslation(p.x, p.y, p.z);
      ves.setMatrixAt(i, M);
    }
    g.add(ves);
    // postsynaptic dendritic spine head across the cleft
    const cleft = R * 0.22;
    const sMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(...TYPE_COLORS[0]).multiplyScalar(0.7), roughness: 0.45, emissive: 0x0a2a33 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(R * 0.85, 32, 20, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65), sMat);
    head.position.y = -R - cleft - R * 0.85 * Math.cos(Math.PI * 0.35);
    head.scale.set(1.15, 0.7, 1.15);
    g.add(head);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.22, R * 0.28, R * 1.6, 16), sMat);
    neck.position.y = head.position.y - R * 0.9;
    g.add(neck);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.55, R * 0.55, R * 8, 20), sMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.y = neck.position.y - R * 1.2;
    g.add(shaft);
    // receptors (postsynaptic density)
    const rec = new THREE.InstancedMesh(new THREE.CylinderGeometry(R * 0.03, R * 0.03, R * 0.12, 6), new THREE.MeshStandardMaterial({ color: 0x8be8ff, emissive: 0x1a5566 }), 40);
    const topY = -R - cleft;
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.55;
      M.makeTranslation(Math.cos(a) * d, topY - R * 0.04 - (d / R) * (d / R) * R * 0.18, Math.sin(a) * d);
      rec.setMatrixAt(i, M);
    }
    g.add(rec);
    // neurotransmitter particles
    const ntCount = 160;
    const nt = new THREE.InstancedMesh(new THREE.SphereGeometry(R * 0.022, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffd27a }), ntCount);
    nt.count = 0;
    g.add(nt);
    const ntData = Array.from({ length: ntCount }, () => ({ x: (r() - 0.5) * R * 1.0, z: (r() - 0.5) * R * 1.0, delay: r() * 1.2, speed: 0.6 + r() * 0.8, wob: r() * 6 }));
    // place at the terminal; orient the cleft away from the axon direction
    // preterminal axon entering the bouton from above
    const axMat = new THREE.MeshStandardMaterial({ color: 0xffd9b0, roughness: 0.5, emissive: 0x3a1c08 });
    const ax = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.17, R * 0.3, R * 3, 16), axMat);
    ax.position.y = R * 1.95;
    g.add(ax);
    // shown upright in world space at the terminal (the rest of the cell is hidden at this scale),
    // so the cleft always reads top-to-bottom: axon, bouton, cleft, spine, dendrite
    const holder = new THREE.Group();
    this.active.part.group.updateMatrixWorld();
    holder.position.copy(bt.p).applyMatrix4(this.active.matrix).applyMatrix4(this.active.part.group.matrixWorld);
    holder.scale.setScalar(this.active.scale.x);
    holder.add(g);
    this.app.engine.scene.add(holder);
    this.synapse = { group: holder, ves, vesPos, nt, ntData, R, cleft, topY, t: 0 };
    holder.updateMatrixWorld(true);
  }

  // ------------------------------------------------------------------ lesson (player interface)
  startLesson() {
    this.lesson = { def: { name: 'Bir nöronda sinyal iletimi', stages: LESSON }, stage: 0, t: 0, playing: true, speed: 1, kind: 'cell' };
    this.enterStage();
  }
  stop() {
    this.lesson = null;
    this.uniforms.uStep.value = -1;
    if (this.synapse) this.synapse.group.visible = false;
    this.active.holder.visible = true;
    this.emit('lesson');
    this.frameSubject();
  }
  toggle() { if (this.lesson) { this.lesson.playing = !this.lesson.playing; this.emit('lesson'); } }
  setSpeed(s) { if (this.lesson) { this.lesson.speed = s; this.emit('lesson'); } }
  step(d) { if (!this.lesson) return; this.lesson.stage = Math.max(0, Math.min(LESSON.length - 1, this.lesson.stage + d)); this.lesson.t = 0; this.enterStage(); }
  goto(i) { if (!this.lesson) return; this.lesson.stage = i; this.lesson.t = 0; this.enterStage(); }
  restart() { if (!this.lesson) return; this.lesson.stage = 0; this.lesson.t = 0; this.lesson.playing = true; this.enterStage(); }

  enterStage() {
    const st = LESSON[this.lesson.stage];
    this.uniforms.uStep.value = this.lesson.stage;
    if (st.synapse) this.buildSynapse();
    this.active.holder.visible = !st.synapse || !this.synapse;
    if (this.synapse) this.synapse.group.visible = !!st.synapse;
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
      if (obj.material && obj.material !== this.matOpaque && obj.material !== this.matSoma) materials.add(obj.material);
      if (obj.isInstancedMesh) obj.dispose();
    };
    this.group.traverse(dispose);
    this.synapse?.group.traverse(dispose);
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    this.active.part.group.remove(this.group);
    this.group.clear();
    this.group.visible = false;
    if (this.synapse) { this.synapse.group.removeFromParent(); this.synapse = null; }
    this.active = null;
    this.lesson = null;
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
      if (L.stage === 3 && !this.manual) {
        const c = this.app.engine.controls;
        const point = this.world(this.axonPoint(this.uniforms.uFront.value));
        (c.anim ? c.anim.to.target : c.target).copy(point);
        c.anchor.copy(point);
      }
      // membrane potential readout (illustrative)
      const prev = L.stage > 0 ? L.def.stages[L.stage - 1].v : -70;
      let v = prev + (st.v - prev) * Math.min(1, L.t / (st.d * 0.6));
      if (L.stage === 2) v = L.t < 1.2 ? -55 + (L.t / 1.2) * 85 : 30 - Math.min(1, (L.t - 1.2) / 1.5) * 100 + Math.max(0, (L.t - 2.7)) * 6;
      L.voltage = Math.max(-80, Math.min(35, v));
      // synapse animation
      const S = this.synapse;
      if (S) {
        S.t = L.stage === 5 ? LESSON[4].d + L.t : L.t;
        const release = L.stage >= 4 ? Math.max(0, S.t - 1.1) : 0;
        const M = new THREE.Matrix4();
        let n = 0;
        for (const d of S.ntData) {
          const tt = release - d.delay;
          if (tt <= 0) continue;
          const y = -S.R * 0.95 - Math.min(1, tt * d.speed * 0.9) * (S.cleft + S.R * 0.02);
          const wob = Math.sin(tt * 9 + d.wob) * S.R * 0.03;
          M.makeTranslation(d.x + wob, y, d.z - wob);
          S.nt.setMatrixAt(n++, M);
        }
        S.nt.count = n;
        S.nt.instanceMatrix.needsUpdate = true;
        // docked vesicles fuse and shrink
        for (let i = 0; i < 18; i++) {
          const k = Math.max(0, 1 - Math.max(0, release - i * 0.05) * 1.5);
          const p = S.vesPos[i];
          M.makeScale(k, k, k).setPosition(p.x, p.y - (1 - k) * S.R * 0.15, p.z);
          S.ves.setMatrixAt(i, M);
        }
        S.ves.instanceMatrix.needsUpdate = true;
      }
      for (let i = 0; i < 10; i++) this.uniforms.uHighlight.value[i] = 0;
    }
    this.renderLabels();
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
      if (this.synapse && this.lesson && this.lesson.stage >= 4 && key !== 'terminal') continue;
      if (this.lesson?.stage === 3 && key === 'node' && this.axon.some(b => b.part === PART.node)) {
        const d = this.frontDistance();
        const node = this.axon.filter(b => b.part === PART.node).reduce((a, b) => Math.abs(a.dist0 - d) < Math.abs(b.dist0 - d) ? a : b);
        items.push({ key, w: this.world(node.pts[0]) });
      } else items.push({ key, w: p.clone().applyMatrix4(M) });
    }
    if (this.synapse && this.lesson && this.lesson.stage >= 4) {
      const g = this.synapse.group;
      const a = new THREE.Vector3(this.synapse.R * 0.9, -this.synapse.R - this.synapse.cleft * 0.5, 0);
      items.push({ key: 'synapse', w: a.applyMatrix4(g.matrixWorld) });
      items.push({ key: 'vesicle', w: new THREE.Vector3(-this.synapse.R * 0.3, this.synapse.R * 0.2, 0).applyMatrix4(g.matrixWorld), text: 'Kesecikler (nörotransmiter)' });
      items.push({ key: 'receptor', w: new THREE.Vector3(-this.synapse.R * 0.5, this.synapse.topY - this.synapse.R * 0.15, 0).applyMatrix4(g.matrixWorld), text: 'Reseptörler (karşı hücre)' });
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
      cands.push({ x: (v.x * 0.5 + 0.5) * vw, y: (-v.y * 0.5 + 0.5) * vh, name, on, w: name.length * 7.2 + 18 });
    }
    cands.sort((a, b) => b.on - a.on);
    let html = '';
    for (const c of cands) {
      for (const [ox, oy, rot] of OFF) {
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
