import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARENA, ArenaMode, arenaTeamOf, type ArenaModeValue, type ArenaTeam } from '@botparty/shared/arena';
import { mesh, TEAM_COLORS } from './models';

export const MODE_COLORS: Record<ArenaModeValue, string> = {
  [ArenaMode.Normal]: '#ffffff',
  [ArenaMode.LowGravity]: '#45b4ff',
  [ArenaMode.TwoBalls]: '#ffe04a',
  [ArenaMode.BigBall]: '#ff5fa8',
};

const paint = (color: string, roughness = 0.5, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

const additive = {
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
} as const;

/** The light strips around the pitch: team colours, special rounds and goals run through them. */
export class LightStrips {
  readonly material: THREE.ShaderMaterial;
  private goalAge = 99;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        left: { value: new THREE.Color(TEAM_COLORS[0]) },
        right: { value: new THREE.Color(TEAM_COLORS[1]) },
        mode: { value: new THREE.Color('#ffffff') },
        modeMix: { value: 0 },
        goal: { value: new THREE.Color('#ffffff') },
        goalX: { value: 0 },
        goalAge: { value: 99 },
      },
      vertexShader: `
        varying vec3 at;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          at = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        uniform float time, modeMix, goalX, goalAge;
        uniform vec3 left, right, mode, goal;
        varying vec3 at;
        void main() {
          vec3 color = mix(left, right, smoothstep(-5.0, 5.0, at.x));
          float chase = pow(0.5 + 0.5 * sin((abs(at.x) + abs(at.z)) * 0.45 - time * 3.2), 6.0);
          color = mix(color, mode, modeMix * (0.55 + 0.45 * sin(at.x * 0.35 + time * 4.0)));
          float power = 1.5 + chase * 2.2;
          float front = abs(at.x - goalX) - goalAge * 46.0;
          float wave = goalAge < 4.0 ? smoothstep(6.0, 0.0, front) * (0.5 + 0.5 * sin(at.x * 0.8 + goalAge * 26.0)) : 0.0;
          color = mix(color, goal, goalAge < 4.0 ? step(front, 0.0) : 0.0);
          gl_FragColor = vec4(color * (power + wave * 2.0 * (1.0 - goalAge / 4.0)), 1.0);
          #include <colorspace_fragment>
        }`,
    });
  }

  goal(team: ArenaTeam): void {
    this.goalAge = 0;
    (this.material.uniforms['goal']!.value as THREE.Color).set(TEAM_COLORS[team]);
    this.material.uniforms['goalX']!.value = team === 0 ? ARENA.halfLength : -ARENA.halfLength;
  }

  update(time: number, delta: number, mode: ArenaModeValue): void {
    const { uniforms } = this.material;
    this.goalAge += delta;
    uniforms['time']!.value = time;
    uniforms['goalAge']!.value = this.goalAge;
    const wanted = mode === ArenaMode.Normal ? 0 : 1;
    if (wanted) (uniforms['mode']!.value as THREE.Color).set(MODE_COLORS[mode]);
    uniforms['modeMix']!.value += (wanted - uniforms['modeMix']!.value) * Math.min(1, delta * 3);
  }
}

/** A thin curtain of light in the goal mouth that lights up when a ball comes near. */
export class GoalCurtains {
  readonly group = new THREE.Group();
  private readonly materials: THREE.ShaderMaterial[] = [];

