import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Orbit camera with very wide, log-scaled zoom (whole brain -> single synapse),
// zoom-to-cursor, inertia, interruptible fly-to and unified mouse / touch / pen input.
export class Controls extends EventTarget {
  constructor(camera, dom) {
    super();
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, 8, -12);
    this.yaw = 1.05;
    this.pitch = 0.18;
    this.roll = 0;
    this.distance = 330;
    this.minDistance = 0.0025;
    this.maxDistance = 2400;
    this.vel = { yaw: 0, pitch: 0, panX: 0, panY: 0, zoom: 0 };
    this.zoomAnchor = null; // world point kept under the cursor during wheel zoom
    this.anim = null;
    this.enabled = true;
    this.pointers = new Map();
    this.gesture = null;
    this.pick = null; // (ndcX, ndcY) => {point, normal, depthHint} | null
    this.interiorDepth = null; // (point) => depth below pia to aim into tissue
    this.lastTap = { t: 0, x: 0, y: 0 };
    this._v = new THREE.Vector3();
    // soft centering: the orbit point is pulled back toward the anchor (the brain, or what was last
    // framed on purpose) whenever it strays further than the current zoom allows
    this.anchor = this.target.clone();
    this.anchorDist = this.distance;
    this.home = this.target.clone(); // brain center, set by the app
    this._a = new THREE.Vector3();
    this.recenter = true;
    this.bind();
  }

  get direction() {
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  update(dt) {
    if (this.anim) {
      const a = this.anim;
      const rate = a.timeline ? (a.timeline.playing ? a.timeline.speed : 0) : 1;
      a.t = Math.min(1, a.t + dt * rate / a.duration);
      const k = ease(a.t);
      this.target.lerpVectors(a.from.target, a.to.target, k);
      // distance interpolated in log space for constant perceived speed across scales
      this.distance = Math.exp(Math.log(a.from.distance) + (Math.log(a.to.distance) - Math.log(a.from.distance)) * k);
      let dy = a.to.yaw - a.from.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw = a.from.yaw + dy * k;
      this.roll = THREE.MathUtils.lerp(a.from.roll, a.to.roll, k);
      this.pitch = a.from.pitch + (a.to.pitch - a.from.pitch) * k;
      if (a.t >= 1) {
        this.anim = null;
        if (a.onArrive) {
          this.apply();
          a.onArrive();
        }
        this.dispatchEvent(new Event('arrive'));
      }
    } else if (!this.gesture) {
      const damp = Math.exp(-dt * 6.5);
      this.yaw += this.vel.yaw * dt;
      this.pitch = clamp(this.pitch + this.vel.pitch * dt, -1.5605, 1.5605);
      if (Math.abs(this.vel.panX) + Math.abs(this.vel.panY) > 1e-6) this.panBy(this.vel.panX * dt, this.vel.panY * dt);
      this.vel.yaw *= damp; this.vel.pitch *= damp; this.vel.panX *= damp; this.vel.panY *= damp;
    }
    this.pullToAnchor(dt);
    if (Math.abs(this.vel.zoom) > 1e-5) {
      const step = this.vel.zoom * Math.min(dt * 11, 1);
      this.vel.zoom -= step;
      this.applyZoom(Math.exp(step), this.zoomAnchor);
    }
    this.apply();
  }

  // allowed distance of the orbit point from the anchor: none when the whole brain is in view,
  // free movement once zoomed in to gyri and tissue
  anchorRadius(d) {
    const t = clamp((Math.log(d) - Math.log(70)) / (Math.log(300) - Math.log(70)), 0, 1);
    return 4 + 116 * (1 - t * t * (3 - 2 * t));
  }

  pullToAnchor(dt) {
    if (!this.recenter || this.anim) return;
    const k = this.gesture?.kind;
    if (k === 'pan' || k === 'pinch' || k === 'external') return; // never fight the hand
    // a framing chosen up close (a gyrus, a neuron) gives way to the brain center as you back out
    const far = clamp((Math.log(this.distance) - Math.log(this.anchorDist * 1.4)) / Math.log(2), 0, 1);
    const a = this._a.copy(this.anchor).lerp(this.home, far * far * (3 - 2 * far));
    const d = this._v.subVectors(this.target, a);
    const len = d.length();
    const R = this.anchorRadius(this.distance);
    if (len <= R) return;
    const pull = (1 - R / len) * (1 - Math.exp(-dt * 2.6));
    this.target.addScaledVector(d, -pull);
    // pan momentum would keep pushing against the spring
    this.vel.panX *= 0.9; this.vel.panY *= 0.9;
  }

  apply() {
    const dir = this.direction;
    this.camera.position.copy(this.target).addScaledVector(dir, this.distance);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
    if (this.roll) this.camera.rotateZ(this.roll);
    const d = this.distance;
    this.camera.near = Math.max(d * 0.015, 0.00025);
    this.camera.far = Math.max(d * 40, 60) + 600;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ actions
  cancelMotion() {
    this.dispatchEvent(new Event('manual'));
    if (this.anim) { this.anim = null; this.dispatchEvent(new Event('interrupt')); }
    this.vel.yaw = this.vel.pitch = this.vel.panX = this.vel.panY = 0;
  }

  flyTo({ target, distance, yaw, pitch, roll = 0, duration, onArrive, timeline }) {
    if (target) { this.anchor.copy(target); this.anchorDist = clamp(distance ?? this.distance, this.minDistance, this.maxDistance); } // an explicit framing becomes the new resting point
    const from = { target: this.target.clone(), distance: this.distance, yaw: this.yaw, pitch: this.pitch, roll: this.roll };
    const to = {
      target: target ? target.clone() : this.target.clone(),
      distance: clamp(distance ?? this.distance, this.minDistance, this.maxDistance),
      yaw: yaw ?? this.yaw,
      roll,
      pitch: clamp(pitch ?? this.pitch, -1.5605, 1.5605),
    };
    const span = Math.abs(Math.log(to.distance / from.distance)) + from.target.distanceTo(to.target) / Math.max(Math.min(from.distance, to.distance), 1) * 0.3;
    this.vel.yaw = this.vel.pitch = this.vel.panX = this.vel.panY = this.vel.zoom = 0;
    this.anim = { from, to, onArrive, timeline, t: 0, duration: duration ?? clamp(0.9 + span * 0.18, 0.9, 2.6) };
  }

  rotateBy(dx, dy) {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch + dy, -1.5605, 1.5605);
  }

  panBy(dx, dy) {
    // dx, dy in "view widths"
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const h = 2 * Math.tan(fov / 2) * this.distance;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.target.addScaledVector(right, -dx * h).addScaledVector(up, dy * h);
  }

  // factor < 1 zooms in. anchor: world point to keep fixed on screen.
  applyZoom(factor, anchor) {
    const nd = clamp(this.distance * factor, this.minDistance, this.maxDistance);
    const f = nd / this.distance;
    if (anchor) {
      // move target toward anchor proportionally (zoom-to-cursor)
      this.target.sub(anchor).multiplyScalar(f).add(anchor);
    }
    this.distance = nd;
    this.dispatchEvent(new Event('zoom'));
  }

  zoomAt(ndcX, ndcY, amount) {
    this.cancelMotion();
    if (amount > 0) { this.zoomAnchor = null; this.vel.zoom += amount; return; }
    this.zoomAnchor = this.anchorAt(ndcX, ndcY);
    this.vel.zoom += amount;
  }

  anchorAt(ndcX, ndcY) {
    let anchor = null;
    const hit = this.pick ? this.pick(ndcX, ndcY) : null;
    if (hit) {
      anchor = hit.point.clone();
      if (this.interiorDepth) {
        // aim slightly beneath the pia so deep zoom ends inside gray matter
        const depth = this.interiorDepth(hit, this.distance);
        if (depth > 0 && hit.normal) anchor.addScaledVector(hit.normal, -depth);
      }
    } else {
      // plane through the current target, facing the camera
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.direction, this.target);
      const p = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, p)) anchor = p;
    }
    return anchor;
  }

  // ------------------------------------------------------------------ input
  bind() {
    const el = this.dom;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e, true));
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(t, (e) => e.preventDefault());
  }

  ndc(e) {
    const r = this.dom.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  }

  onDown(e) {
    if (!this.enabled) return;
    this.vel.zoom = 0;
    this.dom.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), button: e.button, type: e.pointerType });
    this.cancelMotion();
    if (this.pointers.size === 1) {
      const pan = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.metaKey;
      this.gesture = { kind: 'pending', pan, id: e.pointerId, moved: false, start: performance.now() };
      clearTimeout(this.longTimer);
      this.longTimer = setTimeout(() => {
        if (!pan && this.gesture && this.gesture.kind === 'pending' && !this.gesture.moved) {
          const ev = new CustomEvent('longpress', { cancelable: true, detail: { x: e.clientX, y: e.clientY, ndc: this.ndc(e), pointerId: e.pointerId } });
          this.dispatchEvent(ev);
          if (ev.defaultPrevented) this.gesture = { kind: 'external', id: e.pointerId };
        }
      }, 430);
      const ev = new CustomEvent('grabtest', { cancelable: true, detail: { x: e.clientX, y: e.clientY, ndc: this.ndc(e), pointerId: e.pointerId, pointerType: e.pointerType, button: e.button } });
      this.dispatchEvent(ev);
      if (ev.defaultPrevented) { this.gesture = { kind: 'external', id: e.pointerId }; clearTimeout(this.longTimer); }
    } else if (this.pointers.size === 2) {
      clearTimeout(this.longTimer);
      if (this.gesture?.kind === 'external') this.dispatchEvent(new CustomEvent('externalcancel'));
      this.gesture = { kind: 'pinch', ...this.pinchState() };
    }
  }

  pinchState() {
    const [a, b] = [...this.pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      this.dispatchEvent(new CustomEvent('hover', { detail: { ndc: this.ndc(e), x: e.clientX, y: e.clientY } }));
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    const g = this.gesture;
    if (!g) return;
    const h = this.dom.clientHeight || 1;
    if (g.kind === 'external') {
      this.dispatchEvent(new CustomEvent('externalmove', { detail: { x: e.clientX, y: e.clientY, ndc: this.ndc(e), dx, dy } }));
      return;
    }
    if (g.kind === 'pending') {
      const moved = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
      if (moved > (p.type === 'touch' ? 9 : 4)) { g.moved = true; g.kind = g.pan ? 'pan' : 'rotate'; clearTimeout(this.longTimer); }
      else return;
    }
    const now = performance.now();
    const dtm = Math.max(1, now - (g.lastT || now - 16)) / 1000;
    g.lastT = now;
    if (g.kind === 'rotate') {
      const s = 2.6 / h;
      this.rotateBy(dx * s * 1.25, dy * s);
      this.vel.yaw = -dx * s * 1.25 / dtm * 0.9;
      this.vel.pitch = dy * s / dtm * 0.9;
      this.dispatchEvent(new Event('change'));
    } else if (g.kind === 'pan') {
      this.panBy(dx / h, dy / h);
      this.vel.panX = (dx / h) / dtm * 0.8; this.vel.panY = (dy / h) / dtm * 0.8;
    } else if (g.kind === 'pinch' && this.pointers.size >= 2) {
      const s = this.pinchState();
      if (s.dist > 0 && g.dist > 0) {
        const r = this.dom.getBoundingClientRect();
        const ndc = [((s.cx - r.left) / r.width) * 2 - 1, -((s.cy - r.top) / r.height) * 2 + 1];
        const f = g.dist / s.dist;
        if (!g.anchor || g.anchorAge++ > 12) {
          g.anchor = this.anchorAt(...ndc);
          g.anchorAge = 0;
        }
        this.applyZoom(f, f > 1 ? null : g.anchor);
        this.panBy((s.cx - g.cx) / h, (s.cy - g.cy) / h);
      }
      Object.assign(g, s);
    }
  }

  onUp(e, cancelled) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    clearTimeout(this.longTimer);
    const g = this.gesture;
    if (!p) return;
    if (g?.kind === 'external' && g.id === e.pointerId) {
      this.dispatchEvent(new CustomEvent('externalend', { detail: { x: e.clientX, y: e.clientY } }));
      this.gesture = null;
      return;
    }
    if (this.pointers.size === 1) {
      // one finger left after pinch: continue as rotation without a jump
      const [id, q] = [...this.pointers.entries()][0];
      q.sx = q.x; q.sy = q.y;
      this.gesture = { kind: 'rotate', id, moved: true, lastT: performance.now() };
      this.vel.yaw = this.vel.pitch = 0;
      return;
    }
    if (this.pointers.size === 0) {
      if (!cancelled && g && g.kind === 'pending' && !g.moved) {
        const now = performance.now();
        const ndc = this.ndc(e);
        const dbl = now - this.lastTap.t < 330 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30;
        this.lastTap = { t: dbl ? 0 : now, x: e.clientX, y: e.clientY };
        this.dispatchEvent(new CustomEvent(dbl ? 'doubletap' : 'tap', { detail: { ndc, x: e.clientX, y: e.clientY, button: p.button, pointerType: p.type } }));
      }
      if (g && g.kind === 'pinch') this.vel.yaw = this.vel.pitch = this.vel.panX = this.vel.panY = 0;
      this.gesture = null;
    }
  }

  onWheel(e) {
    e.preventDefault();
    if (!this.enabled) return;
    const [x, y] = this.ndc(e);
    let d = e.deltaY;
    if (e.deltaMode === 1) d *= 33;
    if (e.deltaMode === 2) d *= 400;
    const amount = clamp(d * 0.0016, -0.6, 0.6);
    if (e.ctrlKey) this.zoomAt(x, y, amount * 2.2); // trackpad pinch
    else this.zoomAt(x, y, amount);
  }
}
