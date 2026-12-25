import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  ARENA,
  ARENA_PHRASES,
  ArenaItem,
  ArenaMode,
  ArenaPhase,
  arenaBallRadius,
  arenaTeamOf,
  type ArenaBody,
  type ArenaItemValue,
  type ArenaModeValue,
  type ArenaPhaseValue,
  type ArenaPlayer,
  type ArenaServerMessage,
} from '@botparty/shared/arena';
import { ArenaConnection, arenaUrl, type ArenaFrame } from './connection';
import { ArenaControls } from './controls';
import { Particles, Trail } from './effects';
import { ballModel, BoostPads, mesh, RobotModel, TEAM_COLORS, TEAM_NAMES } from './models';
import { Crates, ItemRig, ITEM_COLORS } from './items';
import { lensPass } from './lens';
import { whoChanged, type Arrival } from './people';
import { Replay } from './replay';
import { pitch, workshop, type Monitor } from './scenery';
import { ArenaSound } from './sound';
import { Atmosphere, Blasts, Crowd, Debris, GoalCurtains, LightStrips, Train } from './stage';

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
  match: number | null;
  /** The own name, also while watching. */
  you: string;
  member: boolean;
  players: ArenaPlayer[];
  watching: number;
  followBall: boolean;
  item: ArenaItemValue;
  /** The magnet holds the ball, another press shoots it. */
  holding: boolean;
  mode: ArenaModeValue;
  wrecked: boolean;
  replay: boolean;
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
  match: null,
  you: '',
  member: false,
  players: [],
  watching: 0,
  followBall: false,
  item: ArenaItem.None,
  holding: false,
  mode: ArenaMode.Normal,
  wrecked: false,
  replay: false,
};

export type ArenaNotice = Extract<ArenaServerMessage, { t: 'goal' | 'full' | 'idle' }>;
export type ArenaEvent = Extract<ArenaServerMessage, { t: 'wreck' | 'use' | 'say' }> | Arrival;

