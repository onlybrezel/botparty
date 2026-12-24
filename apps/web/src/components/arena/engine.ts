import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  ARENA,
  ArenaPhase,
  arenaTeamOf,
  type ArenaBody,
  type ArenaPhaseValue,
  type ArenaPlayer,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { ArenaConnection, arenaUrl } from './connection';
import { ArenaControls } from './controls';
import { Particles, Trail } from './effects';
import { ballModel, BoostPads, mesh, RobotModel, TEAM_COLORS, TEAM_NAMES } from './models';
import { pitch, workshop, type Monitor } from './scenery';
import { ArenaSound } from './sound';

export interface ArenaHud {
  online: boolean;
  phase: ArenaPhaseValue;
  overtime: boolean;
  seconds: number;
  /** Time left in the match, also while it is paused. */
  matchSeconds: number;
  score: readonly [number, number];
  fuel: number;
  seat: number | null;
  players: ArenaPlayer[];
  watching: number;
  followBall: boolean;
}

export const EMPTY_HUD: ArenaHud = {
  online: false,
  phase: ArenaPhase.Countdown,
  overtime: false,
  seconds: 0,
  matchSeconds: ARENA.matchSeconds,
  score: [0, 0],
  fuel: 0,
  seat: null,
  players: [],
  watching: 0,
  followBall: false,
};

export type ArenaNotice = Extract<ArenaServerMessage, { t: 'goal' | 'full' | 'idle' }>;

export const formatClock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface Options {
  canvas: HTMLCanvasElement;
  arrow: HTMLElement;
  muted: boolean;
  onHud: (hud: ArenaHud) => void;
  onNotice: (notice: ArenaNotice) => void;
}

export class ArenaEngine {
  readonly controls = new ArenaControls();
  readonly sound: ArenaSound;
  private readonly connection: ArenaConnection;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(55, 1, 0.1, 600);
  private readonly target = new THREE.Vector3();
  private readonly robots: RobotModel[] = [];
  private readonly speeds = Array.from({ length: ARENA.seats }, () => new THREE.Vector3());
  private readonly ball = ballModel();
  private readonly ballSpeed = new THREE.Vector3();
  private readonly marker: THREE.Mesh;
  private readonly pads = new BoostPads();
  private readonly particles: Particles;
  private readonly trail = new Trail();
  private readonly monitor: Monitor;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly observer: ResizeObserver;
  private hud: ArenaHud = EMPTY_HUD;
  private frameRequest = 0;
  private last = performance.now();
  private time = 0;
  private shake = 0;
  private snapCamera = true;
  private beeped = 0;
  private slowFrames = 0;
  private pixelRatio = Math.min(window.devicePixelRatio, 2);

  constructor(private readonly options: Options) {
    const small = window.matchMedia('(pointer: coarse)').matches;
    if (small) this.pixelRatio = Math.min(this.pixelRatio, 1.5);
    this.sound = new ArenaSound(options.muted);
    this.renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: small,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.92;

    this.scene.background = new THREE.Color('#2b283b');
    this.scene.fog = new THREE.Fog('#2b283b', 120, 360);
    const environment = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.38;
    environment.dispose();

    const lamp = new THREE.DirectionalLight('#fff0d6', 2.5);
    lamp.position.set(-24, 58, 26);
    lamp.castShadow = true;
    lamp.shadow.mapSize.setScalar(small ? 1024 : 2048);
    const area = { left: -62, right: 62, top: 48, bottom: -48, near: 5, far: 150 };
    Object.assign(lamp.shadow.camera, area);
    lamp.shadow.bias = -0.0004;
    lamp.shadow.normalBias = 0.06;
    this.scene.add(lamp, new THREE.HemisphereLight('#b9b3ff', '#54381f', 0.55));

    const room = workshop();
    this.monitor = room.monitor;
    this.scene.add(room.group, pitch(), this.pads.group, this.ball, this.trail.mesh);
    this.particles = new Particles(small ? 260 : 620);
    this.scene.add(this.particles.mesh);
    this.marker = mesh(
      new THREE.RingGeometry(1.15, 1.42, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false }),
      0,
      0.05,
      0,
      false,
    );
    this.scene.add(this.marker);
    for (let seat = 0; seat < ARENA.seats; seat += 1) {
      const robot = new RobotModel(arenaTeamOf(seat), Math.floor(seat / 2) + 1);
      robot.group.position.set(arenaTeamOf(seat) ? 15 : -15, 0.55, (Math.floor(seat / 2) - 1) * 7);
      this.robots.push(robot);
      this.scene.add(robot.group, robot.nameTag);
    }

