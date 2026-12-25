// The match: scene, fixed-timestep simulation, momentum locomotion, possession, the keeper and the
// defenders, goals and kick-offs, and the camera. What ECHO does is decided elsewhere: the plan
// runner says which step is next and Body.js carries it out through the small set of moves here
// (nav, turnTo, strike, play, jump …). Driving by hand uses the same locomotion.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { Config } from '../core/Config.js';
import { events } from '../core/EventBus.js';
import { Time } from '../core/Time.js';
import { RNG } from '../core/RNG.js';
import { PlanRunner } from '../plan/PlanRunner.js';
import { validSteps } from '../plan/schema.js';
import { forecast } from '../plan/places.js';
import { fly } from '../plan/ballistics.js';

import { Robot } from './Robot.js';
import { Body } from './Body.js';
import { Ball } from './Ball.js';
import { Cones } from './Cones.js';
import { Goalkeeper } from './Goalkeeper.js';
import { Defender } from './Defender.js';
import { Teammate } from './Teammate.js';
import { OrderManager } from '../orders/OrderManager.js';
import { Steering } from '../orders/Steering.js';
import { JuiceManager } from './JuiceManager.js';
import { buildStadium } from './Stadium.js';
import { PlanOverlay } from './PlanOverlay.js';

const ARENA_RADIUS = Config.ARENA.RADIUS;
const { WALK_SPEED, RUN_SPEED, ACCEL, BRAKE, TURN_RATE, TURN_ACCEL, CONTROL_RADIUS, CONTROL_SPEED, CONTROL_NEAR, CONTROL_FAR, CONTROL_STIFFNESS } = Config.ROBOT;
const { GRAVITY, JUMP_VELOCITY } = Config.PHYSICS;
const { clamp, lerp } = THREE.MathUtils;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const CUT = 0.26; // seconds to dim, and again to come back, around a kick-off

export class GameEngine {
  constructor(container, soundManager, ui = {}) {
    this.container = container;
    this.sound = soundManager;
    this.ui = ui;
    this.clock = new THREE.Timer();
    this.elapsed = 0;
    this.paused = false;        // tests and filming step the match themselves with advance()

    this.cameraMode = 'follow';

    // Locomotion
    this.heading = 0;
    this.speed = 0;
    this.accel = 0;
    this.turnRate = 0;
    this.running = false;
    this.speedScale = 1;
    this.throttle = 0;          // by hand, or by a standing order
    this.steer = 0;
    this.hand = false;          // the player is driving
    this.nav = null;            // where a step wants to go this tick; see updateLocomotion
    this.turnTo = null;         // a heading to turn to on the spot
    this.slide = null;          // a sideways push (the feint)
    this.vy = 0;
    this.airborne = false;
    this.atWall = false;

    // Football
    this.possession = null;     // 'robot' | 'nova' | null
    this.ballState = 'loose';   // 'controlled' | 'loose' | 'shot' | 'saved' | 'goal'
    this.left = false;          // ECHO put the ball down on purpose: don't pick it straight back up
    this.shielding = false;
    this.juggling = false;
    this.juggleStreak = 0;
    this.juggleIn = 0;          // seconds until the ball next meets the thigh
    this.shotResult = null;     // how the last shot ended, once it has
    this.score = { goals: 0, saves: 0 };
    this._free = 0;             // seconds until ECHO may take the ball again
    this._safe = 0;             // seconds during which nobody may tackle
    this._ballPrevZ = 5;
    this._kickoffIn = 0;
    this._flash = null;
    this.cutting = 0;           // > 0 while the picture dims for a kick-off
    this.cutLevel = 0;

    this.orderManager = new OrderManager();
    this._camLook = new THREE.Vector3();
    this._camHeading = 0;
    this._camHeld = false;
    this._tmp = new THREE.Vector3();
    this._headPos = new THREE.Vector3();

    this.initThree();
    this.buildEnvironment();
    this.spawnEntities();
    this.juice = new JuiceManager(this.scene, this.camera, ui.still);
    this.overlay = new PlanOverlay(this.scene);
    this._overlayIn = 0;
    this._shotHold = 0;

    events.on('ball_bounce', (e) => this.sound.playBounce(e.speed / 9));

    this.body = new Body(this);
    this.runner = new PlanRunner(this.body, (event, plan, step) => this.onPlan(event, plan, step));
    this.animate();
  }

