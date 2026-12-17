import * as THREE from 'three';
import { NOISE } from '../gfx/glsl.js';
import { rng } from '../neurons/morphology.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
const tau = Math.PI * 2;
const floor = -0.80, roof = -1.29;

// Distances in this group are multiples of the terminal radius. The cleft is
// deliberately enlarged so that individual diffusion paths can be followed.
function membrane(profile, upper, clock) {
  const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => V(r, y, 0)));
  const points = curve.getPoints(84).map(p => new THREE.Vector2(p.x, p.y));
  const geo = new THREE.LatheGeometry(points, 96);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z), a = Math.atan2(z, x);
    const offset = smooth(r, 0.56, 0.96);
    const folds = 0.046 * Math.sin(a * 3 + y * 3) + 0.027 * Math.cos(a * 5 - y * 2)
      + 0.012 * Math.sin(a * 11 + y * 6) + 0.007 * Math.cos(a * 17 - y * 11);
    const width = 1 + offset * folds;
    pos.setXYZ(i, x * width + 0.055 * Math.sin(y * 3) * offset,
      y + offset * 0.035 * Math.sin(a * 4 + y), z * width);
  }
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uClock: clock },
    defines: { UPPER: upper ? 1 : 0 },
    glslVersion: THREE.GLSL3,
    vertexShader: `
      out vec3 p, n, eye;
      void main() {
        p = position;
        n = normalMatrix * normal;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        eye = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      precision highp float;
      ${NOISE}
      in vec3 p, n, eye;
      uniform float uClock;
      out vec4 fragColor;
      void main() {
        vec3 V = normalize(eye);
        vec3 N = normalize(n);
        float rim = pow(1.0 - abs(clamp(dot(V, N), -1., 1.)), 2.1);
        float coarse = noised(p * vec3(5., 7., 5.)).x;
        vec4 grain = noised(p * 39. + coarse * 1.8);
        vec4 micro = noised(p * 112.);
        float detail = 1. - smoothstep(0.005, 0.022, length(fwidth(p)));
        vec3 slope = grain.yzw * .073 + micro.yzw * (.067 * detail);
        // Derive a tangent frame from the interpolated surface coordinates.
        vec3 tx = normalize(dFdx(p)), ty = normalize(dFdy(p));
        N = normalize(N + vec3(dot(tx, slope), dot(ty, slope), 0.));
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(vec3(-.55, .74, .6));
        float diffuse = max(0., .45 + .55 * dot(N,L));
        float glint = pow(max(0., dot(N, normalize(V + L))), 39.);
        float tissue = clamp(.46 + coarse * .8 + grain.x * .45 + micro.x * .4 * detail, 0., 1.);
        float dist = length(p.xz);
        #if UPPER
          vec3 color = mix(vec3(.25,.047,.038), vec3(1.35,.54,.19), tissue);
          vec3 edge = vec3(1.8,.65,.24);
          float zone = smoothstep(.56,.79,-p.y);
          float wave = exp(-4. * abs(p.y - (1.8 - uClock * 1.27)));
          float cut = smoothstep(.58, .96, dist) + smoothstep(.48, .96, p.y);
          float alpha = gl_FrontFacing ? clamp(.09 + .72 * rim + .60 * cut + .19 * zone, .09, 1.) : .80;
        #else
          vec3 color = mix(vec3(.024,.065,.14), vec3(.12,.56,.61), tissue);
          vec3 edge = vec3(.21,1.05,1.17);
          float zone = smoothstep(-1.55,-1.30,p.y);
          float wave = 0.;
          for (int i = 0; i < 4; i++) {
            float delay = uClock - 6.2 - float(i) * 1.35;
            float delta = length(vec2(dist, p.y + 1.29)) - delay * .86;
            wave += .48 * exp(-delta * delta * 22.) * smoothstep(0., .25, delay);
          }
          float alpha = 1.;
        #endif
        // A granular band at the active zone emphasizes the two membrane edges.
        float band = 1. - smoothstep(.008, .052, min(abs(p.y + .8), abs(p.y + 1.29)));
        float bead = .5 + .5 * cos(145. * atan(p.z,p.x) + grain.x * 1.3);
        color += edge * band * (.18 + bead * .46);
        vec3 col = color * (.34 + 1.13 * diffuse) + vec3(.89,.9,1.) * glint * .62;
        col += edge * (.72 * rim + zone * (.17 + .32 * tissue) + .84 * wave);
        fragColor = vec4(col, alpha);
      }`,
    side: upper ? THREE.DoubleSide : THREE.FrontSide,
    transparent: upper, depthWrite: !upper,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = upper ? 14 : 0;
  return mesh;
}

