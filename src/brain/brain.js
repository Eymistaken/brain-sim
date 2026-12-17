import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { buildGeometry } from './loader.js';
import { createTissueMaterial, shared } from './tissueMaterial.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const TEX_W = 512;

// Explode directions (mm) for every movable part.
const EXPLODE = {
  'hemi.L': new THREE.Vector3(48, 14, 0),
  'hemi.R': new THREE.Vector3(-48, 14, 0),
  cerebellum: new THREE.Vector3(0, -26, -46),
  brainstem: new THREE.Vector3(0, -40, 6),
  core: new THREE.Vector3(0, 6, 4),
};

export class Brain {
  constructor(manifest) {
    this.manifest = manifest;
    this.root = new THREE.Group();
    this.root.name = 'brain';
    this.parts = new Map();
    this.meshes = new Map();
    this.regions = manifest.regions; // index = position + 1
    this.regionById = new Map(this.regions.map((r) => [r.id, r]));
    this.colorData = new Uint8Array(TEX_W * 4);
    this.stateData = new Uint8Array(TEX_W * 4);
    for (let i = 0; i < TEX_W; i++) this.stateData[i * 4 + 3] = 255;
    this.colorTex = new THREE.DataTexture(this.colorData, TEX_W, 1, THREE.RGBAFormat);
    this.stateTex = new THREE.DataTexture(this.stateData, TEX_W, 1, THREE.RGBAFormat);
    this.colorTex.needsUpdate = this.stateTex.needsUpdate = true;
    shared.uRegionColor.value = this.colorTex;
    shared.uRegionState.value = this.stateTex;
    this.lod = null;
    for (const m of manifest.meshes) {
      if (!this.parts.has(m.part)) {
        const g = new THREE.Group();
        g.name = m.part;
        const part = { id: m.part, group: g, meshes: [], explode: EXPLODE[m.part]?.clone() ?? new THREE.Vector3(), offset: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Quaternion(), swing: new THREE.Quaternion(), center: new THREE.Vector3(), grab: null, deform: { offset: new THREE.Vector3(), vel: new THREE.Vector3(), point: new THREE.Vector3(), radius: 20 } };
        this.parts.set(m.part, part);
        this.root.add(g);
      }
    }
    this.exploded = 0;
    this.explodeTarget = 0;
  }

  setLod(lod, data) {
    for (const m of this.manifest.meshes) {
      const d = data[m.id];
      const geo = buildGeometry(d);
      geo.computeBoundsTree({ maxLeafSize: 12 });
      let entry = this.meshes.get(m.id);
      if (!entry) {
        const mat = createTissueMaterial(m.kind);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = m.id;
        mesh.userData.meshId = m.id;
        mesh.userData.kind = m.kind;
        mesh.renderOrder = m.kind === 'ventricle' ? 2 : 0;
        const part = this.parts.get(m.part);
        part.group.add(mesh);
        part.meshes.push(m.id);
        entry = { id: m.id, kind: m.kind, part: m.part, mesh, material: mat, data: {}, info: m };
        this.meshes.set(m.id, entry);
      } else {
        entry.mesh.geometry.disposeBoundsTree?.();
        entry.mesh.geometry.dispose();
        entry.mesh.geometry = geo;
        if (entry.context) entry.context.geometry = geo;
      }
      entry.data[lod] = d;
      entry.current = d;
      if (d.white) this.setWhiteSurface(entry, d);
    }
    this.lod = lod;
    for (const part of this.parts.values()) {
      const box = new THREE.Box3();
      for (const id of part.meshes) box.expandByObject(this.meshes.get(id).mesh);
      box.getCenter(part.center);
    }
  }