  initThree() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 400);
    this.baseFov = 60;
    this.camera.position.set(0, 4, -8);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.container.appendChild(this.renderer.domElement);

    // A soft studio reflection so the robot's metal reads as metal instead of a black silhouette
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.22;
    pmrem.dispose();

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Bloom at half resolution: the floodlights, eyes, lines and the shot plan glow a little
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.5, 0.35, 1.05);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 60;
    this.controls.enabled = false;

    // Lights: floodlight key from behind the camera's usual spot, a cool sky fill and a warm rim
    this.scene.add(new THREE.HemisphereLight(0x9fb6ff, 0x16241f, 0.9));

    const key = new THREE.DirectionalLight(0xfff1dc, 2.1);
    key.position.set(-12, 20, -16);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 70;
    const d = 30;
    key.shadow.camera.left = -d; key.shadow.camera.right = d;
    key.shadow.camera.top = d; key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0004;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x8ab4f8, 0.9);
    fill.position.set(14, 12, -8);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffb37a, 1.4);
    rim.position.set(8, 10, 18);
    this.scene.add(rim);

    window.addEventListener('resize', () => this.onResize());
  }

  buildEnvironment() {
    this.stadium = buildStadium(this.scene);

    // One soft ring under ECHO: cyan, brighter on the ball, amber when somebody is close
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0.22)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.03)');
    grad.addColorStop(0.83, 'rgba(255,255,255,0.75)');
    grad.addColorStop(0.87, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    this.ring = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.75),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: 0x5fe3f5, transparent: true, opacity: 0.4, depthWrite: false })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.scene.add(this.ring);

    this.buildGoals();
  }

  buildGoals() {
    const z = Config.GOAL.Z;
    const w = Config.GOAL.W;
    const h = Config.GOAL.H;
    this.goal = { z, w, h, ripple: 0 };

    const postMat = new THREE.MeshStandardMaterial({
      color: 0xf4f7ff, roughness: 0.4, metalness: 0.3, emissive: 0x1a2740, emissiveIntensity: 0.4,
    });
    const post = new THREE.CylinderGeometry(0.1, 0.1, h, 12);

    // North Goal (+Z, attack)
    const left = new THREE.Mesh(post, postMat);
    left.position.set(-w / 2, h / 2, z);
    left.castShadow = true;
    this.scene.add(left);
    const right = left.clone();
    right.position.x = w / 2;
    this.scene.add(right);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, w + 0.2, 12), postMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, h, z);
    this.scene.add(bar);

    const netMat = new THREE.MeshBasicMaterial({
      color: 0x9fb4d4, transparent: true, opacity: 0.16, side: THREE.DoubleSide, wireframe: true,
    });
    this.goalNet = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 14, 7), netMat);
    this.goalNet.position.set(0, h / 2, z + 1.3);
    this.scene.add(this.goalNet);

    // South Goal (-Z, defend)
    const southZ = -z;
    const sLeft = new THREE.Mesh(post, postMat);
    sLeft.position.set(-w / 2, h / 2, southZ);
    this.scene.add(sLeft);
    const sRight = sLeft.clone();
    sRight.position.x = w / 2;
    this.scene.add(sRight);
    const sBar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, w + 0.2, 12), postMat);
    sBar.rotation.z = Math.PI / 2;
    sBar.position.set(0, h, southZ);
    this.scene.add(sBar);
  }

  spawnEntities() {
    this.robot = new Robot();
    this.scene.add(this.robot.mesh);

    this.ball = new Ball(ARENA_RADIUS);
    this.scene.add(this.ball.mesh);

    this.cones = new Cones(this.scene);

    this.keeper = new Goalkeeper(this.goal);
    this.scene.add(this.keeper.mesh);

    this.defender = new Defender(this.goal, false);
    this.scene.add(this.defender.mesh);

    this.defender2 = new Defender(this.goal, true);
    this.scene.add(this.defender2.mesh);

    this.teammate = new Teammate();
    this.scene.add(this.teammate.mesh);

    this.snapCamera();
    // Build the see-through shaders while the loading screen is up, not the first time somebody is in the way
    const others = [this.keeper, this.defender, this.defender2, this.teammate].map((w) => w.robot);
    others.forEach((r) => r.seeThrough(true));
    this.renderer.compile(this.scene, this.camera);
    others.forEach((r) => r.seeThrough(false));
  }

  // ---------------------------------------------------------------------------------------- the plan ---

  /** Carry out a list of steps. `info` is { said, unknown }; `how` is 'run' | 'append' | 'revise'. */
  runPlan(steps, info = {}, how = 'run') {
    const list = validSteps(steps);
    if (!list.length) return null;
    this.throttle = this.steer = 0;
    this.hand = false;
    // A plan that goes somewhere ends a standing order; a trick on the ball only interrupts it
    if (list.some((s) => ['go', 'move', 'reset', 'wait', 'face', 'put', 'topple', 'collect'].includes(s.type))) this.orderManager.clearOrder('plan');
    return this.runner[how](list, info);
  }

  /** Steps straight from a key or a test; { type: 'stop' } stops everything. */
  runIntents(list) {
    if (list.some((s) => s?.type === 'stop')) this.halt();
    else this.runPlan(list);
  }

  onPlan(event, plan, step) {
    if (event === 'done' || event === 'stopped') {
      this.robot.look = null;
      this.left = this.left && dist(this.ball.position, this.robot.mesh.position) < 2.5;
    }
    if (event === 'asking') this.robot.mood = 'unsure';
    else if (event === 'answered' || event === 'stopped') this.robot.mood = 'calm';
    this.ui.onPlan?.(event, plan, step);
  }

  /** Everything stops, including a standing order. */
  halt() {
    this.runner.stop();
    this.body.hold();
    this.throttle = 0;
    this.steer = 0;
    this.slide = null;
    this.orderManager.clearOrder('stop');
  }

  // ------------------------------------------------------------------------------- driving by hand ---

  takeOver() {
    this.hand = true;
    this.left = false;
    this._camHeld = false;
    this.runner.pause('hand');
  }

  setThrottle(v) { if (v !== 0) this.takeOver(); this.throttle = v; this.hand = this.throttle !== 0 || this.steer !== 0; }
  setSteer(v) { if (v !== 0) this.takeOver(); this.steer = v; this.hand = this.throttle !== 0 || this.steer !== 0; }
  setRunning(on) { this.running = on; }

  // ----------------------------------------------------------------------------- moves the body uses ---

  jump(v = JUMP_VELOCITY * 0.86) {
    if (this.airborne) return;
    this.vy = v;
    this.airborne = true;
    this.sound.playJump();
  }

  /** The ball leaves ECHO's feet at a velocity. `free`: seconds before he may take it again. */
  play(vel, { free = 0.45, sound = 0.4 } = {}) {
    this.ball.kick(this._tmp.set(vel.x, vel.y, vel.z), 0);
    this.release('loose', free);
    this.sound.playKick(sound);
    this.ui.onTouch?.(sound);
  }

  /** A pass that arrives at a point with `arrive` m/s left on it. */
  playTo(to, { high = false, arrive = 4 } = {}) {
    const b = this.ball.position;
    const dx = to.x - b.x;
    const dz = to.z - b.z;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    if (high) {
      const t = clamp(d / 9, 0.6, 1.5);
      this.play({ x: dx / t, y: (0.9 + 0.5 * GRAVITY * t * t) / t, z: dz / t }, { sound: 0.5 });
    } else {
      const v = arrive + Config.PHYSICS.BALL_ROLL_FRICTION * d; // rolling loses speed in proportion to distance
      this.play({ x: (dx / d) * v, y: 0, z: (dz / d) * v }, { sound: 0.35 });
    }
  }

  /** A shot. Everything that makes it land (sound, shake, freeze) happens now, as the foot meets it. */
  strike(shot, step) {
    this.shotResult = null;
    this.ball.kick(this._tmp.set(shot.vel.x, shot.vel.y, shot.vel.z), shot.spin, step.style === 'knuckle');
    this.release(step.power === 'tap' && !shot.to ? 'loose' : 'shot', 0.6);
    const power = clamp(Math.hypot(shot.vel.x, shot.vel.z) / 22, 0.2, 1);
    this.sound.playKick(step.power === 'blast' ? 1 : power);
    this.ui.onTouch?.(step.power === 'blast' ? 1 : power);
    this._shot = { ...shot, from: { x: this.ball.position.x, z: this.ball.position.z } };
    this._shotHold = shot.to ? 0.9 : 0;
    events.emit('shot', { power: step.power || 'drive' });
  }

  /** Put the ball down and leave it, exactly at a point if there is one. */
  leaveBall(at = null) {
    this.left = true;
    this.release('loose', 0.2);
    this.ball.trap();
    this._settle = at ? { x: at.x, z: at.z } : null;
  }

  release(state = 'loose', free = 0.45) {
    this.possession = null;
    this.ballState = state;
    this._free = free;
  }

  startJuggling() {
    this.juggling = true;
    this.juggleStreak = 0;
    this.ball.vel.set(0, 6.4, 0);  // popped up off the toe
    this.ball.grounded = false;
  }

  stopJuggling() {
    this.juggling = false;
    this.juggleStreak = 0;
    this._free = 0.1;
    this.possession = null;
  }

  // --------------------------------------------------------------------------------------- main loop ---

  animate() {
    requestAnimationFrame((ts) => { this.clock.update(ts); this.animate(); });
    const rawDt = Math.min(0.1, this.clock.getDelta());
    this.elapsed += rawDt;
    if (!this.paused) Time.step(rawDt, (dt) => this.fixedUpdate(dt));
    this.render(rawDt);
  }

  /** Bounces, parries and the like come from one seeded source: the same seed, the same match. */
  seed(n) { RNG.seed(n); }

  /** Step the match without drawing it: tests run seconds of play in milliseconds. */
  advance(seconds, until = null) {
    const dt = Config.PHYSICS.FIXED_DT;
    for (let t = 0; t < seconds; t += dt) {
      if (until?.(this)) return true;
      this.fixedUpdate(dt);
    }
    return Boolean(until?.(this));
  }

  fixedUpdate(dt) {
    this.nav = null;
    this.runner.update(dt);
    if (!this.runner.busy && !this.hand && !this.cutting) this.updateOrder(dt);

    this.updateLocomotion(dt);
    this.updateJump(dt);
    this.updateBall(dt);
    this.updatePossession(dt);
    this.updateOpponents(dt);
    this.updateTeammate(dt);
    this.cones.update(dt, this.ball, this.robot, !this.possession);
    this.updateGoal(dt);
    this.updateCut(dt);

    const footfall = this.robot.update(dt, {
      speed: this.speed, accel: this.accel, turnRate: this.turnRate, walk: WALK_SPEED, run: RUN_SPEED * this.speedScale,
      airborne: this.airborne, heading: this.heading,
    });
    if (footfall && !this.airborne) this.sound.playStep(clamp(Math.abs(this.speed) / RUN_SPEED, 0.3, 1));
    if (this._flash && (this._flash.t -= dt) <= 0) this._flash = null;
  }

  updateOrder(dt) {
    if (!this.orderManager.hasOrder()) {
      this.throttle = this.steer = 0;
      return;
    }
    this.orderManager.update(dt, {
      robot: this.robot, ball: this.ball, defender: this.defender, goal: this.goal, heading: this.heading,
      possession: this.possession, defenderNear: this._defenderNear,
      setThrottle: (t) => { this.throttle = t; },
      setSteer: (s) => { this.steer = s; },
      setRunning: (r) => { this.running = r; },
    });
  }

  render(rawDt) {
    this.updateOverlay(rawDt);
    this.stadium.update(this.elapsed);
    this.updateRing(rawDt);
    this.updateCamera(rawDt);
    this.clearView(rawDt);
    this.juice.update(rawDt, this.ball, !this.possession);
    this.reportTelemetry();
    if (this.cameraMode === 'orbit') {
      this.controls.target.lerp(this.robot.mesh.position, 1 - Math.exp(-12 * rawDt));
      this.controls.update();
    }
    this.composer.render();
    this.ui.onFrame?.(this, rawDt);
  }

  /** The plan, drawn on the pitch: the way ECHO will go, and the flight of the shot at the end of it. */
  updateOverlay(dt) {
    if (this._shotHold > 0) this._shotHold -= dt;
    this._overlayIn -= dt;
    const plan = this.runner.plan;
    if (this._shotHold > 0) this.overlay.keepShot();
    else if (!plan || plan.state === 'asking') this.overlay.clear();
    else if (this._overlayIn <= 0) {
      this._overlayIn = 0.08;
      const now = plan.steps[plan.at];
      const ahead = plan.steps.slice(plan.at).filter((e) => e.status !== 'done' && !e.memo.struck);
      const legs = forecast(ahead.map((e) => e.step), this.body.world(), this.heading, ahead[0]?.memo.path);
      const kick = legs.find((l) => l.kind === 'shot');
      let shot = null;
      if (kick) {
        const s = ahead[kick.step].step;
        if (s.target || s.smart || s.over || s.at || s.aim) {
          const from = { ...kick.points[0], y: Config.PHYSICS.BALL_RADIUS };
          if (from.z < this.goal.z - 1.5) {
            const l = this.body.launch(s, from);
            const flight = fly(from, l.vel, l.spin, l.to.z, { dt: 1 / 60, keep: true });
            if (flight) shot = { path: flight.path, to: l.to, atGoal: !s.at };
          }
        }
      }
      this.overlay.draw(legs, shot, ahead[0] === now ? 0 : -1);
    }
    this.overlay.update(dt, this.elapsed, this.renderer.getPixelRatio());
  }

  /** Where the robot's head is on screen, in CSS pixels (for the speech bubble). */
  headOnScreen() {
    const p = this._headPos.copy(this.robot.mesh.position);
    p.y += 1.45;
    p.project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height, visible: p.z < 1 };
  }

  // -------------------------------------------------------------------------------------- locomotion ---

  updateLocomotion(dt) {
    const pos = this.robot.mesh.position;
    const nav = this.nav;
    let speed = this.throttle * (this.running ? RUN_SPEED : WALK_SPEED) * this.speedScale;
    let turn = this.steer * TURN_RATE;
    let snap = TURN_ACCEL;

    if (nav) {
      speed = 0;
      turn = 0;
      snap = 34;
      if (nav.to) {
        const a = Steering.approach(pos, this.heading, nav.to, { max: nav.max * this.speedScale, stop: nav.stop || 0, flow: nav.flow });
        speed = a.speed;
        turn = a.turn;
      }
      if (nav.coast) speed = nav.coast;
      if (nav.back) speed = -nav.back;
      if (nav.spin) turn = nav.spin;
    } else if (this.turnTo !== null) {
      const d = wrap(this.turnTo - this.heading);
      speed = 0;
      turn = clamp(d * 7, -4.6, 4.6);
      snap = 34;
    } else if (this.runner.running) speed = turn = 0;

    const before = this.speed;
    if (!this.airborne) {
      const rate = (Math.abs(speed) > Math.abs(this.speed) ? ACCEL : BRAKE) * dt;
      this.speed += clamp(speed - this.speed, -rate, rate);
      if (Math.abs(this.speed) < 0.01) this.speed = 0;
    }
    this.accel += ((this.speed - before) / dt - this.accel) * (1 - Math.exp(-14 * dt));

    this.turnRate += clamp(turn - this.turnRate, -snap * dt, snap * dt);
    if (turn === 0 && Math.abs(this.turnRate) < 0.02) this.turnRate = 0;
    this.heading += this.turnRate * dt;
    this.robot.mesh.rotation.y = this.heading;

    pos.x += Math.sin(this.heading) * this.speed * dt;
    pos.z += Math.cos(this.heading) * this.speed * dt;
    if (this.slide) { pos.x += this.slide.x * this.slide.v * dt; pos.z += this.slide.z * this.slide.v * dt; }

    const r = Math.hypot(pos.x, pos.z);
    this.atWall = r > ARENA_RADIUS - 0.8;
    if (this.atWall) {
      const k = (ARENA_RADIUS - 0.8) / r;
      pos.x *= k; pos.z *= k;
      this.speed *= 0.9;
    }
    // Not through people
    for (const who of [this.keeper.mesh, this.defender.mesh, this.defender2.mesh, this.teammate.mesh]) {
      const dx = pos.x - who.position.x;
      const dz = pos.z - who.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.85 && d > 0.01 && !this.airborne) { pos.x += (dx / d) * (0.85 - d); pos.z += (dz / d) * (0.85 - d); }
    }
  }

  updateJump(dt) {
    if (!this.airborne) return;
    this.vy -= GRAVITY * dt;
    const pos = this.robot.mesh.position;
    pos.y += this.vy * dt;
    if (pos.y <= this.robot.defaultHeight) {
      this.robot.land(clamp(-this.vy / 8, 0.4, 1.3));
      pos.y = this.robot.defaultHeight;
      this.vy = 0;
      this.airborne = false;
      this.sound.playLand();
      this.ui.onTouch?.(0.5);
    }
  }

  // ----------------------------------------------------------------------------------------- the ball ---

  updateBall(dt) {
    if (this.juggling) this.updateJuggle(dt);
    else if (this.possession === 'robot') this.carry(this.robot.mesh.position, this.heading, this.speed, this.shielding, dt);
    else if (this.possession === 'nova') this.carry(this.teammate.mesh.position, this.teammate.heading, this.teammate.speed, false, dt);
    else {
      this.ball.update(dt);
      if (this._settle) { // the last few centimetres onto the spot it was put on
        const b = this.ball.position;
        const k = 1 - Math.exp(-10 * dt);
        b.x += (this._settle.x - b.x) * k; b.z += (this._settle.z - b.z) * k;
        if (Math.hypot(this._settle.x - b.x, this._settle.z - b.z) < 0.02) this._settle = null;
      }
    }
  }

  /** Keep the ball at somebody's feet: further ahead the faster they go, tucked in when shielding. */
  carry(p, heading, speed, tucked, dt) {
    const k = clamp(Math.abs(speed) / RUN_SPEED, 0, 1);
    const d = tucked ? 0.5 : lerp(CONTROL_NEAR, CONTROL_FAR, k * k);
    this.ball.carryTo(this._tmp.set(p.x + Math.sin(heading) * d, 0, p.z + Math.cos(heading) * d), dt, CONTROL_STIFFNESS);
  }

  updateJuggle(dt) {
    const rp = this.robot.mesh.position;
    const b = this.ball.position;
    const v = this.ball.vel;
    const top = 0.98;           // where the thigh meets it
    const k = 1 - Math.exp(-7 * dt);
    b.x += (rp.x + Math.sin(this.heading) * 0.42 - b.x) * k;
    b.z += (rp.z + Math.cos(this.heading) * 0.42 - b.z) * k;
    v.y -= GRAVITY * dt;
    b.y += v.y * dt;
    this.ball._updateVisual(dt);
    const drop = Math.max(0, b.y - top);
    this.juggleIn = v.y > 0 || drop > 0 ? (v.y + Math.sqrt(Math.max(0, v.y * v.y + 2 * GRAVITY * drop))) / GRAVITY : 0;
    if (b.y <= top && v.y <= 0) {
      b.y = top;
      v.y = 5.6;
      this.juggleStreak += 1;
      this.sound.playJuggle(this.juggleStreak);
      this.ui.onTouch?.(0.2);
      events.emit('streak', { count: this.juggleStreak });
    }
  }

  updatePossession(dt) {
    this._free = Math.max(0, this._free - dt);
    this._safe = Math.max(0, this._safe - dt);
    if (this.possession === null && !this.juggling && !this.left && this._free <= 0 && !this.airborne && this.ballState !== 'goal') {
      const p = this.robot.mesh.position;
      const b = this.ball.position;
      if (Math.hypot(b.x - p.x, b.z - p.z) < CONTROL_RADIUS && b.y < 1.1 && this.ball.horizontalSpeed < CONTROL_SPEED) {
        this.possession = 'robot';
        this._safe = 0.9;
        this._settle = null;
        this.sound.playTouch();
        this.ui.onTouch?.(0.15);
        events.emit('possession_gained', { who: 'robot' });
      }
    }
    if (this.possession) this.ballState = 'controlled';
    else if (this.ball.horizontalSpeed < 1.5 && this.ballState !== 'goal') this.ballState = 'loose';
  }

  loseBallToTackle(tackler) {
    if (this.possession !== 'robot' || this._safe > 0) return;
    const b = this.ball.position;
    const away = this._tmp.set(b.x - tackler.mesh.position.x, 0, b.z - tackler.mesh.position.z).normalize();
    this.ball.kick(away.multiplyScalar(4.5).add({ x: RNG.range(-1.5, 1.5), y: 1.2, z: RNG.range(-1.5, 0.5) }), 0);
    this.release('loose', 0.7);
    this.sound.playTackle();
    this.ui.onTouch?.(0.7);
    events.emit('tackled', {});
  }

  // ----------------------------------------------------------------------------------- everyone else ---

  updateOpponents(dt) {
    // ECHO is putting the ball down, or running the cones: they stand off and let him
    const doing = this.runner.running && this.runner.step?.step;
    const setPiece = this.left || doing?.type === 'put' || (doing?.to === 'cones' && this.possession === 'robot');
    this.keeper.update(dt, { ball: this.ball, possession: this.possession, setPiece });
    this._defenderNear = false;
    // The nearer one goes to the ball; the change-over has some slack in it so they don't swap back and forth
    const [a, b] = [this.defender, this.defender2].map((d) => dist(d.mesh.position, this.ball.position));
    if (!this._presser || (this._presser === this.defender ? a > b + 1.5 : b > a + 1.5)) this._presser = a <= b ? this.defender : this.defender2;
    for (const d of [this.defender, this.defender2]) {
      d.update(dt, {
        press: d === this._presser, mark: this.teammate.mesh.position, setPiece,
        ball: this.ball, possession: this.possession, shielding: this.shielding, goalZ: this.goal.z,
        setPressure: (v) => { this._defenderNear ||= v; },
        onTackle: () => this.loseBallToTackle(d),
      });
      // Too close to react to it when it's struck from under his nose
      if (this.ballState === 'shot' && !this.shotResult && dist(this.ball.position, this._shot.from) > 1.7 && d.checkShotBlock(this.ball.position)) {
        this.ball.parry(this._tmp.set(RNG.range(-0.5, 0.5), 0, -1).normalize());
        this.sound.playTackle();
        this.ballState = 'loose';
        this.shotResult = 'blocked';
        this.flash('BLOCKED');
        events.emit('blocked', {});
      }
    }
  }

  updateTeammate(dt) {
    this.teammate.update(dt, {
      ball: this.ball, me: this.robot.mesh.position, goalZ: this.goal.z, hasBall: this.possession === 'nova',
      take: () => { this.possession = 'nova'; this.sound.playTouch(); events.emit('possession_gained', { who: 'nova' }); },
      // Nova gives it back in front of wherever ECHO is heading
      giveBall: () => {
        const p = this.robot.mesh.position;
        const t = dist(p, this.ball.position) / 9;
        const to = { x: p.x + Math.sin(this.heading) * this.speed * t, z: p.z + Math.cos(this.heading) * this.speed * t };
        this.playTo(to, { arrive: 3.5 });
        this._free = 0.12;
      },
    });
  }

  updateGoal(dt) {
    const b = this.ball.position;
    const v = this.ball.vel;
    const g = this.goal;
    const prevZ = this._ballPrevZ;
    this._ballPrevZ = b.z;
    const live = this.ballState === 'shot' || this.ballState === 'loose';
    const goingIn = v.z > 0.5;

    if (Math.abs(b.z - g.z) < 0.35 && goingIn && this.ballState !== 'goal') {
      const post = Math.abs(Math.abs(b.x) - g.w / 2) < 0.24 && b.y < g.h;
      const bar = Math.abs(b.y - g.h) < 0.24 && Math.abs(b.x) <= g.w / 2;
      if (post || bar) {
        this.sound.playWoodwork();
        v.z *= -0.6;
        v.y += 2;
        this.shotResult = 'woodwork';
        this.flash(bar ? 'OFF THE BAR' : 'OFF THE POST');
        events.emit('woodwork', {});
      }
    }

    const kz = this.keeper.z;
    if (live && goingIn && this.shotResult !== 'saved' && prevZ <= kz && b.z >= kz) {
      if (this.keeper.covers(b)) {
        this.ball.parry(this._tmp.set(RNG.range(-0.6, 0.6), 0, -1).normalize());
        this.ballState = 'saved';
        this.shotResult = 'saved';
        this.score.saves++;
        this.sound.playSave();
        this.keeper.onSave();
        this.flash('SAVED');
      }
    }

    if (goingIn && this.ballState !== 'goal' && !this.possession && prevZ <= g.z && b.z >= g.z) {
      if (Math.abs(b.x) < g.w / 2 && b.y < g.h) this.onGoal();
      else if (this.ballState === 'shot' && !this.shotResult) {
        this.shotResult = 'wide';
        events.emit('wide', {});
      }
    }
    // The net takes the pace off it
    if (this.ballState === 'goal' && b.z > g.z + 0.95) { b.z = g.z + 0.95; v.z *= -0.08; v.x *= 0.25; v.y *= 0.4; }

    if (g.ripple > 0) {
      g.ripple = Math.max(0, g.ripple - dt);
      this.goalNet.position.z = g.z + 1.3 + Math.sin(g.ripple * 26) * g.ripple * 0.3;
    }
    // Kick-off waits for whatever is left of the plan ("shoot, then dance")
    if (this._kickoffIn > 0 && !this.runner.busy && (this._kickoffIn -= dt) <= 0) this.kickOffSoon();
  }

  onGoal() {
    this.goal.ripple = 0.7;
    this.ballState = 'goal';
    this.shotResult = 'goal';
    this.score.goals++;
    this.sound.playNet();
    this.flash('GOAL');
    this.ui.onTouch?.('goal');
    events.emit('goal', { score: this.score });
    this._kickoffIn = 1.8;
  }

  flash(text) { this._flash = { text, t: 1.5 }; }

  /** Kick off again, behind a short dip in the picture rather than everyone jumping across the pitch. */
  kickOffSoon() {
    if (!this.cutting) this.cutting = CUT * 2;
  }

  updateCut(dt) {
    if (!this.cutting) return;
    const before = this.cutting;
    this.cutting = Math.max(0, this.cutting - dt);
    if (before > CUT && this.cutting <= CUT) this.kickoff();
    this.cutLevel = 1 - Math.abs(this.cutting - CUT) / CUT;
  }

  /** Everyone to their places, ECHO on the ball. Doesn't touch the plan. */
  kickoff() {
    this._kickoffIn = 0;
    this.robot.mesh.position.set(0, this.robot.defaultHeight, 0);
    this.heading = 0;
    this.robot.mesh.rotation.y = 0;
    this.speed = this.accel = this.turnRate = this.vy = 0;
    this.airborne = false;
    this.slide = null;
    this.robot.relax();
    this.robot.mood = 'calm';
    this.ball.reset(0, 0.9);
    this.possession = 'robot';
    this.ballState = 'controlled';
    this.left = false;
    this._settle = null;
    this._free = 0;
    this._safe = 0;
    this._presser = null;
    this.shotResult = null;
    this.body.open = 0;
    this.keeper.reset();
    this.defender.reset();
    this.defender2.reset();
    this.teammate.reset();
    this.cones.reset();
    this._camHeld = false;
    this.snapCamera();
  }

  // --------------------------------------------------------------------------------- ring and camera ---

  updateRing(dt) {
    const p = this.robot.mesh.position;
    const m = this.ring.material;
    const mine = this.possession === 'robot';
    const k = 1 - Math.exp(-8 * dt);
    this.ring.position.set(p.x, 0.02, p.z);
    const want = this.airborne ? 0.15 : mine ? 0.7 : 0.35;
    m.opacity += (want - m.opacity) * k;
    const order = this.orderManager.currentOrder;
    this._ringColor ||= new THREE.Color();
    m.color.lerp(this._ringColor.setHex(mine && this._defenderNear ? 0xffb03a : order ? order.color : 0x5fe3f5), k);
    const s = 1 + (mine ? 0.06 : 0) + clamp(Math.abs(this.speed) / RUN_SPEED, 0, 1) * 0.1;
    this.ring.scale.setScalar(lerp(this.ring.scale.x, s, k));
  }

  /** Stay where you are while ECHO turns to face you. Let go when he next goes somewhere, unless he is coming to you. */
  holdCamera(coming = false) { this._camHeld = coming ? 'coming' : true; }

  /** Where the player is watching from, on the ground. */
  viewer() {
    const p = this.robot.mesh.position;
    const a = this._camHeading;
    return { x: p.x - Math.sin(a) * 4.5, z: p.z - Math.cos(a) * 4.5 };
  }

  updateCamera(dt) {
    if (this.cameraMode !== 'follow') return;
    const p = this.robot.mesh.position;
    if (this._camHeld === true && Math.abs(this.speed) > 1.2 && !this.airborne) this._camHeld = false;
    if (!this._camHeld) this._camHeading += wrap(this.heading - this._camHeading) * (1 - Math.exp(-3.4 * dt));
    const a = this._camHeading;
    const v = Math.abs(this.speed);
    const tall = this.camera.aspect < 0.75;                     // phones: further back, so the plan fits the width
    const back = (tall ? 8.8 : 7.4) + v * 0.12;
    const k = 1 - Math.exp(-5.5 * dt);
    this._want ||= new THREE.Vector3();
    this._want.set(p.x - Math.sin(a) * back, (tall ? 4.5 : 4) + v * 0.03, p.z - Math.cos(a) * back);
    // With ECHO's back to the wall, come in a little and up a little; from outside, the wall's light dims
    const out = Math.hypot(this._want.x, this._want.z);
    const edge = ARENA_RADIUS + 2.4;
    if (out > edge) { this._want.x *= edge / out; this._want.z *= edge / out; this._want.y += Math.min(1.1, (out - edge) * 0.35); }
    this.stadium.dimWall(clamp((out - ARENA_RADIUS + 3) / 3, 0, 1), k);
    this.camera.position.lerp(this._want, k);

    // Look a little ahead, and part of the way to whatever the step is about
    const t = this.runner.running ? this.robot.look : null;
    let lx = p.x + Math.sin(a) * (1.8 + v * 0.2);
    let lz = p.z + Math.cos(a) * (1.8 + v * 0.2);
    if (t && !this._camHeld) {
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      const s = Math.min(0.3, 3 / Math.max(1, d)) * (0.5 + 0.5 * Math.cos(wrap(Math.atan2(t.x - p.x, t.z - p.z) - a)));
      lx += (t.x - lx) * s; lz += (t.z - lz) * s;
    }
    this._want.set(lx, tall ? 0.7 : 1.25, lz);
    this._camLook.lerp(this._want, 1 - Math.exp(-5 * dt));
    this.camera.lookAt(this._camLook);

    const fov = this.baseFov + clamp(v / RUN_SPEED, 0, 1) * 6;
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-3 * dt));
    this.camera.updateProjectionMatrix();
  }

  /** Whoever stands between the camera and ECHO is faded, so the player never loses sight of him. */
  clearView(dt) {
    const c = this.camera.position;
    const p = this.robot.mesh.position;
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const d = Math.max(0.1, Math.hypot(dx, dz));
    for (const { robot } of [this.defender, this.defender2, this.teammate, this.keeper]) {
      const q = robot.mesh.position;
      const along = ((q.x - c.x) * dx + (q.z - c.z) * dz) / d;
      const off = Math.abs((q.x - c.x) * dz - (q.z - c.z) * dx) / d;
      const inWay = along > -0.5 && along < d - 0.4 && off < 0.55 + 0.35 * (along / d);
      robot.fade(inWay ? 0.22 : 1, dt);
    }
  }

  snapCamera() {
    const p = this.robot.mesh.position;
    const a = this._camHeading = this.heading;
    const tall = this.camera.aspect < 0.75;
    const back = tall ? 8.8 : 7.4;
    this.camera.position.set(p.x - Math.sin(a) * back, tall ? 4.5 : 4, p.z - Math.cos(a) * back);
    this._camLook.set(p.x + Math.sin(a) * 1.8, tall ? 0.7 : 1.25, p.z + Math.cos(a) * 1.8);
    this.camera.lookAt(this._camLook);
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit') this.controls.target.copy(this.robot.mesh.position);
    else {
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
      this.snapCamera();
    }
  }

  // ----------------------------------------------------------------------------------- for the screen ---

  get action() {
    if (this.cutting) return 'Kick-off';
    const clip = { dance: 'Dancing', wave: 'Waving', kick: 'Kicking', feint: 'Feinting', flick: 'Flicking', bicycle: 'Overhead kick' }[this.robot.pose];
    if (this.juggling) return 'Juggling';
    if (clip) return clip;
    if (this.airborne) return 'Jumping';
    if (Math.abs(this.speed) > 0.3) {
      if (this.possession === 'robot' && this.runner.step?.step.type === 'dribble') return 'Dribbling';
      return this.speed < 0 ? 'Backing up' : this.speed > WALK_SPEED + 0.6 ? 'Running' : 'Walking';
    }
    return Math.abs(this.turnRate) > 0.5 ? 'Turning' : 'Standing';
  }

  reportTelemetry() {
    this.ui.onTelemetry?.({
      action: this.action, juggleStreak: this.juggleStreak, possession: this.possession, ballState: this.ballState,
      score: this.score, flash: this._flash?.text || null, order: this.orderManager.currentOrder, cut: this.cutLevel, busy: this.runner.busy,
    });
  }

  onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
