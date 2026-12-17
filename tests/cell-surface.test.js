import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CellView, terminalPath } from '../src/app/cell.js';
import { buildNeuronGeometry, PROTOTYPES, PART } from '../src/neurons/morphology.js';

test('all inspected cell types have stable surface coordinates and a cheaper distant mesh', () => {
  for (const proto of PROTOTYPES) {
    const builder = proto.make(proto.seed);
    const options = { terminalBranch: terminalPath(builder).at(-1), nucleus: true, radiusScale: 1.7 };
    const near = buildNeuronGeometry(builder, { ...options, radial: 18 });
    const far = buildNeuronGeometry(builder, { ...options, distant: true });
    assert.ok(far.index.count < near.index.count * .5, proto.name);
    for (const geo of [near, far]) {
      const { position, aSurface, aPart, aTerminalBranch } = geo.attributes;
      assert.equal(aSurface.count, position.count);
      for (const a of Object.values(geo.attributes)) assert.ok(a.array.every(Number.isFinite));
      assert.ok(geo.index.array.every(i => i < position.count));
      assert.ok(aSurface.array.every((v,i) => i%4 !== 3 || v > 0));
      assert.ok(aTerminalBranch.array.some(Boolean));
      const [inside, back, front] = geo.groups;
      assert.equal(inside.count + back.count,geo.index.count);
      assert.equal(front.count, back.count);
      assert.ok(geo.index.array.subarray(0, front.count).every(i => aPart.getX(i) === PART.soma));
      assert.ok(geo.index.array.subarray(inside.start).every(i => aPart.getX(i) !== PART.soma));
    }
  }
});

test('zoom keeps one mesh active, with hysteresis and no distant spines', () => {
  const cell = Object.create(CellView.prototype);
  const camera = new THREE.PerspectiveCamera();
  cell.app = { engine: { camera } };
  cell.bounds = new THREE.Sphere();
  cell.uniforms = { uPixel: { value: 1000 } };
  const body = new THREE.Mesh(new THREE.SphereGeometry(1));
  body.geometry.computeBoundingSphere();
  cell.active = {
    builder: { soma: { radius: .012 } }, scale: new THREE.Vector3(1,1,1),
    holder: new THREE.Group(), spines: {}, distant: {}, body,
  };
  const check = (depth, close) => {
    camera.position.z = depth;
    cell.updateDetail();
    assert.equal(body.visible,close);
    assert.equal(cell.active.distant.visible,!close);
  };
  check(6,false);
  assert.equal(cell.active.spines.visible,false);
  check(2.7,false);
  check(2,true);
  assert.equal(cell.active.spines.visible,true);
  check(2.7,true);
  check(4,false);
  check(.1,true);
  cell.lesson = { stage: 4 };
  check(.1,true);
  assert.equal(cell.active.spines.visible,false);
});

test('the background population uses the original lightweight vertex layout', () => {
  const proto = PROTOTYPES[0];
  const geo = buildNeuronGeometry(proto.make(proto.seed));
  assert.deepEqual(Object.keys(geo.attributes), ['position','normal','aDist','aPart']);
  assert.equal(geo.groups.length,0);
});