export const formatClock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface Options {
  canvas: HTMLCanvasElement;
  arrow: HTMLElement;
  muted: boolean;
  /** From an invite link. */
  match: string | null;
  getTicket: () => Promise<string | null>;
  onHud: (hud: ArenaHud) => void;
  onNotice: (notice: ArenaNotice) => void;
  onEvent: (event: ArenaEvent) => void;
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
  private readonly rigs = Array.from({ length: ARENA.seats }, () => new ItemRig());
  private readonly balls = [ballModel(), ballModel()];
  private readonly ballSpeeds = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly replay = new Replay();
  private readonly strips = new LightStrips();
  private readonly curtains = new GoalCurtains();
  private readonly crates = new Crates();
  private readonly blasts = new Blasts();
  private readonly debris = new Debris();
  private readonly train = new Train();
  private readonly crowd: Crowd;
  private readonly atmosphere: Atmosphere;
  private readonly lens = lensPass();
  private readonly wrecked = new Set<number>();
  private pull = 0;
  private steam = 0;
  private readonly markers: THREE.Mesh[] = [];
  private readonly pads = new BoostPads();
  private readonly particles: Particles;
  private readonly trails = [new Trail('#fff2cc'), new Trail('#fff2cc')];
  private readonly ribbons = Array.from({ length: ARENA.seats }, (_, seat) => new Trail(TEAM_COLORS[arenaTeamOf(seat)], 0.5, 18));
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
    this.crowd = new Crowd(small);
    this.atmosphere = new Atmosphere(small);
    this.scene.add(
      room.group,
      pitch(this.strips.material),
      this.pads.group,
      this.crates.group,
      this.curtains.group,
      this.crowd.group,
      this.train.group,
      this.atmosphere.group,
      this.blasts.group,
      this.debris.group,
      ...this.balls,
      ...[...this.trails, ...this.ribbons].map((trail) => trail.mesh),
    );
    this.particles = new Particles(small ? 320 : 900);
    this.scene.add(this.particles.mesh);
    for (const ball of this.balls) {
      const marker = mesh(
        new THREE.RingGeometry(1.15, 1.42, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false }),
        0,
        0.05,
        0,
        false,
      );
      this.markers.push(marker);
      this.scene.add(marker);
      ball.position.y = ARENA.ballRadius;
    }
    (this.balls[1] as THREE.Mesh).visible = false;
    for (let seat = 0; seat < ARENA.seats; seat += 1) {
      const robot = new RobotModel(arenaTeamOf(seat), Math.floor(seat / 2) + 1);
      robot.group.position.set(arenaTeamOf(seat) ? 15 : -15, 0.55, (Math.floor(seat / 2) - 1) * 7);
      robot.group.add((this.rigs[seat] as ItemRig).group);
      this.robots.push(robot);
      this.scene.add(robot.group, robot.nameTag, robot.bubble);
    }

    if (!small) {
      const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, buffer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.5, 1.35));
      if (!this.calm) this.composer.addPass(this.lens);
      this.composer.addPass(new OutputPass());
    }

    this.controls.onCamera = () => this.toggleCamera();
    this.controls.onSay = (phrase) => this.say(phrase);
    this.controls.onHidden = () => {
      if (this.hud.seat !== null) this.connection.releaseInput();
    };
    this.connection = new ArenaConnection(arenaUrl(), options.getTicket, options.match);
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

  say(phrase: number): void {
    if (ARENA_PHRASES[phrase]) this.connection.send({ t: 'say', phrase });
  }

  /** Asks for the own name again. Whoever is playing keeps the robot until the end. */
  accountChanged(): void {
    if (this.hud.seat === null) this.connection.reopen();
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
        this.setHud({
          seat: message.seat,
          match: message.room,
          you: message.you,
          member: message.member,
          players: message.players,
          watching: message.watching,
        });
        this.updateNames();
        break;
      }
      case 'players':
        whoChanged(this.hud.players, message.players).forEach(this.options.onEvent);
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
        this.replay.goal(this.connection.latest?.tick ?? 0, message.team, this.nearGoal(message.team).z);
        this.explodeGoal(message.team);
        this.sound.goal();
        this.options.onNotice(message);
        break;
      }
      case 'wreck': {
        const at = new THREE.Vector3(message.x, message.y, message.z);
        const distance = at.distanceTo(this.camera.position);
        this.sound.wreck(distance);
        this.crowd.cheer(arenaTeamOf(message.by), 0.5);
        if (message.seat === this.hud.seat || message.by === this.hud.seat) this.shake = 0.9;
        this.options.onEvent(message);
        break;
      }
      case 'say':
        this.robots[message.seat]?.say(ARENA_PHRASES[message.phrase] ?? '');
        this.options.onEvent(message);
        break;
      case 'use': {
        const at = this.robots[message.seat]?.group.position ?? new THREE.Vector3();
        const color = ITEM_COLORS[message.item];
        this.blasts.add(at, color, message.item === ArenaItem.Ice ? 16 : 5, 0.8);
        this.particles.burst(at, [color, '#ffffff'], 26, 12);
        this.sound.item(message.item, at.distanceTo(this.camera.position));
        this.options.onEvent(message);
        break;
      }
      default:
        this.options.onNotice(message);
    }
  }

  /** The ball that is deepest in a goal. */
  private nearGoal(team: 0 | 1): THREE.Vector3 {
    const side = team === 0 ? 1 : -1;
    const [first, second] = this.balls as [THREE.Mesh, THREE.Mesh];
    return second.visible && second.position.x * side > first.position.x * side ? second.position : first.position;
  }

  private explodeGoal(team: 0 | 1): void {
    const side = team === 0 ? 1 : -1;
    const at = new THREE.Vector3(side * (ARENA.halfLength + 1), 2.5, this.nearGoal(team).z);
    const color = TEAM_COLORS[team];
    // Close to the goal a full blast would only be a white picture.
    const near = Math.min(1, at.distanceTo(this.camera.position) / 26);
    this.particles.confetti(at, color, 240);
    this.particles.burst(at, ['#ffffff', color, '#ffe28a'], Math.round(110 * near), 34);
    this.blasts.add(at, color, 17 * near, 1);
    if (near === 1) this.blasts.add(at, '#ffffff', 8, 0.5);
    this.strips.goal(team);
    this.crowd.cheer(team, 1.5);
    this.shake = 1;
    this.pull = 1;
  }

  private updateNames(): void {
    for (const player of this.hud.players) {
      const own = player.seat === this.hud.seat;
      this.robots[player.seat]?.setName(own ? '' : player.name, arenaTeamOf(player.seat), player.bot);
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
    const elapsed = Math.max(0.001, (now - this.last) / 1000);
    const delta = Math.min(0.1, elapsed);
    this.last = now;
    this.time += delta;
    this.adaptQuality(delta);

    if (this.hud.seat !== null) this.connection.sendInput(this.controls.read());
    const event = this.replay.update(elapsed, this.connection);
    if (event === 'start' || event === 'end') {
      this.snapCamera = true;
      this.setHud({ replay: event === 'start' });
    }
    const frame = this.replay.frame(this.connection) ?? this.connection.frame();
    const mode = frame?.to.mode ?? ArenaMode.Normal;
    if (frame) this.move(frame, delta);
    if (event === 'goal') this.explodeGoal(this.replay.team);
    this.updateHud();
    this.moveCamera(delta);
    for (const robot of this.robots) robot.fitBubble(this.camera.position);
    this.pads.update(this.time, delta, frame?.to.pads ?? 0);
    this.crates.update(this.time, delta, frame?.to.crates ?? 0);
    this.strips.update(this.time, delta, mode);
    this.curtains.update(this.time, this.balls.filter((ball) => ball.visible).map((ball) => ball.position).concat(this.balls[0]?.position ?? []));
    this.crowd.update(this.time, delta, this.calm);
    this.atmosphere.update(this.time, delta, mode);
    this.moveTrain(delta);
    this.blasts.update(delta);
    this.debris.update(delta);
    this.particles.update(delta);
    this.pointToBall();
    this.pull *= Math.exp(-delta * 3.2);
    if (this.composer) this.composer.render(delta);
    else this.renderer.render(this.scene, this.camera);
  };

  private moveTrain(delta: number): void {
    if (this.calm) {
      if (this.steam === 0) this.train.update(0);
      this.steam = 1;
      return;
    }
    this.train.update(delta);
    this.steam += delta;
    if (this.steam < 0.09) return;
    this.steam = 0;
    this.particles.smoke(this.train.chimney);
  }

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

  private move({ from, to, mix }: ArenaFrame, delta: number): void {
    const radius = arenaBallRadius(to.mode);
    this.balls.forEach((ball, index) => {
      const [marker, trail, speed] = [this.markers[index], this.trails[index], this.ballSpeeds[index]];
      const end = to.balls[index];
      if (!marker || !trail || !speed) return;
      // A ball in the goal has exploded.
      const scored = to.phase === ArenaPhase.Goal && end !== undefined && Math.abs(end.p[0]) > ARENA.halfLength;
      ball.visible = end !== undefined && !scored;
      marker.visible = false;
      if (!end) {
        trail.mesh.visible = false;
        return;
      }
      this.place(ball, from.balls[index] ?? end, end, mix, delta, speed);
      ball.scale.setScalar(radius / ARENA.ballRadius);
      trail.update(ball.position, ball.visible ? Math.max(0, Math.min(1, (speed.length() - 13) / 20)) : 0, this.camera.position);
      const height = Math.max(0, ball.position.y - radius);
      marker.position.set(ball.position.x, 0.05, ball.position.z);
      marker.scale.setScalar((radius / ARENA.ballRadius) * (1 + height * 0.09));
      marker.visible = ball.visible && height > 0.35;
    });
    this.robots.forEach((robot, seat) => {
      const [a, b] = [from.robots[seat], to.robots[seat]];
      const [speed, rig, ribbon] = [this.speeds[seat], this.rigs[seat], this.ribbons[seat]];
      if (!a || !b || !speed || !rig || !ribbon) return;
      const color = TEAM_COLORS[arenaTeamOf(seat)];
      if (b.wrecked !== this.wrecked.has(seat)) {
        if (b.wrecked) {
          this.wrecked.add(seat);
          this.debris.burst(seat, robot.group.position, robot.group.quaternion, speed);
          this.blasts.add(robot.group.position, '#ffb060', 7, 0.6);
          this.particles.burst(robot.group.position, ['#ffb347', '#ffffff', color, '#4b4a55'], 70, 20);
        } else {
          this.wrecked.delete(seat);
          this.blasts.add(new THREE.Vector3(...b.p), color, 4, 0.6);
          robot.group.scale.setScalar(0.05);
        }
      }
      robot.group.visible = !b.wrecked;
      robot.nameTag.visible = !b.wrecked && robot.named;
      const heading = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.group.quaternion);
      this.place(robot.group, a, b, mix, delta, speed);
      const size = b.giant ? ARENA.giantScale : 1;
      robot.group.scale.setScalar(robot.group.scale.x + (size - robot.group.scale.x) * Math.min(1, delta * 11));
      const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.group.quaternion);
      const turn = heading.cross(forward).y / delta;
      robot.group.updateMatrixWorld();
      robot.update(delta, speed.dot(forward), turn, b.boosting, this.nearestBall(robot.group.position));
      rig.update(this.time, delta, b);
      const back = robot.group.localToWorld(new THREE.Vector3(-1.1, 0.15, 0));
      ribbon.update(back, b.wrecked ? 0 : Math.max(0, Math.min(1, (speed.length() - 15) / 8)), this.camera.position);
      if (b.boosting && !b.wrecked && !this.calm) {
        const exhaust = robot.group.localToWorld(new THREE.Vector3(-1.5, 0.15, (Math.random() - 0.5) * 0.7));
        this.particles.exhaust(exhaust, forward, color);
      }
    });
  }

  private nearestBall(at: THREE.Vector3): THREE.Vector3 {
    const [first, second] = this.balls as [THREE.Mesh, THREE.Mesh];
    const other = second.visible && second.position.distanceTo(at) < first.position.distanceTo(at);
    return other || !first.visible ? (second.visible ? second.position : first.position) : first.position;
  }

  private updateHud(): void {
    const latest = this.connection.latest;
    if (!latest) return;
    const seconds = Math.ceil(latest.clock / 10);
    const robot = this.hud.seat === null ? undefined : latest.robots[this.hud.seat];
    const fuel = Math.round(robot?.fuel ?? 0);
    const item = robot?.item ?? ArenaItem.None;
    const holding = robot?.magnet ?? false;
    const wrecked = robot?.wrecked ?? false;
    const { hud } = this;
    if (
      seconds !== hud.seconds ||
      fuel !== hud.fuel ||
      item !== hud.item ||
      holding !== hud.holding ||
      wrecked !== hud.wrecked ||
      latest.mode !== hud.mode ||
      latest.phase !== hud.phase ||
      latest.overtime !== hud.overtime ||
      latest.score[0] !== hud.score[0] ||
      latest.score[1] !== hud.score[1]
    ) {
      if (latest.phase === ArenaPhase.Countdown && seconds !== this.beeped) this.sound.beep(false);
      if (hud.phase === ArenaPhase.Countdown && latest.phase === ArenaPhase.Play) this.sound.beep(true);
      if (item !== ArenaItem.None && hud.item === ArenaItem.None) this.sound.pickup();
      this.beeped = latest.phase === ArenaPhase.Countdown ? seconds : 0;
      const paused = latest.phase === ArenaPhase.Ended ? ARENA.matchSeconds : hud.matchSeconds;
      const running = latest.phase === ArenaPhase.Play || latest.phase === ArenaPhase.Goal;
      const matchSeconds = running ? seconds : paused;
      this.setHud({
        seconds,
        matchSeconds,
        fuel,
        item,
        holding,
        wrecked,
        mode: latest.mode,
        phase: latest.phase,
        overtime: latest.overtime,
        score: latest.score,
      });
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
    const own = hud.seat === null || wrecked || hud.replay ? undefined : this.speeds[hud.seat];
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
    const spectated = this.nearestBall(this.target);
    if (this.replay.running) {
      this.replay.camera(this.nearGoal(this.replay.team), wanted, look);
      field = narrow ? 62 : 46;
      follow = 7;
    } else if (own) {
      const size = own.scale.x;
      const ball = this.nearestBall(own.position);
      const toBall = ball.clone().sub(own.position).setY(0);
      const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(own.quaternion).setY(0).normalize();
      const direction = this.hud.followBall && toBall.length() > 1.5 ? toBall.normalize() : forward;
      wanted.copy(own.position).addScaledVector(direction, -8.2 - (size - 1) * 4);
      wanted.y = own.position.y + 4 + (size - 1) * 2.4;
      look.copy(own.position).addScaledVector(direction, 7);
      look.y = own.position.y + 1.2;
      if (this.hud.followBall) look.y += Math.min(5, ball.y * 0.45);
      wanted.x = Math.max(-ARENA.halfLength - 3, Math.min(ARENA.halfLength + 3, wanted.x));
      wanted.z = Math.max(-ARENA.halfWidth - 4, Math.min(ARENA.halfWidth + 4, wanted.z));
      if (!this.calm) field += Math.max(0, speed - 12) * 0.9;
    } else {
      // Like a television camera at the side of the pitch.
      const drift = this.calm ? 0 : Math.sin(this.time * 0.12) * 7;
      wanted.set(spectated.x * 0.62 + drift, 15.5, narrow ? 36 : 29);
      look.set(spectated.x * 0.72, 0.5, spectated.z * 0.45 - 2);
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
    const rush = own && !this.replay.running ? Math.max(0, Math.min(1, (speed - 17) / 9)) * 0.22 : 0;
    this.lens.uniforms['pull']!.value = rush + this.pull * 0.45;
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
    const own = this.hud.seat === null ? undefined : this.robots[this.hud.seat]?.group.position;
    const ball = this.nearestBall(own ?? this.target);
    const local = ball.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const screen = ball.clone().project(this.camera);
    const visible = local.z < 0 && Math.abs(screen.x) < 0.95 && Math.abs(screen.y) < 0.95;
    if (!own || visible || this.hud.replay || this.hud.wrecked || this.hud.phase === ArenaPhase.Ended) {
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
