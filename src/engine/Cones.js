// Three training cones: red, yellow and blue, standing in a row off to the left. They are there to be
// walked to, gone round, jumped over and knocked down, and they get up again at the next kick-off.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { events } from '../core/EventBus.js';

export const SPOTS = { 'red-cone': [5.2, 3.5, 0xff5a4d], 'yellow-cone': [6.2, 7.5, 0xffc53d], 'blue-cone': [7.2, 11.5, 0x4d8dff] };
const HEIGHT = 0.95;

export class Cones {
  constructor(scene) {
    this.all = Object.entries(SPOTS).map(([id, [x, z, color]]) => {
      const mesh = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, emissive: color, emissiveIntensity: 0.16 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.3, HEIGHT - 0.06, 28), mat);
      body.position.y = HEIGHT / 2;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.19, 0.2, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0xf4f7ff, roughness: 0.4 }));
      band.position.y = HEIGHT * 0.56;
      const base = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.07, 0.72, 2, 0.03), mat);
      base.position.y = 0.035;
      for (const m of [body, band, base]) { m.castShadow = true; mesh.add(m); }
      scene.add(mesh);
      return { id, mesh, home: { x, z }, x, z, vx: 0, vz: 0, tip: 0, tipV: 0, dir: 0, down: false };
    });
    this.reset();
  }

  /** Where each one is, for the planner. */
  get places() { return Object.fromEntries(this.all.map((c) => [c.id, { x: c.x, z: c.z }])); }
  get(id) { return this.all.find((c) => c.id === id); }

  reset() {
    for (const c of this.all) {
      Object.assign(c, { x: c.home.x, z: c.home.z, vx: 0, vz: 0, tip: 0, tipV: 0, down: false });
      this._place(c);
    }
  }

  /** Send a cone tumbling away from a push. */
  knock(c, dx, dz, force) {
    const d = Math.max(0.01, Math.hypot(dx, dz));
    c.dir = Math.atan2(dx, dz);
    c.vx = (dx / d) * force; c.vz = (dz / d) * force;
    c.tipV = 3 + force * 0.9;
    if (!c.down) { c.down = true; events.emit('cone_down', { id: c.id, x: c.x, z: c.z, force }); }
  }

  /** @param {boolean} rolling  the ball is loose or struck, not at somebody's feet */
  update(dt, ball, robot, rolling) {
    for (const c of this.all) {
      // The ball: a proper hit knocks it down, a gentle one leans on it and rolls off
      const b = ball.position;
      const near = Math.hypot(b.x - c.x, b.z - c.z);
      if (rolling && !c.down && b.y < HEIGHT && near < 0.62) {
        const speed = ball.horizontalSpeed;
        if (speed > 3.5) {
          this.knock(c, ball.vel.x, ball.vel.z, Math.min(6, speed * 0.32));
          ball.vel.x *= 0.45; ball.vel.z *= 0.45; ball.vel.y = Math.max(ball.vel.y, 1.6); ball.grounded = false;
          events.emit('cone_hit', { id: c.id });
        }
      }
      // ECHO brushing past makes it wobble; running straight into it takes it with him
      const p = robot.mesh.position;
      const gap = Math.hypot(p.x - c.x, p.z - c.z);
      if (!c.down && gap < 0.5 && p.y < 1.25) this.knock(c, c.x - p.x, c.z - p.z, 2.4);

      if (c.down) {
        c.tipV += (c.tip < Math.PI / 2 ? 9 : 0) * dt;
        c.tip += c.tipV * dt;
        if (c.tip >= Math.PI / 2 - 0.16) { c.tip = Math.PI / 2 - 0.16; c.tipV *= -0.32; }
        c.x += c.vx * dt; c.z += c.vz * dt;
        const f = Math.exp(-2.6 * dt);
        c.vx *= f; c.vz *= f;
      }
      this._place(c);
    }
  }

  _place(c) {
    c.mesh.position.set(c.x, c.tip * 0.17, c.z);
    c.mesh.rotation.set(0, c.dir, 0);
    c.mesh.rotateX(c.tip);
  }
}
