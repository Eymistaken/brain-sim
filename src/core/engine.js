import * as THREE from 'three';
import { Pipeline } from '../gfx/pipeline.js';
import { Controls } from './controls.js';
import { shared } from '../brain/tissueMaterial.js';

export const QUALITY = {
  low: { msaa: 0, bloom: false, glow: true, glowScale: 0.5, maxPixelRatio: 1, detail: 0, lod: 'lite', neuronBudget: 0.35, vesselSegments: 5 },
  medium: { msaa: 4, bloom: true, glow: true, glowScale: 0.75, maxPixelRatio: 1.5, detail: 0.6, lod: 'full', neuronBudget: 0.7, vesselSegments: 7 },
  high: { msaa: 4, bloom: true, glow: true, glowScale: 1, maxPixelRatio: 2, detail: 1, lod: 'full', neuronBudget: 1, vesselSegments: 9 },
};

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene();
    // only the few standard materials (synapse close-up) use these; tissue shaders light themselves
    this.hemi = new THREE.HemisphereLight(0xfff1e6, 0x1a1016, 0.9);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.glowScene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
    this.pipeline = new Pipeline(this.renderer);
    this.controls = new Controls(this.camera, canvas);
    this.clock = new THREE.Clock();
    this.time = 0;
    this.listeners = [];
    this.qualityName = 'high';
    this.frameTimes = [];
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  setQuality(name) {
    const q = QUALITY[name];
    this.qualityName = name;
    this.quality = q;
    const pr = Math.min(window.devicePixelRatio || 1, q.maxPixelRatio);
    this.renderer.setPixelRatio(1);
    this.pipeline.setQuality({ msaa: q.msaa, bloom: q.bloom, glow: q.glow, glowScale: q.glowScale, pixelRatio: pr });
    shared.uDetail.value = q.detail;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.quality?.maxPixelRatio ?? 1.5);
    this.renderer.setSize(Math.round(w * pr), Math.round(h * pr), false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pipeline.setSize(w, h);
    this.viewport = { w, h };
  }

  updateLights() {
    // studio rig attached to the camera: key upper-left, cool fill right, rim from behind
    const m = this.camera.matrixWorld;
    const toWorld = (x, y, z) => new THREE.Vector3(x, y, z).normalize().transformDirection(m);
    shared.uKeyDir.value.copy(toWorld(-0.55, 0.75, 0.55));
    shared.uFillDir.value.copy(toWorld(0.85, -0.1, 0.4));
    shared.uRimDir.value.copy(toWorld(0.2, 0.55, -0.9));
    shared.uBoxDir.value.copy(toWorld(-0.25, 0.62, 0.75));
    this.sun.position.copy(this.camera.position).addScaledVector(shared.uKeyDir.value, 50);
    this.sun.target.position.copy(this.controls.target);
  }

  onFrame(fn) { this.listeners.push(fn); }

  start() {
    const loop = () => {
      const dt = Math.min(this.clock.getDelta(), 1 / 20);
      this.time += dt;
      shared.uTime.value = this.time;
      this.controls.update(dt);
      this.updateLights();
      for (const fn of this.listeners) fn(dt, this.time);
      this.pipeline.render(this.scene, this.camera, this.glowScene, this.time);
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 90) this.frameTimes.shift();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