  // Gray/white boundary of the cortex (FreeSurfer white surface): the floor seen through the
  // translucent gray matter during cellular zoom, and the exposed white matter when the cortex is peeled.
  setWhiteSurface(entry, d) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.white, 3));
    g.setAttribute('aRegion', new THREE.BufferAttribute(d.region, 1));
    g.setAttribute('aAux', new THREE.BufferAttribute(d.aux, 4, true));
    g.setIndex(new THREE.BufferAttribute(d.index.slice(), 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    if (!entry.white) {
      const mat = createTissueMaterial('whitematter');
      mat.uniforms.uLensEnabled.value = 0;
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = entry.id.replace('cortex', 'white');
      mesh.userData.noPick = true;
      mesh.visible = false;
      this.parts.get(entry.part).group.add(mesh);
      entry.white = mesh;
    } else {
      entry.white.geometry.dispose();
      entry.white.geometry = g;
    }
  }

  setVessels(meshes) {
    if (this.vessels) for (const m of Object.values(this.vessels)) { m.parent?.remove(m); m.geometry.dispose(); }
    this.vessels = meshes;
    for (const [h, m] of Object.entries(meshes)) this.parts.get(`hemi.${h}`).group.add(m);
  }

  setPalette(colorFor) {
    for (let i = 0; i < this.regions.length; i++) {
      const r = this.regions[i];
      const c = colorFor(r) || [0.6, 0.6, 0.6];
      const o = (i + 1) * 4;
      this.colorData[o] = Math.round(Math.pow(c[0], 2.2) * 255);
      this.colorData[o + 1] = Math.round(Math.pow(c[1], 2.2) * 255);
      this.colorData[o + 2] = Math.round(Math.pow(c[2], 2.2) * 255);
      this.colorData[o + 3] = 255;
    }
    this.colorTex.needsUpdate = true;
  }

  // state: arrays indexed by region index (1-based); values 0..1
  writeState(sel, related, activity, visibility) {
    const s = this.stateData;
    for (let i = 1; i <= this.regions.length; i++) {
      const o = i * 4;
      s[o] = (sel[i] || 0) * 255;
      s[o + 1] = (related[i] || 0) * 255;
      s[o + 2] = Math.min(1, activity[i] || 0) * 255;
      s[o + 3] = Math.min(1, visibility[i] ?? 1) * 255;
    }
    this.stateTex.needsUpdate = true;
  }

  // Some atlases store many regions in one mesh. Draw the selected tissue
  // with depth writes first, then reuse the same geometry for the glass.
  splitContext(entry, enabled, opacity) {
    if (enabled && !entry.context) {
      const mat = createTissueMaterial(entry.kind, { transparent: true, depthWrite: false });
      mat.uniforms = { ...entry.material.uniforms, uGhost: { value: 1 }, uSelectionPass: { value: -1 } };
      entry.context = new THREE.Mesh(entry.mesh.geometry, mat);
      entry.context.renderOrder = 5;
      entry.mesh.parent.add(entry.context);
    }
    entry.material.uniforms.uSelectionPass.value = enabled ? 1 : 0;
    if (entry.context) {
      entry.context.visible = enabled && entry.mesh.visible;
      entry.context.material.uniforms.uGhost.value = opacity;
    }
  }

  raycast(raycaster, { includeGhost = false } = {}) {
    const list = [];
    raycaster.firstHitOnly = true;
    for (const e of this.meshes.values()) {
      if (!e.mesh.visible || (!includeGhost && e.material.uniforms.uGhost.value >= 0.5)) continue;
      // A nearer face in a shared mesh may be hidden or transparent.
      if (e.context?.visible || this.filtered) raycaster.firstHitOnly = false;
      list.push(e.mesh);
    }
    const hits = raycaster.intersectObjects(list, false);
    for (const h of hits) {
      const e = this.meshes.get(h.object.userData.meshId);
      const reg = e.current.region[h.face.a];
      if (this.stateData[reg * 4 + 3] < 5) continue;
      if (!includeGhost && e.context?.visible && !this.stateData[reg * 4]) continue;
      const normal = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      return { ...h, meshId: e.id, kind: e.kind, part: e.part, region: reg, normal };
    }
    return null;
  }

  updateParts(dt) {
    // explode animation (critically damped spring on a 0..1 parameter)
    const k = 1 - Math.exp(-dt * 5.5);
    this.exploded += (this.explodeTarget - this.exploded) * k;
    for (const part of this.parts.values()) {
      const g = part.group;
      // rigid offset spring (drag + explode)
      const home = part.explode.clone().multiplyScalar(this.exploded);
      const want = home.add(part.offset);
      if (!part.grab) {
        const stiff = 60, damp = 11;
        const acc = want.clone().sub(g.position).multiplyScalar(stiff).addScaledVector(part.vel, -damp);
        part.vel.addScaledVector(acc, dt);
        g.position.addScaledVector(part.vel, dt);
      }
      const q = part.rot.clone().multiply(part.swing);
      g.quaternion.slerp(q, 1 - Math.exp(-dt * 8));
      // soft-tissue wobble: damped spring on the local grab offset
      const d = part.deform;
      if (!part.grab) {
        const acc = d.offset.clone().multiplyScalar(-90).addScaledVector(d.vel, -7.5);
        d.vel.addScaledVector(acc, dt);
        d.offset.addScaledVector(d.vel, dt);
      }
      const mats = part.meshes.map((id) => this.meshes.get(id).material);
      for (const id of part.meshes) { const w = this.meshes.get(id).white; if (w) mats.push(w.material); }
      if (this.vessels && part.id.startsWith('hemi.')) mats.push(this.vessels[part.id.slice(5)].material);
      for (const mat of mats) {
        const u = mat.uniforms;
        u.uGrabPoint.value.copy(d.point);
        u.uGrabOffset.value.copy(d.offset);
        u.uGrabRadius.value = d.radius;
      }
    }
  }

  isDisplaced() {
    if (this.explodeTarget > 0) return true;
    for (const p of this.parts.values()) if (p.offset.lengthSq() > 0.01 || p.rot.angleTo(new THREE.Quaternion()) > 0.01) return true;
    return false;
  }

  reassemble() {
    this.explodeTarget = 0;
    for (const p of this.parts.values()) { p.offset.set(0, 0, 0); p.rot.identity(); p.swing.identity(); }
  }
}
