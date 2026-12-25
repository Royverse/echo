// The plan, drawn on the pitch before and while ECHO does it: a line of soft dots along the way he
// will go, a ring where each part of it ends, and the arc and reticle of the shot that finishes it.
// The leg under way is bright; the ones after it are fainter, so the hand-over from one step to the
// next is something you can see coming. It is handed the forecast; it works nothing out itself.
import * as THREE from 'three';

const DOTS = 220;
const RINGS = 6;
const GAP = 0.62; // metres between dots on the ground
const AMBER = 0xffd54a;

export class PlanOverlay {
  constructor(scene) {
    this.alpha = 0;
    this.want = 0;
    this.count = 0;
    this.pos = new Float32Array(DOTS * 3);
    this.tone = new Float32Array(DOTS);   // brightness
    this.run = new Float32Array(DOTS);    // distance along the plan, for the travelling pulse
    this.size = new Float32Array(DOTS);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('tone', new THREE.BufferAttribute(this.tone, 1));
    geo.setAttribute('run', new THREE.BufferAttribute(this.run, 1));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(AMBER) }, uScale: { value: 1 } },
      vertexShader: `
        attribute float tone; attribute float run; attribute float size;
        uniform float uTime; uniform float uScale; varying float vTone;
        void main(){
          float pulse = pow(0.5 + 0.5 * sin(run * 0.9 - uTime * 4.2), 6.0);
          vTone = tone * (0.72 + 0.5 * pulse);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * uScale * (1.0 + 0.35 * pulse) / -mv.z, 2.0, 26.0 * uScale);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vTone; uniform float uAlpha; uniform vec3 uColor;
        void main(){
          float a = smoothstep(0.5, 0.28, length(gl_PointCoord - 0.5));
          gl_FragColor = vec4(uColor, a * uAlpha * vTone);
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);

    this.rings = Array.from({ length: RINGS }, () => {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 48), new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.03;
      m.userData.want = 0;
      scene.add(m);
      return m;
    });

    this.reticle = new THREE.Group();
    this.reticleMat = new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.reticle.add(new THREE.Mesh(new THREE.RingGeometry(0.3, 0.36, 48), this.reticleMat));
    this.reticle.add(new THREE.Mesh(new THREE.CircleGeometry(0.07, 20), this.reticleMat));
    this.reticle.renderOrder = 5;
    this.aimed = 0;
    scene.add(this.reticle);
  }

  /**
   * @param legs    from forecast(): { step, kind, points }
   * @param shot    { path: [x,y,z, …], to, atGoal } or null
   * @param active  which step of the legs is under way
   */
  draw(legs, shot, active) {
    this.count = 0;
    let along = 0;
    let ring = 0;
    for (const leg of legs) {
      if (leg.kind === 'shot') continue;
      const now = leg.step === active;
      const tone = now ? 0.95 : Math.max(0.22, 0.6 - 0.12 * (leg.step - Math.max(0, active)));
      along = leg.kind === 'pass' ? this._line(leg.points, along, tone * 0.7, 46, 0.36)
        : leg.kind === 'jump' ? this._hop(leg.points, along, tone) : this._line(leg.points, along, tone, 64, 0.14);
      if (leg.kind !== 'pass' && ring < RINGS) this._ring(ring++, leg.points.at(-1), now);
    }
    for (; ring < RINGS; ring++) this.rings[ring].userData.want = 0;

    if (shot) {
      const n = shot.path.length / 3;
      const flightTone = legs.some((l) => l.kind === 'shot' && l.step === active) ? 1 : 0.62;
      const dots = Math.min(34, DOTS - this.count);
      for (let i = 0; i < dots; i++) {
        const k = Math.round((i / (dots - 1)) * (n - 1)) * 3;
        this._dot(shot.path[k], shot.path[k + 1], shot.path[k + 2], along + i * 0.4, flightTone * (0.45 + 0.55 * (i / dots)), 78);
      }
      this.reticle.position.set(shot.to.x, shot.to.y, shot.to.z - (shot.atGoal ? 0.1 : 0.4));
      this.reticle.visible = true;
    }
    this.aimed = shot ? 1 : 0;
    for (const name of ['position', 'tone', 'run', 'size']) this.points.geometry.attributes[name].needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.count);
    this.want = 1;
  }

  /** The shot is in the air: leave its arc and mark up, and drop the rest. */
  keepShot() { for (const r of this.rings) r.userData.want = 0; }
  clear() { this.want = 0; this.aimed = 0; for (const r of this.rings) r.userData.want = 0; }

  _dot(x, y, z, run, tone, size) {
    if (this.count >= DOTS) return;
    const i = this.count++;
    this.pos.set([x, y, z], i * 3);
    this.run[i] = run;
    this.tone[i] = tone;
    this.size[i] = size;
  }

  _line(points, along, tone, size, y) {
    let carry = GAP * 0.5;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      for (; carry < d - 0.25; carry += GAP) {
        const k = carry / d;
        this._dot(a.x + (b.x - a.x) * k, y, a.z + (b.z - a.z) * k, along + carry, tone, size);
      }
      carry = Math.max(0, carry - d);
      along += d;
    }
    return along;
  }

  _hop(points, along, tone) {
    const [a, b] = points;
    for (let i = 0; i < 14; i++) {
      const k = i / 13;
      this._dot(a.x + (b.x - a.x) * k, 0.05 + Math.sin(Math.min(1, Math.max(0, (k - 0.35) / 0.65)) * Math.PI) * 1.35, a.z + (b.z - a.z) * k, along + i * 0.4, tone, 70);
    }
    return along + 5;
  }

  _ring(i, p, now) {
    const r = this.rings[i];
    r.userData.want = now ? 0.9 : 0.35;
    r.userData.now = now;
    r.position.x = p.x;
    r.position.z = p.z;
  }

  update(dt, t, pixelRatio = 1) {
    const k = 1 - Math.exp(-(this.want ? 9 : 5) * dt);
    this.alpha += (this.want - this.alpha) * k;
    this.mat.uniforms.uAlpha.value = this.alpha;
    this.mat.uniforms.uTime.value = t;
    this.mat.uniforms.uScale.value = pixelRatio;
    this.points.visible = this.alpha > 0.01;
    for (const r of this.rings) {
      const m = r.material;
      m.opacity += (r.userData.want * this.want - m.opacity) * k;
      r.visible = m.opacity > 0.01;
      r.scale.setScalar(r.userData.now ? 1 + Math.sin(t * 5) * 0.05 : 0.8);
    }
    const o = this.reticleMat;
    o.opacity += (this.aimed * this.want - o.opacity) * k;
    this.reticle.visible = o.opacity > 0.01;
    this.reticle.scale.setScalar(1 + (1 - o.opacity) * 0.7 + Math.sin(t * 5) * 0.03);
  }
}
