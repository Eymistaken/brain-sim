import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { Controls } from '../src/core/controls.js';
import { setFrame, fitRegion } from '../src/core/framing.js';
import { loadLod } from '../src/brain/loader.js';
import { CellView } from '../src/app/cell.js';
import { PROTOTYPES } from '../src/neurons/morphology.js';

const camera = () => new THREE.PerspectiveCamera(38, 1, 0.01, 3000);

for (const lod of ['lite', 'full']) {
  test(`${lod} atlas fits between tablet panels, beside one panel and above a sheet`, async t => {
    const manifest = JSON.parse(await readFile('public/data/brain.json', 'utf8'));
    t.mock.method(globalThis, 'fetch', async path => new Response(await readFile('public/' + path)));
    const data = await loadLod(manifest, lod);
    const cam = camera();
    const v = new THREE.Vector3();
    const layouts = [
      [1280, 754, { left: 448, right: 864, top: 95, bottom: 742 }],
      [1920, 1080, { left: 98, right: 1466, top: 95 }],
      [412, 880, { top: 84, bottom: 409 }],
    ];
    for (const [w, h, bounds] of layouts) {
      const frame = setFrame(cam, { w, h }, bounds);
      for (const current of Object.values(data)) {
        const mesh = new THREE.Object3D();
        mesh.position.set(46, 9, -14);
        mesh.rotation.y = 0.42;
        for (const region of new Set(current.region)) {
          const yaw = region * 0.17, pitch = Math.sin(region) * 1.3;
          const pose = fitRegion(frame, [{ mesh, current }], new Set([region]), yaw, pitch);
          cam.rotation.set(-pitch, yaw, 0, 'YXZ');
          cam.position.copy(pose.target);
          cam.translateZ(pose.distance);
          cam.updateMatrixWorld();
          for (let i = 0; i < current.region.length; i++) {
            if (current.region[i] !== region) continue;
            v.fromArray(current.position, i * 3).applyMatrix4(mesh.matrixWorld).project(cam);
            const x = (v.x + 1) * w / 2, y = (1 - v.y) * h / 2;
            assert.ok(v.z > -1 && v.z < 1 && x > frame.left && x < frame.right && y > frame.top && y < frame.bottom);
          }
        }
      }
    }
  });
}

test('zoom keeps the point under the mouse or pinch center at cell scale', () => {
  const cam = camera();
  const c = new Controls(cam, new EventTarget());
  setFrame(cam, { w: 1280, h: 800 }, { left: 94, right: 900, top: 65, bottom: 500 });
  c.distance = 0.12;
  c.apply();
  const point = c.anchorAt(-0.37, 0.3);
  c.applyZoom(0.24, point);
  c.apply();
  point.project(cam);
  assert.ok(Math.abs(point.x + 0.37) < 1e-6 && Math.abs(point.y - 0.3) < 1e-6);
});

test('opening any cell targets its soma without backing away', () => {
  const cam = camera();
  const controls = new Controls(cam, new EventTarget());
  const frame = setFrame(cam, { w: 1280, h: 800 }, { left: 94, right: 900, top: 65 });
  const cell = Object.create(CellView.prototype);
  cell.app = { engine: { controls, frame } };
  for (const proto of PROTOTYPES) {
    cell.active = {
      builder: proto.make(proto.seed), matrix: new THREE.Matrix4().makeTranslation(4, 7, 12),
      scale: new THREE.Vector3(1, 1, 1), part: { group: new THREE.Group() },
    };
    for (const d of [0.03, 0.5, 2.5]) {
      controls.distance = d;
      cell.frameSubject(false, true);
      assert.ok(controls.anim.to.distance <= d);
      assert.deepEqual(controls.anim.to.target.toArray(), [4, 7, 12]);
    }
  }
});

test('manual input cancels a pending lesson even when a different flight completes', () => {
  const c = new Controls(camera(), new EventTarget());
  let opened = false;
  c.flyTo({ distance: 1.6, onArrive: () => { opened = true; } });
  c.cancelMotion();
  c.flyTo({ distance: 330 });
  c.update(4);
  assert.equal(opened, false);
});

test('the motor cortex lesson prefers a pyramidal neuron over a nearer basket cell', () => {
  const cell = Object.create(CellView.prototype);
  const instance = x => ({
    visible: true, count: 1,
    getMatrixAt: (_, matrix) => matrix.makeTranslation(x, 0, 0),
  });
  const part = { part: { group: new THREE.Group() }, meshes: [instance(0.01), instance(0.5)] };
  cell.app = {
    engine: { controls: { target: new THREE.Vector3() } },
    neurons: { parts: new Map([['L', part]]), prototypes: [{ type: 2 }, { type: 0 }] },
  };
  cell.open = ({ pi }) => assert.equal(pi, 1);
  assert.ok(cell.openNearest());
});
