// Shows, in the world, what ECHO understood before it acts: the arc a queued shot will take and the
// spot in the goal it is aiming for. The engine hands it the planned kick each frame; the arc is
// simulated with the same gravity, drag and Magnus curl the ball uses, so the real shot follows it.
import * as THREE from 'three';
import { Config } from '../core/Config.js';

const P = Config.PHYSICS;
const DOTS = 44;

export class PlanOverlay {
  constructor(scene) {
    this.alpha = 0;
    this.want = 0;

    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(DOTS * 3);
    this.fades = new Float32Array(DOTS);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('fade', new THREE.BufferAttribute(this.fades, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(0xffd54a) } },
      vertexShader: `
        attribute float fade; varying float vFade; uniform float uTime;
        void main(){
          vFade = fade;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float pulse = 0.75 + 0.25 * sin(uTime * 9.0 - fade * 18.0);
          gl_PointSize = (70.0 / -mv.z) * pulse;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vFade; uniform float uAlpha; uniform vec3 uColor;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.15, d) * uAlpha * (0.35 + 0.65 * vFade);
          gl_FragColor = vec4(uColor, a);
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);

    // Reticle in the goal mouth
    this.reticle = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd54a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.42, 40), ringMat);
    this.reticle.add(this.ring);
    const tickGeo = new THREE.PlaneGeometry(0.05, 0.22);
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(tickGeo, ringMat);
      const a = (i / 4) * Math.PI * 2;
      t.position.set(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0);
      t.rotation.z = a + Math.PI / 2;
      this.reticle.add(t);
    }
    this.reticle.renderOrder = 5;
    scene.add(this.reticle);

    this._v = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._m = new THREE.Vector3();
  }

  /** Plan a shot from `from` with launch velocity `impulse`, lateral spin `spin`, landing at `target`. */
  show(from, impulse, spin, target, goalZ) {
    const p = this._p.copy(from);
    const v = this._v.copy(impulse);
    const s = this._s.set(0, spin, 0);
    const dt = 1 / 60;
    let n = 0;
    // Simulate until the ball crosses the goal line, then spread the dots along what we kept.
    const path = [];
    for (let i = 0; i < 240 && p.z < goalZ + 0.2; i++) {
      path.push(p.x, p.y, p.z);
      const hs = Math.hypot(v.x, v.z);
      if (s.lengthSq() > 1e-4 && hs > 0.2) {
        this._m.crossVectors(s, v).multiplyScalar(P.BALL_MAGNUS);
        v.x += this._m.x * dt; v.z += this._m.z * dt;
        s.multiplyScalar(Math.exp(-P.BALL_SPIN_DECAY * dt));
      }
      v.y -= P.GRAVITY * dt;
      const drag = Math.exp(-P.BALL_AIR_DRAG * dt);
      v.x *= drag; v.z *= drag;
      p.addScaledVector(v, dt);
      if (p.y < P.BALL_RADIUS) { p.y = P.BALL_RADIUS; v.y = Math.abs(v.y) * P.BALL_RESTITUTION; }
    }
    const count = path.length / 3;
    for (let i = 0; i < DOTS; i++) {
      const k = Math.min(count - 1, Math.round((i / (DOTS - 1)) * (count - 1)));
      this.positions[i * 3] = path[k * 3];
      this.positions[i * 3 + 1] = path[k * 3 + 1];
      this.positions[i * 3 + 2] = path[k * 3 + 2];
      this.fades[i] = i / (DOTS - 1);
      n++;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.fade.needsUpdate = true;
    this.points.geometry.setDrawRange(0, n);
    this.reticle.position.set(target.x, target.y, goalZ - 0.1);
    this.want = 1;
  }

  hide() { this.want = 0; }

  update(dt, t) {
    this.alpha += (this.want - this.alpha) * (1 - Math.exp(-(this.want ? 10 : 3.5) * dt));
    this.mat.uniforms.uAlpha.value = this.alpha;
    this.mat.uniforms.uTime.value = t;
    this.ring.material.opacity = this.alpha * 0.95;
    const s = 1 + (1 - this.alpha) * 0.8 + Math.sin(t * 6) * 0.04;
    this.reticle.scale.setScalar(s);
    this.reticle.rotation.z = t * 0.8;
    this.points.visible = this.reticle.visible = this.alpha > 0.01;
  }
}
