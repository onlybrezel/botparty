import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARENA } from '@botparty/shared/arena';
import { canvasTexture, mesh, TEAM_COLORS } from './models';

const standard = (color: string, roughness = 0.6, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** The pitch is a cutting mat: grid, scale along the edge and the lines of the field. */
function matTexture(): THREE.CanvasTexture {
  const unit = 32;
  const [width, height] = [78, 50];
  return canvasTexture(width * unit, height * unit, (context) => {
    context.scale(unit, unit);
    context.fillStyle = '#17685c';
    context.fillRect(0, 0, width, height);
    context.translate(width / 2, height / 2);
    // Mown stripes, only just visible.
    context.fillStyle = 'rgba(255,255,255,0.035)';
    for (let x = -32; x < 32; x += 8) context.fillRect(x, -20, 4, 40);
    for (const [step, alpha, size] of [
      [1, 0.09, 0.03],
      [5, 0.22, 0.05],
    ] as const) {
      context.strokeStyle = `rgba(226,240,190,${alpha})`;
      context.lineWidth = size;
      context.beginPath();
      for (let x = -35; x <= 35; x += step) {
        context.moveTo(x, -22.5);
        context.lineTo(x, 22.5);
      }
      for (let z = -22; z <= 22; z += step) {
        context.moveTo(-36.5, z);
        context.lineTo(36.5, z);
      }
      context.stroke();
    }
    context.fillStyle = 'rgba(226,240,190,0.75)';
    context.font = '600 0.9px Figtree, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (let x = -35; x <= 35; x += 5) {
      context.fillText(String(x + 35), x, 23.4);
      context.fillText(String(x + 35), x, -23.4);
    }

    const { halfLength: hx, halfWidth: hz, corner: c, goalHalfWidth: gw } = ARENA;
    context.strokeStyle = 'rgba(247,250,238,0.92)';
    context.lineWidth = 0.26;
    context.beginPath();
    context.moveTo(0, -hz);
    context.lineTo(0, hz);
    context.moveTo(7, 0);
    context.arc(0, 0, 7, 0, Math.PI * 2);
    for (const side of [-1, 1]) {
      context.moveTo(side * hx, -hz + c);
      context.lineTo(side * hx, hz - c);
      context.moveTo(side * hx, -gw - 4);
      context.lineTo(side * (hx - 9), -gw - 4);
      context.lineTo(side * (hx - 9), gw + 4);
      context.lineTo(side * hx, gw + 4);
    }
    context.stroke();
    context.fillStyle = 'rgba(247,250,238,0.92)';
    context.beginPath();
    context.arc(0, 0, 0.5, 0, Math.PI * 2);
    context.fill();
    for (const [side, color] of [
      [-1, TEAM_COLORS[0]],
      [1, TEAM_COLORS[1]],
    ] as const) {
      context.globalAlpha = 0.34;
      context.fillStyle = color;
      context.fillRect(side > 0 ? hx : -hx - 5, -gw, 5, gw * 2);
      context.globalAlpha = 0.12;
      context.fillRect(side > 0 ? hx - 9 : -hx, -gw - 4, 9, gw * 2 + 8);
      context.globalAlpha = 1;
    }
  });
}

function woodTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(1024, 1024, (context) => {
    for (let board = 0; board < 4; board += 1) {
      const tone = 58 + ((board * 37) % 13);
      context.fillStyle = `hsl(27 38% ${tone * 0.52}%)`;
      context.fillRect(0, board * 256, 1024, 256);
      for (let line = 0; line < 60; line += 1) {
        const y = board * 256 + Math.random() * 256;
        context.strokeStyle = `hsla(${22 + Math.random() * 8} 45% ${12 + Math.random() * 22}% / ${0.08 + Math.random() * 0.2})`;
        context.lineWidth = 0.6 + Math.random() * 2.4;
        context.beginPath();
        context.moveTo(0, y);
        context.bezierCurveTo(300, y + Math.random() * 16 - 8, 700, y + Math.random() * 16 - 8, 1024, y);
        context.stroke();
      }
      context.fillStyle = 'rgba(0,0,0,0.45)';
      context.fillRect(0, board * 256, 1024, 3);
    }
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

function netTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(64, 64, (context) => {
    context.strokeStyle = '#ffffff';
    context.lineWidth = 7;
    context.strokeRect(0, 0, 64, 64);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Everything that belongs to the pitch itself. */
export function pitch(light: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const { halfLength: hx, halfWidth: hz, corner: c, goalHalfWidth: gw, goalHeight: gh, goalDepth: gd, rampSize } = ARENA;
  const mat = mesh(new THREE.PlaneGeometry(78, 50), new THREE.MeshStandardMaterial({ map: matTexture(), roughness: 0.82 }), 0, 0, 0, false);
  mat.rotation.x = -Math.PI / 2;
  group.add(mat);

  const glass = new THREE.MeshBasicMaterial({
    color: '#bfe6ff',
    transparent: true,
    opacity: 0.045,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const slope = new THREE.MeshLambertMaterial({
    color: '#d5ecec',
    transparent: true,
    opacity: 0.26,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const rail = standard('#aeb3bf', 0.55, 0.6);
  const height = 7;
  const corners: Array<[number, number]> = [
    [hx, gw],
    [hx, hz - c],
    [hx - c, hz],
    [-(hx - c), hz],
    [-hx, hz - c],
    [-hx, gw],
  ];
  const wall = (a: [number, number], b: [number, number], from: number, withRamp: boolean) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const part = new THREE.Group();
    part.position.set((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
    part.rotation.y = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
    part.add(mesh(new THREE.PlaneGeometry(length, height - from), glass, 0, (height + from) / 2, 0, false));
    part.add(mesh(new THREE.BoxGeometry(length + 0.3, 0.3, 0.3), rail, 0, height, 0));
    part.add(mesh(new THREE.BoxGeometry(length + 0.2, 0.14, 0.4), light, 0, height + 0.2, 0, false));
    if (withRamp) {
      part.add(mesh(new THREE.BoxGeometry(length + 0.2, 0.1, 0.1), light, 0, 0.3, 0.05, false));
      part.add(mesh(new THREE.BoxGeometry(length + 0.3, 0.3, 0.3), rail, 0, 0.12, 0.2));
      const taper = (z: number) => (Math.abs(z) < gw + 1 ? rampSize * 1.6 : 0);
      const half = length / 2;
      const shape = new THREE.BufferGeometry();
      const corners3d = [-half, 0, -rampSize, half, 0, -rampSize, half - taper(b[1]), rampSize, 0, -half + taper(a[1]), rampSize, 0];
      shape.setAttribute('position', new THREE.Float32BufferAttribute(corners3d, 3));
      shape.setIndex([0, 2, 1, 0, 3, 2]);
      shape.computeVertexNormals();
      const incline = mesh(shape, slope, 0, 0, 0, false);
      part.add(incline);
    }
    group.add(part);
  };
  for (const turn of [1, -1]) {
    for (let index = 1; index < corners.length; index += 1) {
      const [a, b] = [corners[index] as [number, number], corners[index - 1] as [number, number]];
      wall([a[0] * turn, a[1] * turn], [b[0] * turn, b[1] * turn], 0, true);
    }
    for (const [x, z] of corners) {
      group.add(mesh(new RoundedBoxGeometry(0.45, height + 0.2, 0.45, 2, 0.08), rail, x * turn, height / 2, z * turn));
    }
    wall([hx * turn, -gw], [hx * turn, gw], gh, false);
  }

  for (const [side, color] of [
    [-1, TEAM_COLORS[0]],
    [1, TEAM_COLORS[1]],
  ] as const) {
    const frame = new THREE.MeshStandardMaterial({ color, roughness: 0.35, emissive: color, emissiveIntensity: 0.55 });
    const post = new THREE.CylinderGeometry(0.34, 0.34, gh, 20);
    for (const z of [-gw, gw]) group.add(mesh(post, frame, side * hx, gh / 2, z));
    const bar = mesh(new THREE.CapsuleGeometry(0.34, gw * 2, 8, 20), frame, side * hx, gh, 0);
    bar.rotation.x = Math.PI / 2;
    group.add(bar);
    const net = (width: number, tall: number) => {
      const map = netTexture();
      map.repeat.set(width / 0.7, tall / 0.7);
      return new THREE.MeshBasicMaterial({
        map,
        alphaMap: map,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
    };
    const back = mesh(new THREE.PlaneGeometry(gw * 2, gh), net(gw * 2, gh), side * (hx + gd), gh / 2, 0, false);
    back.rotation.y = Math.PI / 2;
    group.add(back);
    for (const z of [-gw, gw]) {
      group.add(mesh(new THREE.PlaneGeometry(gd, gh), net(gd, gh), side * (hx + gd / 2), gh / 2, z, false));
    }
    const roof = mesh(new THREE.PlaneGeometry(gd, gw * 2), net(gd, gw * 2), side * (hx + gd / 2), gh, 0, false);
    roof.rotation.x = Math.PI / 2;
    group.add(roof);
    const glow = new THREE.PointLight(color, 90, 22, 1.8);
    glow.position.set(side * (hx + 2.5), 3.4, 0);
    group.add(glow);
  }
  return group;
}

function mug(): THREE.Group {
  const group = new THREE.Group();
  const glaze = new THREE.MeshPhysicalMaterial({ color: '#c9403a', roughness: 0.25, clearcoat: 1 });
  const inner = standard('#f2ead9', 0.4);
  const profile = [
    [0, 0],
    [7.4, 0],
    [8, 0.6],
    [8.2, 17.6],
    [7.9, 18],
    [7.5, 17.6],
    [7.3, 1.4],
    [0, 1.2],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  group.add(mesh(new THREE.LatheGeometry(profile, 56), glaze));
  const handle = mesh(new THREE.TorusGeometry(4.6, 1.15, 16, 40, Math.PI), glaze, 7.6, 9.2, 0);
  handle.rotation.z = -Math.PI / 2;
  group.add(handle);
  const coffee = mesh(new THREE.CircleGeometry(7.35, 40), new THREE.MeshPhysicalMaterial({ color: '#2b1409', roughness: 0.1 }), 0, 15.6, 0);
  coffee.rotation.x = -Math.PI / 2;
  group.add(coffee, mesh(new THREE.CylinderGeometry(7.45, 7.45, 1.6, 48, 1, true), inner, 0, 16.6, 0));
  return group;
}

function duck(): THREE.Group {
  const group = new THREE.Group();
  const yellow = new THREE.MeshPhysicalMaterial({ color: '#ffc91f', roughness: 0.32, clearcoat: 0.6 });
  const orange = standard('#f2701d', 0.4);
  const black = standard('#15131a', 0.2);
  const body = mesh(new THREE.SphereGeometry(6, 40, 28), yellow, 0, 4.6, 0);
  body.scale.set(1.25, 0.82, 1);
  const tail = mesh(new THREE.ConeGeometry(2.6, 5, 24), yellow, -6.6, 7, 0);
  tail.rotation.z = 0.9;
  const beak = mesh(new THREE.SphereGeometry(1.7, 24, 16), orange, 7.6, 11.4, 0);
  beak.scale.set(1.25, 0.42, 1.2);
  group.add(body, tail, mesh(new THREE.SphereGeometry(4.1, 36, 28), yellow, 3.6, 12, 0), beak);
  for (const side of [-1, 1]) {
    group.add(mesh(new THREE.SphereGeometry(0.62, 16, 12), black, 6.6, 13.4, side * 1.75));
    const wing = mesh(new THREE.SphereGeometry(3.3, 24, 18), yellow, -1.2, 5.6, side * 5.2);
    wing.scale.set(1.3, 0.75, 0.45);
    group.add(wing);
  }
  return group;
}

/** A single-board computer, lying flat. */
function board(): THREE.Group {
  const group = new THREE.Group();
  const top = canvasTexture(1024, 672, (context) => {
    context.fillStyle = '#12693c';
    context.fillRect(0, 0, 1024, 672);
    context.strokeStyle = 'rgba(130,220,150,0.32)';
    context.lineWidth = 4;
    for (let line = 0; line < 46; line += 1) {
      let x = Math.random() * 1024;
      let y = Math.random() * 672;
      context.beginPath();
      context.moveTo(x, y);
      for (let step = 0; step < 4; step += 1) {
        if (step % 2 === 0) x += Math.random() * 300 - 150;
        else y += Math.random() * 220 - 110;
        context.lineTo(x, y);
      }
      context.stroke();
    }
    context.fillStyle = '#d8b04c';
    for (let pin = 0; pin < 120; pin += 1) {
      context.beginPath();
      context.arc(Math.random() * 1024, Math.random() * 672, 5, 0, Math.PI * 2);
      context.fill();
    }
  });
  const green = standard('#0f5a33', 0.5);
  const face = new THREE.MeshStandardMaterial({ map: top, roughness: 0.45 });
  group.add(mesh(new THREE.BoxGeometry(34, 0.9, 22), [green, green, face, green, green, green] as unknown as THREE.Material, 0, 1.4, 0));
  const chip = standard('#17171b', 0.35);
  const metal = standard('#ced2da', 0.25, 0.95);
  group.add(mesh(new RoundedBoxGeometry(7, 1.1, 7, 2, 0.15), metal, -4, 2.4, 1));
  group.add(mesh(new RoundedBoxGeometry(5, 0.9, 6, 2, 0.12), chip, 4, 2.3, 1.5));
  for (const z of [-7, 0]) group.add(mesh(new RoundedBoxGeometry(8, 6.4, 6, 2, 0.2), metal, 14.6, 5, z));
  group.add(mesh(new RoundedBoxGeometry(9, 5.6, 6.6, 2, 0.2), metal, 14, 4.6, 7.4));
  group.add(mesh(new THREE.BoxGeometry(21, 1, 2.2), chip, -5, 2.3, -9.2));
  const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 2.6, 0.26), standard('#e2b84a', 0.25, 0.9), 40);
  const place = new THREE.Matrix4();
  for (let index = 0; index < 40; index += 1) {
    pins.setMatrixAt(index, place.makeTranslation(-14.8 + Math.floor(index / 2) * 1.03, 3.6, -9.7 + (index % 2) * 1));
  }
  pins.castShadow = true;
  group.add(pins);
  const led = mesh(new THREE.BoxGeometry(0.9, 0.5, 0.5), new THREE.MeshStandardMaterial({ emissive: '#ff3b30', emissiveIntensity: 5 }), -15.6, 2.1, 6, false);
  group.add(led);
  return group;
}

function screwdriver(): THREE.Group {
  const group = new THREE.Group();
  const grip = new THREE.MeshPhysicalMaterial({ color: '#f0b429', roughness: 0.3, clearcoat: 0.7 });
  const parts = [
    mesh(new THREE.CapsuleGeometry(2.5, 13, 10, 8), grip, -14, 2.6, 0),
    mesh(new THREE.CylinderGeometry(1.5, 2.2, 3, 16), standard('#26262c'), -4.6, 2.6, 0),
    mesh(new THREE.CylinderGeometry(0.62, 0.62, 24, 16), standard('#d4d7de', 0.2, 1), 8, 2.6, 0),
  ];
  for (const part of parts) {
    part.rotation.z = Math.PI / 2;
    group.add(part);
  }
  return group;
}

function books(): THREE.Group {
  const group = new THREE.Group();
  const paper = standard('#efe6d2', 0.9);
  let y = 0;
  for (const [index, [color, tall, turn]] of (
    [
      ['#2f4b7c', 4.4, 0.05],
      ['#b5483a', 3.4, -0.12],
      ['#e0b04a', 5, 0.09],
      ['#3b7a57', 3, -0.04],
    ] as const
  ).entries()) {
    const book = new THREE.Group();
    const cover = standard(color, 0.7);
    book.add(mesh(new RoundedBoxGeometry(30 - index * 1.5, 0.5, 21, 2, 0.1), cover, 0, 0.25, 0));
    book.add(mesh(new RoundedBoxGeometry(30 - index * 1.5, 0.5, 21, 2, 0.1), cover, 0, tall - 0.25, 0));
    book.add(mesh(new THREE.BoxGeometry(28.6 - index * 1.5, tall - 0.9, 19.6), paper, 0, tall / 2, -0.4));
    book.add(mesh(new RoundedBoxGeometry(30 - index * 1.5, tall, 0.6, 2, 0.1), cover, 0, tall / 2, 10.3));
    book.position.y = y;
    book.rotation.y = turn;
    y += tall;
    group.add(book);
  }
  return group;
}

/** The monitor on the bench shows the score. */
export class Monitor {
  readonly group = new THREE.Group();
  private readonly texture: THREE.CanvasTexture;
  private shown = '';

  constructor() {
    const shell = standard('#1d1d22', 0.5, 0.2);
    this.texture = canvasTexture(1024, 512, () => undefined);
    this.group.add(mesh(new RoundedBoxGeometry(58, 31, 2.2, 3, 0.6), shell, 0, 24, 0));
    const screen = new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false });
    this.group.add(mesh(new THREE.PlaneGeometry(55.6, 27.8), screen, 0, 24.4, 1.15, false));
    this.group.add(mesh(new THREE.BoxGeometry(6, 12, 1.6), shell, 0, 6, -1.4));
    this.group.add(mesh(new RoundedBoxGeometry(24, 0.9, 14, 3, 0.3), shell, 0, 0.45, 0));
  }

  show(score: readonly [number, number], clock: string, line: string): void {
    const key = `${score.join()}|${clock}|${line}`;
    if (key === this.shown) return;
    this.shown = key;
    const context = (this.texture.image as HTMLCanvasElement).getContext('2d');
    if (!context) return;
    context.fillStyle = '#15131d';
    context.fillRect(0, 0, 1024, 512);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    score.forEach((value, team) => {
      const x = team === 0 ? 0 : 664;
      context.fillStyle = TEAM_COLORS[team] as string;
      context.fillRect(x, 0, 360, 380);
      context.fillStyle = '#ffffff';
      context.font = '800 300px Figtree, sans-serif';
      context.fillText(String(value), x + 180, 206);
    });
    context.font = '700 118px Figtree, sans-serif';
    context.fillText(clock, 512, 200);
    context.font = '600 62px Figtree, sans-serif';
    context.fillStyle = '#d9d6e6';
    context.fillText(line, 512, 448, 980);
    this.texture.needsUpdate = true;
  }
}

/** The bench around the pitch, everything far larger than the robots. */
export function workshop(): { group: THREE.Group; monitor: Monitor } {
  const group = new THREE.Group();
  const bench = mesh(new THREE.PlaneGeometry(420, 260), new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.62 }), 0, -0.25, -10, false);
  bench.rotation.x = -Math.PI / 2;
  group.add(bench);

  const wall = mesh(new THREE.PlaneGeometry(700, 260), standard('#2d2a3d', 0.95), 0, 100, -125, false);
  group.add(wall);

  const monitor = new Monitor();
  monitor.group.position.set(6, -4, -78);
  const put = (item: THREE.Object3D, x: number, z: number, turn: number, size = 1) => {
    item.position.set(x, 0, z);
    item.rotation.y = turn;
    item.scale.setScalar(size);
    group.add(item);
  };
  group.add(monitor.group);
  put(mug(), 60, -36, -0.7, 1.05);
  put(duck(), -55, -36, -0.65, 1.25);
  put(books(), -66, -68, 0.35, 1.3);
  put(board(), 66, 9, -1.35);
  put(screwdriver(), -60, 14, 1.25);

  // Pencil, resting in front of the pitch.
  const pencil = new THREE.Group();
  const lead = [
    mesh(new THREE.CylinderGeometry(1.1, 1.1, 40, 6), standard('#6e44d8', 0.4)),
    mesh(new THREE.ConeGeometry(1.1, 3.4, 6), standard('#e6c08c', 0.8), 0, 21.7, 0),
    mesh(new THREE.ConeGeometry(0.36, 1.1, 6), standard('#222226'), 0, 22.9, 0),
    mesh(new THREE.CylinderGeometry(1.15, 1.15, 2, 12), standard('#cfd2d8', 0.3, 0.9), 0, -21, 0),
    mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.8, 12), standard('#ef8f98', 0.9), 0, -22.8, 0),
  ];
  pencil.add(...lead);
  pencil.rotation.set(0, 0.12, Math.PI / 2 + 0.001);
  pencil.position.set(-12, 1, 36);
  group.add(pencil);

  // Loose nuts and screws.
  const nut = new THREE.ExtrudeGeometry(
    (() => {
      const shape = new THREE.Shape();
      for (let step = 0; step < 6; step += 1) {
        const angle = (step / 6) * Math.PI * 2;
        if (step === 0) shape.moveTo(Math.cos(angle) * 1.8, Math.sin(angle) * 1.8);
        else shape.lineTo(Math.cos(angle) * 1.8, Math.sin(angle) * 1.8);
      }
      shape.closePath();
      shape.holes.push(new THREE.Path().absarc(0, 0, 0.95, 0, Math.PI * 2, true));
      return shape;
    })(),
    { depth: 1.1, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 2 },
  ).rotateX(-Math.PI / 2);
  const brass = standard('#d8a94a', 0.28, 0.9);
  const steel = standard('#c2c6ce', 0.28, 0.95);
  for (const [index, [x, z]] of (
    [
      [22, 34],
      [27, 36],
      [24.5, 39],
      [-48, 32],
      [50, -22],
      [-36, -36],
      [35, -39],
      [38, -35],
    ] as const
  ).entries()) {
    const item = mesh(nut, index % 3 === 0 ? brass : steel, x, 0, z);
    item.rotation.y = index * 1.3;
    group.add(item);
  }

  // Lights of the room in the background, out of focus.
  const spot = canvasTexture(64, 64, (context) => {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
    gradient.addColorStop(0.75, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
  });
  for (let index = 0; index < 26; index += 1) {
    const light = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: spot,
        color: ['#ffb35c', '#ffd9a0', '#9d7bff', '#ff8f6b'][index % 4] as string,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    );
    light.position.set(-170 + index * 13.6, 74 + Math.sin(index * 0.85) * 9, -118);
    light.scale.setScalar(5 + (index % 3) * 1.6);
    group.add(light);
  }
  return { group, monitor };
}