// Render the contents through the front of the bouton. An opaque backing
// provides a depth sample for the atlas fog pass behind the vesicles.
function bouton(clock, radius) {
  const shell = membrane([[0, floor], [.3, floor], [.59, floor], [.77, -.764], [.93, -.62],
    [1.02, -.35], [1.01, -.03], [.9, .32], [.71, .58], [.45, .79], [.29, 1.02],
    [radius * 1.03, 1.4], [radius, 1.84]], true, clock);
  const back = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial({ color: 0x722b23, side: THREE.BackSide }));
  back.renderOrder = -1;
  return [back, shell];
}

function instances(group, geo, mat, count) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // The active particle count and bounds change throughout a release.
  mesh.frustumCulled = false;
  group.add(mesh);
  return mesh;
}

function vesicleMaterial() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: `
      out vec3 N, V, P;
      void main() {
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position,1.);
        N = normalize(normalMatrix * normal);
        P = position;
        V = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      precision highp float;
      in vec3 N,V,P;
      out vec4 fragColor;
      void main() {
        vec3 n = normalize(N), v = normalize(V);
        float f = 1. - clamp(dot(n,v),0.,1.);
        vec3 l = normalize(vec3(-.5,.8,.62));
        float bright = clamp(dot(n,l),0.,1.);
        float highlight = pow(max(0.,dot(normalize(l+v),n)),32.);
        float speck = sin(17.*P.y + 3.*P.z) * cos(15.*P.x + 7.*P.z);
        vec3 c = mix(vec3(.36,.055,.018), vec3(1.65,.63,.14), bright * .8 + .14 * speck);
        c += vec3(1.,.68,.25) * (pow(f,1.7)*2.9 + .4 * pow(1.-f,6.));
        fragColor = vec4(c + vec3(2.9,2.5,1.6)*highlight,1.);
      }`,
  });
}

const sites = [[-.39, .1], [.32, -.24], [.06, .34], [-.21, -.29], [.4, .22], [0, -.04]];
const receptorCount = 21;
const perSite = 18;
const startTime = i => 3.05 + i * 1.19;