    if (!small) {
      const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, buffer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.4, 1.5));
      this.composer.addPass(new OutputPass());
    }

    this.controls.onCamera = () => this.toggleCamera();
    this.connection = new ArenaConnection(arenaUrl());
    this.connection.onOnline = (online) => this.setHud({ online, ...(online ? {} : { seat: null }) });
    this.connection.onMessage = (message) => this.receive(message);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(options.canvas.parentElement ?? options.canvas);
    this.resize();
    this.frameRequest = requestAnimationFrame(this.render);
  }

  join(): void {
    this.sound.start();
    this.connection.send({ t: 'join' });
  }

  leave(): void {
    this.connection.send({ t: 'leave' });
  }

  toggleCamera(): void {
    this.setHud({ followBall: !this.hud.followBall });
  }

  dispose(): void {
    cancelAnimationFrame(this.frameRequest);
    this.observer.disconnect();
    this.controls.dispose();
    this.connection.close();
    this.sound.dispose();
    this.scene.traverse((item) => {
      if (!(item instanceof THREE.Mesh || item instanceof THREE.Sprite)) return;
      item.geometry.dispose();
      for (const material of [item.material].flat() as THREE.Material[]) {
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
        material.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }

  private setHud(change: Partial<ArenaHud>): void {
    this.hud = { ...this.hud, ...change };
    this.options.onHud(this.hud);
  }

  private receive(message: ArenaServerMessage): void {
    switch (message.t) {
      case 'welcome': {
        this.snapCamera = true;
        this.controls.enabled = message.seat !== null;
        this.setHud({ seat: message.seat, players: message.players, watching: message.watching });
        this.updateNames();
        break;
      }
      case 'players':
        this.setHud({ players: message.players, watching: message.watching });
        this.updateNames();
        break;
      case 'hit': {
        const at = new THREE.Vector3(message.x, message.y, message.z);
        this.particles.sparks(at, message.power);
        const distance = at.distanceTo(this.camera.position);
        this.sound.hit(message.power, distance);
        if (distance < 14) this.shake = Math.max(this.shake, message.power / 90);
        break;
      }
      case 'goal': {
        const side = message.team === 0 ? 1 : -1;
        const at = new THREE.Vector3(side * ARENA.halfLength, 2.5, 0);
        this.particles.confetti(at, TEAM_COLORS[message.team], 240);
        this.sound.goal();
        this.shake = 0.8;
        this.options.onNotice(message);
        break;
      }
      default:
        this.options.onNotice(message);
    }
  }

  private updateNames(): void {
    for (const player of this.hud.players) {
      const own = player.seat === this.hud.seat;
      this.robots[player.seat]?.setName(own ? '' : player.name, arenaTeamOf(player.seat));
    }
  }

  private resize(): void {
    const box = this.options.canvas.parentElement;
    const width = Math.max(1, box?.clientWidth ?? 1);
    const height = Math.max(1, box?.clientHeight ?? 1);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private readonly render = (now: number) => {
    this.frameRequest = requestAnimationFrame(this.render);
    const delta = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.time += delta;
    this.adaptQuality(delta);

    if (this.hud.seat !== null) this.connection.sendInput(this.controls.read());
    this.move(delta);
    this.updateHud();
    this.moveCamera(delta);
    this.pads.update(this.time, delta, this.connection.latest?.pads ?? 0);
    this.particles.update(delta);
    this.trail.update(this.ball.position, this.ballSpeed.length(), this.camera.position);
    this.pointToBall();
    if (this.composer) this.composer.render(delta);
    else this.renderer.render(this.scene, this.camera);
  };

  /** Lowers the resolution when the graphics card cannot keep up. */
  private adaptQuality(delta: number): void {
    this.slowFrames = delta > 1 / 40 && !document.hidden ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames < 90 || this.pixelRatio <= 0.6) return;
    this.slowFrames = 0;
    this.pixelRatio = Math.max(0.6, this.pixelRatio * 0.75);
    this.resize();
  }

  private place(item: THREE.Object3D, from: ArenaBody, to: ArenaBody, mix: number, delta: number, speed: THREE.Vector3): void {
    const before = item.position.clone();
    const start = new THREE.Vector3(...from.p);
    const end = new THREE.Vector3(...to.p);
    const jumped = start.distanceTo(end) > 5;
    item.position.copy(jumped ? end : start.lerp(end, mix));
    const turn = new THREE.Quaternion(...from.q).slerp(new THREE.Quaternion(...to.q), jumped ? 1 : Math.min(1, mix));
    item.quaternion.copy(turn);
    const moved = item.position.clone().sub(before).divideScalar(delta);
    if (moved.length() > 80) speed.set(0, 0, 0);
    else speed.lerp(moved, Math.min(1, delta * 14));
  }

  private move(delta: number): void {
    const frame = this.connection.frame();
    if (!frame) return;
    const { from, to, mix } = frame;
    this.place(this.ball, from.ball, to.ball, mix, delta, this.ballSpeed);
    this.robots.forEach((robot, seat) => {
      const [a, b] = [from.robots[seat], to.robots[seat]];
      const speed = this.speeds[seat];
      if (!a || !b || !speed) return;
      const yaw = robot.group.rotation.y;
      const heading = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.group.quaternion);
      this.place(robot.group, a, b, mix, delta, speed);
      const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.group.quaternion);
      const turn = heading.cross(forward).y / delta;
      robot.group.updateMatrixWorld();
      robot.update(delta, speed.dot(forward), Number.isFinite(yaw) ? turn : 0, b.boosting, this.ball.position);
      if (b.boosting && !this.calm) {
        const exhaust = robot.group.localToWorld(new THREE.Vector3(-1.5, 0.15, (Math.random() - 0.5) * 0.7));
        this.particles.exhaust(exhaust, forward, TEAM_COLORS[arenaTeamOf(seat)]);
      }
    });
    this.marker.position.set(this.ball.position.x, 0.05, this.ball.position.z);
    const height = Math.max(0, this.ball.position.y - ARENA.ballRadius);
    this.marker.scale.setScalar(1 + height * 0.09);
    this.marker.visible = height > 0.35;
  }

  private updateHud(): void {
    const latest = this.connection.latest;
    if (!latest) return;
    const seconds = Math.ceil(latest.clock / 10);
    const fuel = this.hud.seat === null ? 0 : Math.round(latest.robots[this.hud.seat]?.fuel ?? 0);
    const { hud } = this;
    if (
      seconds !== hud.seconds ||
      fuel !== hud.fuel ||
      latest.phase !== hud.phase ||
      latest.overtime !== hud.overtime ||
      latest.score[0] !== hud.score[0] ||
      latest.score[1] !== hud.score[1]
    ) {
      if (latest.phase === ArenaPhase.Countdown && seconds !== this.beeped) this.sound.beep(false);
      if (hud.phase === ArenaPhase.Countdown && latest.phase === ArenaPhase.Play) this.sound.beep(true);
      this.beeped = latest.phase === ArenaPhase.Countdown ? seconds : 0;
      const paused = latest.phase === ArenaPhase.Ended ? ARENA.matchSeconds : hud.matchSeconds;
      const running = latest.phase === ArenaPhase.Play || latest.phase === ArenaPhase.Goal;
      const matchSeconds = running ? seconds : paused;
      this.setHud({ seconds, matchSeconds, fuel, phase: latest.phase, overtime: latest.overtime, score: latest.score });
      const winner = latest.score[0] > latest.score[1] ? 0 : 1;
      this.monitor.show(
        latest.score,
        latest.phase === ArenaPhase.Ended ? 'End' : formatClock(matchSeconds),
        latest.phase === ArenaPhase.Ended
          ? `${TEAM_NAMES[winner]} wins`
          : latest.overtime
            ? 'Next goal wins'
            : `${TEAM_NAMES[0]} against ${TEAM_NAMES[1]}`,
      );
    }
    const own = hud.seat === null ? undefined : this.speeds[hud.seat];
    const boosting = hud.seat !== null && Boolean(latest.robots[hud.seat]?.boosting);
    this.sound.drive(Boolean(own), own?.length() ?? 0, boosting);
  }

  private moveCamera(delta: number): void {
    const own = this.hud.seat === null ? undefined : this.robots[this.hud.seat]?.group;
    const speed = this.hud.seat === null ? 0 : (this.speeds[this.hud.seat]?.length() ?? 0);
    const wanted = new THREE.Vector3();
    const look = new THREE.Vector3();
    const narrow = this.camera.aspect < 1;
    let field = narrow ? 72 : 60;
    let follow = 9;
    if (own) {
      const toBall = this.ball.position.clone().sub(own.position).setY(0);
      const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(own.quaternion).setY(0).normalize();
      const direction = this.hud.followBall && toBall.length() > 1.5 ? toBall.normalize() : forward;
      wanted.copy(own.position).addScaledVector(direction, -8.2);
      wanted.y = own.position.y + 4;
      look.copy(own.position).addScaledVector(direction, 7);
      look.y = own.position.y + 1.2;
      if (this.hud.followBall) look.y += Math.min(5, this.ball.position.y * 0.45);
      wanted.x = Math.max(-ARENA.halfLength - 3, Math.min(ARENA.halfLength + 3, wanted.x));
      wanted.z = Math.max(-ARENA.halfWidth - 4, Math.min(ARENA.halfWidth + 4, wanted.z));
      if (!this.calm) field += Math.max(0, speed - 12) * 0.9;
    } else {
      // Like a television camera at the side of the pitch.
      const drift = this.calm ? 0 : Math.sin(this.time * 0.12) * 7;
      wanted.set(this.ball.position.x * 0.62 + drift, 15.5, narrow ? 36 : 29);
      look.set(this.ball.position.x * 0.72, 0.5, this.ball.position.z * 0.45 - 2);
      field = narrow ? 66 : 50;
      follow = 2.6;
    }
    const blend = this.snapCamera ? 1 : 1 - Math.exp(-follow * delta);
    this.snapCamera = false;
    if (this.camera.position.distanceTo(wanted) > 45) this.camera.position.copy(wanted);
    this.camera.position.lerp(wanted, blend);
    this.target.lerp(look, Math.min(1, blend * 1.35));
    this.camera.fov += (field - this.camera.fov) * Math.min(1, delta * 6);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
    this.shake = Math.max(0, this.shake - delta * 1.7);
    if (this.shake > 0 && !this.calm) {
      this.camera.rotateZ((Math.random() - 0.5) * this.shake * 0.035);
      this.camera.rotateX((Math.random() - 0.5) * this.shake * 0.035);
    }
    this.camera.updateMatrixWorld();
  }

  /** While driving, an arrow at the edge shows where the ball is when it is out of view. */
  private pointToBall(): void {
    const { arrow } = this.options;
    const local = this.ball.position.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const screen = this.ball.position.clone().project(this.camera);
    const visible = local.z < 0 && Math.abs(screen.x) < 0.95 && Math.abs(screen.y) < 0.95;
    if (this.hud.seat === null || visible) {
      arrow.style.opacity = '0';
      return;
    }
    const angle = Math.atan2(local.x, -local.z);
    const x = Math.max(-1, Math.min(1, Math.sin(angle) * 1.4)) * 42;
    const y = Math.cos(angle) < 0 ? 24 : -4;
    arrow.style.opacity = '1';
    arrow.style.left = `${50 + x}%`;
    arrow.style.top = `${50 + y}%`;
    arrow.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
  }
}
