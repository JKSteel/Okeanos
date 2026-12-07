// ═══════════════════════════════════════════════════════════════════
//  CAMERA  —  chase cam with drag-to-orbit and scroll zoom
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { renderer, camera } from './core.js';
import { oceanHeightAt } from './waves.js';
import { B } from './boat/physics.js';
import { pointBlocked } from './collision.js';

export const cam = {
  yaw: 0,            // offset from dead astern
  pitch: 0.13,
  dist: 13.5,
  targetDist: 13.5,
  pos: new THREE.Vector3(0, 5, -14),
  look: new THREE.Vector3(),
  shake: 0,          // set by impacts, decays
};

let dragging = false, lastX = 0, lastY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  cam.yaw -= (e.clientX - lastX) * 0.005;
  cam.pitch = THREE.MathUtils.clamp(cam.pitch + (e.clientY - lastY) * 0.003, -0.12, 0.85);
  lastX = e.clientX; lastY = e.clientY;
});
addEventListener('pointerup', () => { dragging = false; });
renderer.domElement.addEventListener('wheel', (e) => {
  // proportional, so a notch feels the same close in and far out
  cam.targetDist = THREE.MathUtils.clamp(cam.targetDist * Math.exp(e.deltaY * 0.0011), 5.5, 132);
  e.preventDefault();
}, { passive: false });

const _camTarget = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
export function updateCamera(dt, t) {
  // travel from the boat-speed boost moves the camera rigidly, no lag
  cam.pos.x += B.carryX; cam.pos.z += B.carryZ;
  cam.look.x += B.carryX; cam.look.z += B.carryZ;
  B.carryX = B.carryZ = 0;

  cam.dist += (cam.targetDist - cam.dist) * Math.min(1, dt * 3.0);

  // pull back and drop a little as speed builds
  const spd = THREE.MathUtils.clamp(B.speed / 8, 0, 1);
  const d = cam.dist * (1 + spd * 0.16);
  const h = cam.dist * (0.30 + cam.pitch * 0.95) - spd * 0.5;

  const a = B.heading + cam.yaw;
  _camTarget.set(
    B.x - Math.sin(a) * d,
    B.y + h + 1.4,
    B.z - Math.cos(a) * d
  );

  // never let the camera dip under the sea
  const wl = oceanHeightAt(_camTarget.x, _camTarget.z, t).y;
  _camTarget.y = Math.max(_camTarget.y, wl + 1.1);

  // ...or into a wall: walk out from the boat and stop short of the first one
  {
    const bx = B.x, by = B.y + 2, bz = B.z;
    const N = 12;
    for (let i = 1; i <= N; i++) {
      const k = i / N;
      const px = bx + (_camTarget.x - bx) * k, py = by + (_camTarget.y - by) * k, pz = bz + (_camTarget.z - bz) * k;
      if (pointBlocked(px, py, pz, 2.0)) {
        // keep some distance from the boat; rise instead of collapsing onto it
        const kk = Math.max((i - 1) / N, 0.35);
        _camTarget.set(bx + (_camTarget.x - bx) * kk, by + (_camTarget.y - by) * kk + 4 * (1 - kk), bz + (_camTarget.z - bz) * kk);
        cam.pos.lerp(_camTarget, 0.5);     // don't drift through it while catching up
        break;
      }
    }
  }

  cam.pos.lerp(_camTarget, Math.min(1, dt * 2.6));
  camera.position.copy(cam.pos);
  if (cam.shake > 0.001) {
    const s = cam.shake * 0.35;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
    camera.position.z += (Math.random() - 0.5) * s;
    cam.shake *= Math.exp(-dt * 5);
  }

  _lookTarget.set(
    B.x + Math.sin(B.heading) * (2.0 + spd * 5.0),
    B.y + 2.1,
    B.z + Math.cos(B.heading) * (2.0 + spd * 5.0)
  );
  cam.look.lerp(_lookTarget, Math.min(1, dt * 3.4));
  camera.lookAt(cam.look);

  // subtle roll of the frame with the boat, so the horizon breathes
  camera.rotateZ((B.roll * 0.28 + B.heel * 0.16));
}
