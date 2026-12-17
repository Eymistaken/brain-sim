import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CellView, terminalPath } from '../src/app/cell.js';
import { Synapse } from '../src/app/synapse.js';
import { Controls } from '../src/core/controls.js';
import { PROTOTYPES } from '../src/neurons/morphology.js';

test('the pulse follows connected branches to the same terminal as the camera', () => {
  for (const proto of PROTOTYPES) {
    const builder = proto.make(proto.seed);
    const cell = Object.create(CellView.prototype);
    cell.axon = terminalPath(builder);
    assert.equal(cell.axon[0].dist0, 0);
    for (let i = 1; i < cell.axon.length; i++) {
      const a = cell.axon[i - 1], b = cell.axon[i];
      assert.ok(a.pts.at(-1).equals(b.pts[0]));
      assert.equal(a.dist1, b.dist0);
    }
    const anchors = cell.computeAnchors(builder, proto);
    assert.ok(cell.axonPoint(cell.axon.at(-1).dist1).equals(anchors.terminal));
    if (builder.boutons.length) assert.ok(builder.boutons.some(b => b.p.equals(anchors.terminal)));
  }
});

test('the terminal stays attached and faces the camera through the stage boundary', () => {
  const controls = new Controls(new THREE.PerspectiveCamera(38, 1.6), new EventTarget());
  const cell = Object.create(CellView.prototype);
  const group = new THREE.Group();
  group.position.set(21, 47, -39);
  group.rotation.set(.1, .53, .6);
  group.updateMatrixWorld();
  const frame = { pixels: 1100, width: 790, height: 374 };
  cell.app = { engine: { controls, frame } };
  const proto = PROTOTYPES[1];
  const builder = proto.make(proto.seed);
  cell.axon = terminalPath(builder);
  cell.anchors = cell.computeAnchors(builder, proto);
  const scale = new THREE.Vector3(.8, 1.4, .8);
  const matrix = new THREE.Matrix4().makeRotationZ(1.7).scale(scale);
  cell.active = { part: { group }, matrix, scale, builder };
  cell.buildSynapse();
  cell.lesson = { stage: 3, t: 8, playing: true, speed: 1 };
  cell.frameSubject();
  controls.update(1);
  cell.trackAxon();
  const terminal = cell.synapse.group.getWorldPosition(new THREE.Vector3());
  assert.ok(controls.target.distanceTo(terminal) < 1e-9);
  const before = controls.camera.matrixWorld.clone();
  cell.lesson.stage = 4;
  cell.lesson.t = 0;
  cell.frameSubject();
  controls.update(0);
  assert.ok(controls.camera.matrixWorld.equals(before));
  controls.update(.35);
  cell.lesson.playing = false;
  const paused = controls.camera.matrixWorld.clone();
  controls.update(1);
  assert.ok(controls.camera.matrixWorld.equals(paused));
  cell.lesson.playing = true;
  controls.update(3);
  const cleft = cell.synapse.group.localToWorld(new THREE.Vector3(0, -1, 0));
  const end = terminal.project(controls.camera);
  const gap = cleft.project(controls.camera);
  assert.ok(Math.abs(end.x - gap.x) < 1e-6 && end.y > gap.y);
});

test('release continues into the receptor stage and replays deterministically', () => {
  const s = new Synapse(.004, .15);
  assert.equal(s.molecules.count, 0);
  s.update(4);
  assert.ok(s.molecules.count > 0);
  s.update(7);
  const snapshot = s.molecules.instanceMatrix.array.slice(0, 16 * s.molecules.count);
  assert.ok(snapshot.length > 0 && snapshot.every(Number.isFinite));
  s.update(9);
  assert.ok(s.molecules.count > 0 && s.activation.some(value => value > .8));
  s.update(14);
  assert.equal(s.molecules.count, 0);
  assert.ok(s.activation.every(value => value === 0));
  s.update(7);
  assert.deepEqual(s.molecules.instanceMatrix.array.slice(0, 16 * s.molecules.count), snapshot);
});
