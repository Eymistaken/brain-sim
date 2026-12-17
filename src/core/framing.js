import * as THREE from 'three';

// Shift the projection, keeping the orbit pivot and the cellular lens on the subject.
export function setFrame(camera, { w, h }, { left = 0, right = w, top = 0, bottom = h }) {
  const dx = (w - left - right) / 2, dy = (h - top - bottom) / 2;
  camera.setViewOffset(w, h, dx, dy, w, h);
  const pixels = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  const width = Math.max(1, right - left), height = Math.max(1, bottom - top);
  return { left, right, top, bottom, width, height, pixels, ndc: [-2 * dx / w, 2 * dy / h] };
}

// Fit the selected vertices at their actual depths. Each vertex constrains the
// camera center from both sides of the frustum. Intersect those constraints.
export function fitRegion(frame, meshes, regions, yaw, pitch, white = false) {
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, 'YXZ'));
  const view = new THREE.Matrix4().makeRotationFromQuaternion(rotation.clone().invert());
  const kx = 2 * frame.pixels / (frame.width * 0.81);
  const ky = 2 * frame.pixels / (frame.height * 0.81);
  let left = -Infinity, right = -Infinity, top = -Infinity, bottom = -Infinity, near = -Infinity, far = Infinity;
  const p = new THREE.Vector3();
  for (const { mesh, current } of meshes) {
    mesh.updateWorldMatrix(true, false);
    const matrix = new THREE.Matrix4().multiplyMatrices(view, mesh.matrixWorld);
    const positions = white && current.white ? current.white : current.position;
    for (let i = 0; i < current.region.length; i++) {
      if (!regions.has(current.region[i])) continue;
      p.fromArray(positions, 3 * i).applyMatrix4(matrix);
      left = Math.max(left, p.z - p.x * kx);
      right = Math.max(right, p.z + p.x * kx);
      top = Math.max(top, p.z + p.y * ky);
      bottom = Math.max(bottom, p.z - p.y * ky);
      near = Math.max(near, p.z);
      far = Math.min(far, p.z);
    }
  }
  if (!Number.isFinite(near)) return null;
  const z = Math.max((left + right) / 2, (top + bottom) / 2, near + 2);
  // Keep the pivot in the structure even for very small nuclei.
  const distance = Math.max(18, z - (near + far) / 2);
  const target = new THREE.Vector3((right - left) / (2 * kx), (top - bottom) / (2 * ky), (near + far) / 2);
  return { target: target.applyQuaternion(rotation), distance, yaw, pitch };
}