  constructor() {
    const { goalHalfWidth: gw, goalHeight: gh, halfLength: hx } = ARENA;
    for (const [side, color] of [
      [-1, TEAM_COLORS[0]],
      [1, TEAM_COLORS[1]],
    ] as const) {
      const material = new THREE.ShaderMaterial({
        ...additive,
        uniforms: { time: { value: 0 }, color: { value: new THREE.Color(color) }, ball: { value: new THREE.Vector3(0, 0, 99) } },
        vertexShader: `
          varying vec3 at;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            at = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: `
          uniform float time;
          uniform vec3 color, ball;
          varying vec3 at;
          float hex(vec2 p) {
            p = abs(p);
            return max(dot(p, vec2(0.5, 0.8660254)), p.x);
          }
          void main() {
            vec2 p = at.zy * 1.15;
            vec2 r = vec2(1.0, 1.7320508);
            vec2 a = mod(p, r) - r * 0.5;
            vec2 b = mod(p - r * 0.5, r) - r * 0.5;
            float cell = hex(dot(a, a) < dot(b, b) ? a : b);
            float line = smoothstep(0.42, 0.5, cell);
            float gap = distance(at, ball);
            float near = smoothstep(13.0, 1.5, gap);
            float ring = near * (0.5 + 0.5 * sin(gap * 3.0 - time * 14.0));
            float scan = pow(0.5 + 0.5 * sin(at.y * 1.4 - time * 1.8), 8.0);
            float power = line * (0.10 + near * 1.1 + scan * 0.22) + 0.025 + ring * 0.16;
            gl_FragColor = vec4(color * power * 1.5, 1.0);
            #include <colorspace_fragment>
          }`,
      });
      this.materials.push(material);
      const curtain = new THREE.Mesh(new THREE.PlaneGeometry(gw * 2, gh), material);
      curtain.position.set(side * (hx + 0.1), gh / 2, 0);
      curtain.rotation.y = Math.PI / 2;
      this.group.add(curtain);
    }
  }

  update(time: number, balls: readonly THREE.Vector3[]): void {
    this.materials.forEach((material, index) => {
      const x = (index === 0 ? -1 : 1) * ARENA.halfLength;
      const nearest = balls.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
      material.uniforms['time']!.value = time;
      (material.uniforms['ball']!.value as THREE.Vector3).copy(nearest);
    });
  }
}

/** Rows of small robots on toy bricks. They hop, and go wild when their team scores. */
export class Crowd {
  readonly group = new THREE.Group();
  private readonly parts: THREE.InstancedMesh[];
  private readonly seats: Array<{ at: THREE.Vector3; team: ArenaTeam; pace: number; phase: number; turn: number }> = [];
  private readonly joy: [number, number] = [0, 0];
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly size = new THREE.Vector3();

  constructor(small: boolean) {
    const rows = small ? 2 : 4;
    const studs: THREE.Vector3[] = [];
    for (let row = 0; row < rows; row += 1) {
      const height = 2.4 + row * 2.4;
      const z = -34.5 - row * 3.6;
      for (const team of [0, 1] as const) {
        const side = team === 0 ? -1 : 1;
        const brick = mesh(
          new RoundedBoxGeometry(29, height, 3.5, 2, 0.14),
          new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(TEAM_COLORS[team]).multiplyScalar(row % 2 ? 0.62 : 0.8),
            roughness: 0.35,
            clearcoat: 0.5,
          }),
          side * 14.7,
          height / 2 - 0.2,
          z,
        );
        this.group.add(brick);
        for (let index = 0; index < 15; index += 1) {
          const x = side * (1.4 + index * 1.9);
          studs.push(new THREE.Vector3(x, height - 0.1, z + 1.1));
          this.seats.push({
            at: new THREE.Vector3(x + (Math.random() - 0.5) * 0.3, height - 0.2, z - 0.25),
            team,
            pace: 5 + Math.random() * 3,
            phase: Math.random() * 6,
            turn: (Math.random() - 0.5) * 0.5 - x * 0.012,
          });
        }
      }
    }
    const knobs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 0.36, 14), paint('#ffffff', 0.4), studs.length);
    studs.forEach((at, index) => {
      knobs.setMatrixAt(index, this.matrix.makeTranslation(at.x, at.y, at.z));
      knobs.setColorAt(index, new THREE.Color(TEAM_COLORS[at.x < 0 ? 0 : 1]).multiplyScalar(0.8));
    });
    this.group.add(knobs);

    const body = new RoundedBoxGeometry(1.15, 1.1, 0.9, 2, 0.24).translate(0, 0.6, 0);
    const head = new RoundedBoxGeometry(1, 0.8, 0.85, 2, 0.24).translate(0, 1.62, 0);
    const face = new RoundedBoxGeometry(0.78, 0.42, 0.1, 2, 0.05).translate(0, 1.64, 0.42);
    const eyes = new THREE.PlaneGeometry(0.5, 0.13).translate(0, 1.66, 0.48);
    this.parts = (
      [
        [body, paint('#ffffff', 0.45)],
        [head, paint('#f1eee6', 0.5)],
        [face, paint('#1c1a26', 0.25)],
        [eyes, new THREE.MeshBasicMaterial({ color: new THREE.Color('#8ff3ff').multiplyScalar(1.6), toneMapped: false })],
      ] as Array<[THREE.BufferGeometry, THREE.Material]>
    ).map(([geometry, material]) => {
      const part = new THREE.InstancedMesh(geometry, material, this.seats.length);
      part.frustumCulled = false;
      part.castShadow = !small;
      this.group.add(part);
      return part;
    });
    this.seats.forEach((seat, index) => {
      const shade = 0.75 + Math.random() * 0.45;
      this.parts[0]!.setColorAt(index, new THREE.Color(TEAM_COLORS[seat.team]).multiplyScalar(shade));
    });
  }

  cheer(team: ArenaTeam, joy: number): void {
    this.joy[team] = Math.max(this.joy[team], joy);
  }

  update(time: number, delta: number, calm: boolean): void {
    this.joy[0] = Math.max(0, this.joy[0] - delta * 0.28);
    this.joy[1] = Math.max(0, this.joy[1] - delta * 0.28);
    this.seats.forEach((seat, index) => {
      const joy = calm ? 0 : Math.min(1, this.joy[seat.team]);
      const beat = Math.abs(Math.sin(time * seat.pace * (0.35 + joy * 0.9) + seat.phase));
      const hop = beat * (calm ? 0 : 0.12 + joy * 1.7);
      const squash = 1 + (beat - 0.5) * (0.05 + joy * 0.16);
      this.rotation.setFromAxisAngle(this.up, seat.turn + Math.sin(time * 1.3 + seat.phase) * (0.1 + joy * 0.5));
      this.size.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      this.matrix.compose(new THREE.Vector3(seat.at.x, seat.at.y + hop, seat.at.z), this.rotation, this.size);
      for (const part of this.parts) part.setMatrixAt(index, this.matrix);
    });
    for (const part of this.parts) part.instanceMatrix.needsUpdate = true;
  }
}

/** A toy train that goes round the pitch. */
export class Train {
  readonly group = new THREE.Group();
  readonly chimney = new THREE.Vector3();
  private readonly path: THREE.CatmullRomCurve3;
  private readonly cars: THREE.Group[] = [];
  private readonly wheels: THREE.Mesh[] = [];
  private travelled = 0.1;
  private readonly length: number;

  constructor() {
    const [w, d, r] = [43, 28.6, 9];
    const points: THREE.Vector3[] = [];
    for (const [sx, sz, from] of [
      [1, 1, 0],
      [-1, 1, 1],
      [-1, -1, 2],
      [1, -1, 3],
    ] as const) {
      for (let step = 0; step <= 6; step += 1) {
        const angle = ((from + step / 6) * Math.PI) / 2;
        points.push(new THREE.Vector3(sx * (w - r) + Math.cos(angle) * r, 0, sz * (d - r) + Math.sin(angle) * r));
      }
      const next = [[-1, 1], [-1, -1], [1, -1], [1, 1]][from] as [number, number];
      const last = points.at(-1) as THREE.Vector3;
      const angle = ((from + 1) * Math.PI) / 2;
      const target = new THREE.Vector3(next[0] * (w - r) + Math.cos(angle) * r, 0, next[1] * (d - r) + Math.sin(angle) * r);
      for (let step = 1; step < 6; step += 1) points.push(last.clone().lerp(target, step / 6));
    }
    this.path = new THREE.CatmullRomCurve3(points, true, 'centripetal');
    this.path.arcLengthDivisions = 600;
    this.length = this.path.getLength();

    const steel = paint('#b9bec9', 0.3, 0.9);
    for (const side of [-0.85, 0.85]) {
      const rail = this.path.getSpacedPoints(220).slice(0, -1).map((point, index) => {
        const ahead = this.path.getTangentAt(index / 220);
        return new THREE.Vector3(point.x - ahead.z * side, 0.2, point.z + ahead.x * side);
      });
      this.group.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail, true), 420, 0.13, 6, true), steel));
    }
    const count = 150;
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.16, 2.6), paint('#5a3a22', 0.85), count);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    for (let index = 0; index < count; index += 1) {
      const at = this.path.getPointAt(index / count);
      const ahead = this.path.getTangentAt(index / count);
      turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-ahead.z, ahead.x));
      sleepers.setMatrixAt(index, matrix.compose(new THREE.Vector3(at.x, -0.1, at.z), turn, new THREE.Vector3(1, 1, 1)));
    }
    sleepers.receiveShadow = true;
    this.group.add(sleepers, this.engine());
    for (const color of ['#2f9e8f', '#e0a63a', '#4a74d8']) this.group.add(this.wagon(color));
  }

  update(delta: number): void {
    this.travelled = (this.travelled + (delta * 8.5) / this.length) % 1;
    this.cars.forEach((car, index) => {
      const behind = (index === 0 ? 0 : 5.6 + (index - 1) * 5) / this.length;
      const place = (this.travelled - behind + 1) % 1;
      const at = this.path.getPointAt(place);
      const ahead = this.path.getTangentAt(place);
      car.position.set(at.x, 0.32, at.z);
      car.rotation.y = Math.atan2(-ahead.z, ahead.x);
    });
    for (const wheel of this.wheels) wheel.rotation.y += delta * 14;
    this.cars[0]?.updateMatrixWorld();
    this.cars[0]?.localToWorld(this.chimney.set(1.35, 3.5, 0));
  }

  private car(wheelAt: readonly number[], radius: number): THREE.Group {
    const car = new THREE.Group();
    car.add(mesh(new RoundedBoxGeometry(4.4, 0.4, 1.9, 2, 0.1), paint('#26242e', 0.6), 0, 0.75, 0));
    for (const x of wheelAt) {
      for (const side of [-1, 1]) {
        const wheel = mesh(new THREE.CylinderGeometry(radius, radius, 0.24, 10), paint('#d3423b', 0.4), x, radius, side * 0.98);
        wheel.rotation.x = Math.PI / 2;
        this.wheels.push(wheel);
        car.add(wheel);
      }
    }
    this.cars.push(car);
    return car;
  }

  private engine(): THREE.Group {
    const car = this.car([-1.5, 0, 1.4], 0.55);
    const red = new THREE.MeshPhysicalMaterial({ color: '#d3342e', roughness: 0.28, clearcoat: 0.9 });
    const brass = paint('#e2b345', 0.25, 0.9);
    const boiler = mesh(new THREE.CylinderGeometry(0.82, 0.82, 2.7, 24), red, 0.85, 1.75, 0);
    boiler.rotation.z = Math.PI / 2;
    car.add(boiler, mesh(new RoundedBoxGeometry(1.6, 2.1, 1.9, 2, 0.12), red, -1.3, 1.9, 0));
    car.add(mesh(new RoundedBoxGeometry(2, 0.22, 2.3, 2, 0.1), paint('#26242e'), -1.3, 3.05, 0));
    car.add(mesh(new THREE.CylinderGeometry(0.4, 0.24, 1, 18), paint('#26242e', 0.4), 1.5, 2.85, 0));
    car.add(mesh(new THREE.SphereGeometry(0.36, 18, 12), brass, 0.4, 2.55, 0));
    for (const x of [0.1, 1.9]) {
      const band = mesh(new THREE.TorusGeometry(0.83, 0.05, 8, 28), brass, x, 1.75, 0);
      band.rotation.y = Math.PI / 2;
      car.add(band);
    }
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff0b8').multiplyScalar(2.6), toneMapped: false });
    car.add(mesh(new THREE.SphereGeometry(0.26, 16, 12), lamp, 2.25, 1.95, 0, false));
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd27a').multiplyScalar(1.5), toneMapped: false });
    for (const side of [-1, 1]) car.add(mesh(new THREE.BoxGeometry(0.8, 0.7, 0.04), glow, -1.3, 2.25, side * 0.96, false));
    return car;
  }

  private wagon(color: string): THREE.Group {
    const car = this.car([-1.3, 1.3], 0.45);
    const wood = new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.6 });
    for (const side of [-1, 1]) car.add(mesh(new RoundedBoxGeometry(4.2, 1.1, 0.16, 2, 0.05), wood, 0, 1.45, side * 0.88));
    for (const x of [-2.02, 2.02]) car.add(mesh(new RoundedBoxGeometry(0.16, 1.1, 1.9, 2, 0.05), wood, x, 1.45, 0));
    const load = new THREE.CylinderGeometry(0.48, 0.48, 0.5, 6);
    const metals = [paint('#d8a94a', 0.28, 0.9), paint('#c2c6ce', 0.28, 0.95)];
    for (let index = 0; index < 8; index += 1) {
      const nut = mesh(load, metals[index % 2] as THREE.Material, -1.5 + (index % 4) * 1, 1.75 + (index % 3) * 0.2, index < 4 ? -0.4 : 0.4);
      nut.rotation.set(index * 1.1, index, index * 0.7);
      car.add(nut);
    }
    return car;
  }
}

/** A desk lamp with a visible beam, and dust floating in it. */
export class Atmosphere {
  readonly group = new THREE.Group();
  private readonly dust: THREE.ShaderMaterial;
  private readonly beam: THREE.ShaderMaterial;

  constructor(small: boolean) {
    const enamel = new THREE.MeshPhysicalMaterial({ color: '#2fa39a', roughness: 0.3, clearcoat: 0.8, side: THREE.DoubleSide });
    const steel = paint('#c6cad3', 0.25, 0.95);
    const rod = (from: THREE.Vector3, to: THREE.Vector3, radius: number) => {
      const item = mesh(new THREE.CylinderGeometry(radius, radius, from.distanceTo(to), 14), steel);
      item.position.copy(from).lerp(to, 0.5);
      item.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
      this.group.add(item);
    };
    const [foot, elbow, head] = [new THREE.Vector3(52, 1.5, -66), new THREE.Vector3(66, 40, -62), new THREE.Vector3(37, 50, -40)];
    this.group.add(mesh(new THREE.CylinderGeometry(10, 11, 2.4, 40), enamel, foot.x, 1, foot.z));
    rod(foot, elbow, 0.9);
    rod(elbow, head, 0.8);
    this.group.add(mesh(new THREE.SphereGeometry(2, 20, 14), enamel, elbow.x, elbow.y, elbow.z));
    const aim = new THREE.Vector3(2, 0, 0).sub(head).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), aim);
    const shade = mesh(new THREE.CylinderGeometry(2.6, 9, 10, 40, 1, true), enamel, head.x, head.y, head.z);
    shade.quaternion.copy(turn);
    const bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe9b8').multiplyScalar(2.4), toneMapped: false });
    const light = mesh(new THREE.SphereGeometry(3.2, 24, 18), bulb, head.x, head.y, head.z, false);
    light.position.addScaledVector(aim, 2.5);
    this.group.add(shade, light);

    this.beam = new THREE.ShaderMaterial({
      ...additive,
      uniforms: { time: { value: 0 } },
      vertexShader: `
        varying vec2 at;
        varying vec3 normalTo, view;
        void main() {
          at = uv;
          vec4 seen = modelViewMatrix * vec4(position, 1.0);
          normalTo = normalize(normalMatrix * normal);
          view = normalize(-seen.xyz);
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: `
        varying vec2 at;
        varying vec3 normalTo, view;
        void main() {
          float edge = pow(abs(dot(normalize(normalTo), normalize(view))), 2.2);
          float fade = pow(at.y, 1.6);
          gl_FragColor = vec4(vec3(1.0, 0.84, 0.58) * edge * fade * 0.2, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const reach = 58;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(8.4, 34, reach, 48, 1, true), this.beam);
    cone.position.copy(head).addScaledVector(aim, reach / 2 + 4);
    cone.quaternion.copy(turn);
    this.group.add(cone);

    const count = small ? 120 : 420;
    const places = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      places.set([(Math.random() - 0.5) * 96, Math.random() * 30, (Math.random() - 0.5) * 76 - 6], index * 3);
      seeds[index] = Math.random() * 100;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(places, 3));
    geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    this.dust = new THREE.ShaderMaterial({
      ...additive,
      uniforms: { time: { value: 0 }, rise: { value: 0 }, color: { value: new THREE.Color('#ffe2b0') } },
      vertexShader: `
        attribute float seed;
        uniform float time, rise;
        varying float glow;
        void main() {
          vec3 p = position;
          p.x += sin(time * 0.13 + seed) * 3.0;
          p.y = mod(p.y + time * 0.12 + rise + sin(time * 0.2 + seed * 2.0), 30.0);
          p.z += cos(time * 0.11 + seed * 1.7) * 3.0;
          vec4 seen = modelViewMatrix * vec4(p, 1.0);
          glow = (0.4 + 0.6 * sin(time * 0.9 + seed * 5.0)) * smoothstep(1.0, 7.0, -seen.z);
          gl_PointSize = clamp(110.0 / -seen.z, 1.0, 9.0);
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: `
        uniform vec3 color;
        varying float glow;
        void main() {
          float round = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
          gl_FragColor = vec4(color * round * max(0.0, glow) * 0.5, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const dust = new THREE.Points(geometry, this.dust);
    dust.frustumCulled = false;
    this.group.add(dust);
  }

  update(time: number, delta: number, mode: ArenaModeValue): void {
    this.dust.uniforms['time']!.value = time;
    if (mode === ArenaMode.LowGravity) this.dust.uniforms['rise']!.value += delta * 5;
    const wanted = new THREE.Color(mode === ArenaMode.Normal ? '#ffe2b0' : MODE_COLORS[mode]);
    (this.dust.uniforms['color']!.value as THREE.Color).lerp(wanted, Math.min(1, delta * 2));
  }
}

/** Shells and rings of light that spread from goals, wrecks and power-ups. */
export class Blasts {
  readonly group = new THREE.Group();
  private readonly light = new THREE.PointLight('#ffffff', 0, 60, 1.6);
  private readonly waves: Array<{ shell: THREE.Mesh; ring: THREE.Mesh; material: THREE.ShaderMaterial; age: number; span: number; size: number }> = [];
  private next = 0;
  private power = 0;

  constructor() {
    const shell = new THREE.SphereGeometry(1, 40, 28);
    const ring = new THREE.RingGeometry(0.82, 1, 72).rotateX(-Math.PI / 2);
    for (let index = 0; index < 6; index += 1) {
      const material = new THREE.ShaderMaterial({
        ...additive,
        uniforms: { color: { value: new THREE.Color() }, left: { value: 0 } },
        vertexShader: `
          varying vec3 normalTo, view;
          void main() {
            vec4 seen = modelViewMatrix * vec4(position, 1.0);
            normalTo = normalize(normalMatrix * normal);
            view = normalize(-seen.xyz);
            gl_Position = projectionMatrix * seen;
          }`,
        fragmentShader: `
          uniform vec3 color;
          uniform float left;
          varying vec3 normalTo, view;
          void main() {
            float rim = pow(1.0 - abs(dot(normalize(normalTo), normalize(view))), 2.6);
            gl_FragColor = vec4(color * (rim * 1.7 + 0.05) * left * left, 1.0);
            #include <colorspace_fragment>
          }`,
      });
      const flat = new THREE.MeshBasicMaterial({ ...additive, toneMapped: false });
      const wave = { shell: new THREE.Mesh(shell, material), ring: new THREE.Mesh(ring, flat), material, age: 9, span: 1, size: 1 };
      wave.shell.visible = wave.ring.visible = false;
      this.waves.push(wave);
      this.group.add(wave.shell, wave.ring);
    }
    this.light.position.y = 4;
    this.group.add(this.light);
  }

  add(at: THREE.Vector3, color: string, size: number, span = 0.7): void {
    const wave = this.waves[this.next] as (typeof this.waves)[number];
    this.next = (this.next + 1) % this.waves.length;
    Object.assign(wave, { age: 0, span, size });
    wave.shell.position.copy(at);
    wave.ring.position.set(at.x, 0.12, at.z);
    (wave.material.uniforms['color']!.value as THREE.Color).set(color);
    (wave.ring.material as THREE.MeshBasicMaterial).color.set(color);
    this.light.position.set(at.x, Math.max(3, at.y + 1), at.z);
    this.light.color.set(color);
    this.power = size * 60;
  }

  update(delta: number): void {
    this.power *= Math.exp(-delta * 5);
    this.light.intensity = this.power;
    for (const wave of this.waves) {
      wave.age += delta;
      const left = 1 - wave.age / wave.span;
      wave.shell.visible = wave.ring.visible = left > 0;
      if (left <= 0) continue;
      const grown = (1 - left ** 3) * wave.size;
      wave.shell.scale.setScalar(Math.max(0.01, grown));
      wave.ring.scale.setScalar(Math.max(0.01, grown * 1.5));
      wave.material.uniforms['left']!.value = left;
      (wave.ring.material as THREE.MeshBasicMaterial).opacity = left * left * 0.85;
    }
  }
}

/** The pieces a robot falls into, one set for each seat. */
export class Debris {
  readonly group = new THREE.Group();
  private readonly sets: Array<{ pieces: Array<{ item: THREE.Object3D; from: THREE.Vector3; speed: THREE.Vector3; spin: THREE.Vector3; rest: number }>; life: number }>;

  constructor() {
    const dark = paint('#25252c', 0.6, 0.3);
    const metal = paint('#c9ccd4', 0.28, 0.9);
    const white = paint('#f3f1ec', 0.45);
    const eyes = new THREE.MeshBasicMaterial({ color: new THREE.Color('#8ff3ff').multiplyScalar(1.8), toneMapped: false });
    const shapes = {
      hull: new RoundedBoxGeometry(0.85, 0.48, 0.92, 2, 0.12),
      track: new THREE.CapsuleGeometry(0.32, 1.3, 6, 14),
      wheel: new THREE.CylinderGeometry(0.27, 0.27, 0.3, 16),
      head: new RoundedBoxGeometry(0.5, 0.42, 0.74, 3, 0.13),
      eye: new THREE.BoxGeometry(0.05, 0.14, 0.44),
      stick: new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6),
      nozzle: new THREE.CylinderGeometry(0.13, 0.2, 0.34, 12),
    };
    this.sets = Array.from({ length: ARENA.seats }, (_, seat) => {
      const color = new THREE.MeshPhysicalMaterial({ color: TEAM_COLORS[arenaTeamOf(seat)], roughness: 0.32, clearcoat: 0.8 });
      const head = new THREE.Group();
      head.add(mesh(shapes.head, white), mesh(shapes.eye, eyes, 0.26, 0.02, 0, false));
      const list: Array<[THREE.Object3D, number, number, number, number]> = [
        [mesh(shapes.hull, color), 0.45, 0.1, 0, 0.25],
        [mesh(shapes.hull, color), -0.45, 0.1, 0, 0.25],
        [mesh(shapes.track, dark), 0, -0.1, 0.7, 0.32],
        [mesh(shapes.track, dark), 0, -0.1, -0.7, 0.32],
        [head, 0.4, 0.8, 0, 0.22],
        [mesh(shapes.stick, dark), -0.6, 0.9, 0.3, 0.05],
        [mesh(shapes.nozzle, metal), -0.9, 0.2, 0.25, 0.15],
        [mesh(shapes.nozzle, metal), -0.9, 0.2, -0.25, 0.15],
        ...[-0.7, 0, 0.7].flatMap((x): Array<[THREE.Object3D, number, number, number, number]> => [
          [mesh(shapes.wheel, metal), x, -0.1, 0.8, 0.2],
          [mesh(shapes.wheel, metal), x, -0.1, -0.8, 0.2],
        ]),
      ];
      return {
        life: 0,
        pieces: list.map(([item, x, y, z, rest]) => {
          item.visible = false;
          this.group.add(item);
          return { item, from: new THREE.Vector3(x, y, z), speed: new THREE.Vector3(), spin: new THREE.Vector3(), rest };
        }),
      };
    });
  }

  burst(seat: number, at: THREE.Vector3, turn: THREE.Quaternion, push: THREE.Vector3): void {
    const set = this.sets[seat];
    if (!set) return;
    set.life = 2.9;
    for (const piece of set.pieces) {
      piece.item.visible = true;
      piece.item.quaternion.copy(turn);
      piece.item.position.copy(piece.from).applyQuaternion(turn);
      piece.speed.copy(piece.item.position).normalize().multiplyScalar(5 + Math.random() * 7).addScaledVector(push, 0.55);
      piece.speed.y = 5 + Math.random() * 10;
      piece.spin.randomDirection().multiplyScalar(5 + Math.random() * 13);
      piece.item.position.add(at);
    }
  }

  update(delta: number): void {
    const turn = new THREE.Quaternion();
    for (const set of this.sets) {
      if (set.life <= 0) continue;
      set.life -= delta;
      for (const { item, speed, spin, rest } of set.pieces) {
        item.visible = set.life > 0;
        item.scale.setScalar(Math.max(0.001, Math.min(1, set.life * 2.5)));
        speed.y -= 26 * delta;
        item.position.addScaledVector(speed, delta);
        if (item.position.y < rest) {
          item.position.y = rest;
          speed.set(speed.x * 0.65, speed.y < -2 ? -speed.y * 0.42 : 0, speed.z * 0.65);
          spin.multiplyScalar(0.6);
        }
        if (Math.abs(item.position.z) > ARENA.halfWidth) {
          item.position.z = Math.sign(item.position.z) * ARENA.halfWidth;
          speed.z *= -0.5;
        }
        const angle = spin.length() * delta;
        if (angle > 0.0001) item.quaternion.premultiply(turn.setFromAxisAngle(spin.clone().normalize(), angle));
      }
    }
  }
}
