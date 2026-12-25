// The place ECHO plays in: a small floodlit night pitch. A painted turf (canvas texture with mown
// stripes and white lines), a soft gradient sky, four floodlight masts with light cones, and a low
// wall around the arena. Pure scenery: no game logic, nothing here moves except the sky's slow drift.
import * as THREE from 'three';
import { Config } from '../core/Config.js';

const R = Config.ARENA.RADIUS;

function pitchTexture() {
  const size = 2048;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const world = (R + 8) * 2; // the floor circle's diameter in metres
  const px = size / world;
  const X = (x) => size / 2 + x * px;
  const Z = (z) => size / 2 - z * px; // +z (attacking goal) at the top of the texture

  // Turf: deep green-teal with mown stripes across the pitch
  g.fillStyle = '#0d2622';
  g.fillRect(0, 0, size, size);
  const stripe = 3.2 * px;
  for (let i = 0, y = 0; y < size; i++, y += stripe) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.05)';
    g.fillRect(0, y, size, stripe);
  }
  // Fine grain so the turf isn't flat at close range
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);

  // Lines
  g.strokeStyle = 'rgba(236,244,240,0.78)';
  g.lineWidth = 0.12 * px;
  const halfW = 16;
  const goalZ = Config.GOAL.Z;
  g.strokeRect(X(-halfW), Z(goalZ), halfW * 2 * px, goalZ * 2 * px); // touchlines + goal lines
  g.beginPath(); g.moveTo(X(-halfW), Z(0)); g.lineTo(X(halfW), Z(0)); g.stroke(); // halfway
  g.beginPath(); g.arc(X(0), Z(0), 5 * px, 0, Math.PI * 2); g.stroke(); // centre circle
  g.fillStyle = 'rgba(236,244,240,0.85)';
  g.beginPath(); g.arc(X(0), Z(0), 0.22 * px, 0, Math.PI * 2); g.fill();
  for (const s of [1, -1]) {
    const gz = goalZ * s;
    g.strokeRect(X(-9), s > 0 ? Z(gz) : Z(gz + 7 * s), 18 * px, 7 * px);   // box
    g.strokeRect(X(-4.5), s > 0 ? Z(gz) : Z(gz + 2.6 * s), 9 * px, 2.6 * px); // six-yard
    g.beginPath(); g.arc(X(0), Z(gz - 5 * s), 0.2 * px, 0, Math.PI * 2); g.fill(); // spot
    g.beginPath(); // the D
    g.arc(X(0), Z(gz - 5 * s), 4 * px, s > 0 ? 0.25 * Math.PI : 1.25 * Math.PI, s > 0 ? 0.75 * Math.PI : 1.75 * Math.PI);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function sky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vDir; uniform float uTime;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      void main(){
        float h = clamp(vDir.y, -1.0, 1.0);
        vec3 top = vec3(0.012, 0.018, 0.045);
        vec3 mid = vec3(0.04, 0.055, 0.11);
        vec3 glow = vec3(0.3, 0.16, 0.12);   // a last bit of warm dusk on the horizon
        vec3 col = mix(mid, top, smoothstep(0.05, 0.6, h));
        float band = exp(-pow((h - 0.02) * 9.0, 2.0));
        float side = 0.55 + 0.45 * sin(atan(vDir.z, vDir.x) + 0.6);
        col += glow * band * side * 0.45;
        // a few stars high up
        vec2 cell = floor(vec2(atan(vDir.z, vDir.x) * 160.0, h * 160.0));
        float star = step(0.9975, hash(cell)) * smoothstep(0.2, 0.6, h);
        col += star * (0.5 + 0.5 * sin(uTime * 1.3 + hash(cell + 3.0) * 30.0)) * 0.6;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), mat);
}

function floodlight(x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.updateMatrixWorld(true);
  const H = 15;
  const steel = new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.5, metalness: 0.7 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.3, H, 10), steel);
  mast.position.y = H / 2;
  mast.castShadow = true;
  group.add(mast);

  const head = new THREE.Group();
  head.position.y = H;
  group.add(head);
  head.updateMatrixWorld(true);
  head.lookAt(new THREE.Vector3(x * 0.15, 0, z * 0.15)); // +z of the head points at the pitch
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, 0.25), steel);
  head.add(frame);
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff4dc).multiplyScalar(4) });
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.48), lampMat);
      lamp.position.set(-0.8 + i * 0.8, -0.33 + j * 0.66, 0.14);
      head.add(lamp);
    }
  }

  // A faint light cone so the beams read in the night air
  const coneLen = 30;
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(7, coneLen, 32, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vY = uv.y; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float rim = pow(abs(dot(vN, vV)), 1.6); float a = pow(vY, 2.2) * 0.07 * rim; gl_FragColor = vec4(1.0, 0.95, 0.85, a); }`,
    })
  );
  cone.rotation.x = -Math.PI / 2;
  cone.position.z = coneLen / 2;
  head.add(cone);
  return group;
}

export function buildStadium(scene) {
  scene.background = new THREE.Color(0x0b1224);
  scene.fog = new THREE.FogExp2(0x0d1322, 0.009);

  const skyMesh = sky();
  scene.add(skyMesh);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(R + 8, 96),
    new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.92, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Low perimeter wall with a thin light strip, so the arena has an edge
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(R + 0.4, R + 0.4, 0.9, 120, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x1a2333, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide })
  );
  wall.position.y = 0.45;
  scene.add(wall);
  const strip = new THREE.Mesh(
    new THREE.TorusGeometry(R + 0.3, 0.04, 6, 160),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fe7ff).multiplyScalar(1.6) })
  );
  strip.rotation.x = Math.PI / 2;
  strip.position.y = 0.92;
  scene.add(strip);

  const d = R * 0.78;
  for (const [x, z] of [[d, d], [-d, d], [d, -d], [-d, -d]]) scene.add(floodlight(x, z));

  const bright = strip.material.color.clone();
  let dim = 0;
  return {
    update(t) { skyMesh.material.uniforms.uTime.value = t; },
    /** 0-1: how far the wall's light strip is turned down, eased by k. It glares when it's close. */
    dimWall(to, k) {
      dim += (to - dim) * k;
      strip.material.color.copy(bright).multiplyScalar(1 - 0.8 * dim);
    },
  };
}