export class Synapse {
  constructor(radius, stalkRadius) {
    this.group = new THREE.Group();
    this.group.scale.setScalar(radius);
    this.radius = radius;
    this.clock = { value: 0 };
    this.group.add(...bouton(this.clock, stalkRadius));
    this.group.add(membrane([[.31, -3.85], [.23, -3.2], [.245, -2.78], [.39, -2.43],
      [.67, -2.19], [.93, -1.98], [1.065, -1.68], [1.01, -1.47], [.87, -1.35],
      [.58, roof], [.28, roof], [0, roof]], false, this.clock));
    const shaft = new THREE.CatmullRomCurve3([V(-26,-2.45,-1.8), V(-7,-3.45,-.45), V(-3,-3.72,.12),
      V(0,-3.96,0), V(2.6,-3.7,-.2), V(7,-4.24,.26), V(26,-1.8,1.8)]);
    this.group.add(new THREE.Mesh(new THREE.TubeGeometry(shaft, 68, .46, 32),
      new THREE.MeshStandardMaterial({ color: 0x459fa8, roughness: .53 })));

    const rand = rng(197);
    this.matrix = new THREE.Matrix4();
    this.poreScale = new THREE.Vector3();
    this.tilt = new THREE.Matrix4().makeRotationZ(-.15);
    this.reserve = [];
    // Space vesicles apart and leave a clear path for the docking row.
    for (let i = 0; i < 500 && this.reserve.length < 38; i++) {
      const p = V(rand() * 1.62 - .81, rand() * .92 - .32, rand() * 1.62 - .81);
      const r = .079 + rand() * .065;
      if (p.length() + r > .83 || this.reserve.some(v => v.p.distanceTo(p) < v.r + r + .026)) continue;
      this.reserve.push({ p, r });
    }
    this.vesicles = instances(this.group, new THREE.SphereGeometry(1, 28, 18), vesicleMaterial(), this.reserve.length + sites.length);
    this.pores = instances(this.group, new THREE.TorusGeometry(1, .18, 8, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.26, .24) }), sites.length);

    // Each receptor is a cluster of four lobes surrounding a central pore.
    this.receptors = Array.from({ length: receptorCount }, (_, i) => {
      const a = i * 2.39996, r = .68 * Math.sqrt(i / receptorCount);
      return V(Math.cos(a) * r, roof + .115, Math.sin(a) * r);
    });
    const protein = new THREE.CapsuleGeometry(.024, .084, 5, 10);
    const pos = protein.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const w = .8 + .32 * Math.sin(58*y) + .23 * Math.cos(95*y);
      pos.setXYZ(i, pos.getX(i) * w, y, pos.getZ(i) * w);
    }
    protein.computeVertexNormals();
    this.channels = instances(this.group, protein,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .32 }), receptorCount * 4);
    this.rest = new THREE.Color(.05, .52, .57);
    this.lit = new THREE.Color(.42, 2.7, 2.1);
    this.tint = new THREE.Color();
    this.activation = new Float32Array(receptorCount);
    this.paths = Array.from({ length: sites.length * perSite }, (_, i) => {
      const site = Math.floor(i / perSite);
      const [x,z] = sites[site];
      const index = (i * 13 + site * 2) % receptorCount;
      const bind = i % 3 === 0;
      const dest = bind ? this.receptors[index] : V(rand() * 1.32 - .66, roof + .18 + rand() * .14, rand() * 1.1 - .55);
      const phase = rand() * tau, start = startTime(site) + rand() * .74;
      // Leave time for unbinding and clearance before the lesson ends.
      const duration = Math.min(1.65 + rand() * 1.32, (13.85 - start) / 1.52);
      return { x, z, dest, bind, index, phase, start, duration, size: .015 + rand() * .01 };
    });
    this.molecules = instances(this.group, new THREE.SphereGeometry(1, 12, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(6.2, 3.25, .38) }), this.paths.length);
    this.update(0);
  }

  update(t) {
    this.clock.value = t;
    const m = this.matrix;
    this.reserve.forEach(({ p, r }, i) => {
      const drift = .013 * Math.sin(t * 1.9 + i * 2.43);
      this.vesicles.setMatrixAt(i, m.makeScale(r,r,r).setPosition(p.x + drift, p.y, p.z - drift));
    });
    sites.forEach(([x,z], i) => {
      const dt = t - startTime(i);
      const docking = smooth(dt, -1.85, -.12);
      const fuse = smooth(dt, -.14, .91);
      const r = .134 * (1 - fuse);
      const y = floor + .34 - docking * .207 - fuse * .133;
      this.vesicles.setMatrixAt(this.reserve.length + i, m.makeScale(r, r * (1 - .42 * fuse), r).setPosition(x,y,z));
      const opening = .088 * smooth(dt, -.17, .13) * (1 - smooth(dt, .75, 1.32));
      m.makeRotationX(Math.PI / 2).scale(this.poreScale.setScalar(opening)).setPosition(x, floor - .005, z);
      this.pores.setMatrixAt(i, m);
    });
    this.activation.fill(0);
    let count = 0;
    for (const p of this.paths) {
      const u = (t - p.start) / p.duration;
      if (u <= 0 || u >= 1.52) continue;
      const k = smooth(u, 0, 1);
      const drift = Math.sin(k * Math.PI);
      const x = THREE.MathUtils.lerp(p.x, p.dest.x, k) + drift * .067 * Math.sin(17*u + p.phase);
      const z = THREE.MathUtils.lerp(p.z, p.dest.z, k) + drift * .088 * Math.cos(14*u + p.phase);
      const y = THREE.MathUtils.lerp(floor + .037, p.dest.y, k) + drift * .036 * Math.sin(19*u + p.phase);
      const r = p.size * smooth(u, 0, .09) * (1 - smooth(u, p.bind ? 1.26 : .83, 1.52));
      this.molecules.setMatrixAt(count++, m.makeScale(r,r,r).setPosition(x,y,z));
      if (p.bind) {
        const response = smooth(u, .94, 1.05) * (1 - smooth(u, 1.26, 1.5));
        this.activation[p.index] = Math.max(response, this.activation[p.index]);
      }
    }
    this.molecules.count = count;
    this.receptors.forEach((p, i) => {
      const active = this.activation[i];
      this.tint.copy(this.rest).lerp(this.lit, active);
      for (let j = 0; j < 4; j++) {
        const a = i + j * Math.PI / 2, radius = .029 + active * .019;
        m.makeRotationY(-a).multiply(this.tilt);
        m.setPosition(p.x + Math.cos(a)*radius, roof + .047, p.z + Math.sin(a)*radius);
        this.channels.setMatrixAt(4*i+j, m);
        this.channels.setColorAt(4*i+j, this.tint);
      }
    });
    this.channels.instanceColor.needsUpdate = true;
    for (const mesh of [this.vesicles, this.pores, this.molecules, this.channels]) mesh.instanceMatrix.needsUpdate = true;
  }
}
