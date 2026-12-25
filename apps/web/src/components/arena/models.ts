import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARENA, ARENA_PADS, type ArenaTeam } from '@botparty/shared/arena';

export const TEAM_COLORS = ['#7c4dff', '#ff8a1f'] as const;
export const TEAM_NAMES = ['Purple', 'Orange'] as const;

export function canvasTexture(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context) draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export const mesh = (
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  shadow = true,
): THREE.Mesh => {
  const item = new THREE.Mesh(geometry, material);
  item.position.set(x, y, z);
  item.castShadow = shadow;
  item.receiveShadow = true;
  return item;
};

function trackTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(64, 64, (context) => {
    context.fillStyle = '#1b1b20';
    context.fillRect(0, 0, 64, 64);
    context.fillStyle = '#3a3a43';
    context.fillRect(6, 0, 26, 64);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A flat loop with round ends. The texture runs along it, so the track can move. */
function trackGeometry(length: number, height: number, width: number): THREE.BufferGeometry {
  const radius = height / 2;
  const straight = length / 2 - radius;
  const outline: Array<[number, number]> = [];
  for (let step = 0; step <= 8; step += 1) {
    const angle = Math.PI / 2 - (step / 8) * Math.PI;
    outline.push([straight + Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  for (let step = 0; step <= 8; step += 1) {
    const angle = -Math.PI / 2 - (step / 8) * Math.PI;
    outline.push([-straight + Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  outline.push(outline[0] as [number, number]);
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  let travelled = 0;
  outline.forEach(([x, y], step) => {
    const before = outline[step - 1];
    if (before) travelled += Math.hypot(x - before[0], y - before[1]);
    positions.push(x, y, -width / 2, x, y, width / 2);
    uvs.push(travelled * 5, 0, travelled * 5, 1);
    if (before) {
      const base = step * 2;
      index.push(base - 2, base, base - 1, base - 1, base, base + 1);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export class RobotModel {
  readonly group = new THREE.Group();
  private readonly tracks: THREE.CanvasTexture[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly head = new THREE.Group();
  private readonly antenna = new THREE.Group();
  private readonly label: THREE.Sprite;
  private labelText = '';
  private labelBot = false;
  readonly bubble = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  private speechTime = 0;
  private sway = 0;
  private swaySpeed = 0;
  private lastSpeed = 0;

  constructor(team: ArenaTeam, number: number) {
    const color = new THREE.Color(TEAM_COLORS[team]);
    const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.2 });
    const dark = new THREE.MeshStandardMaterial({ color: '#25252c', roughness: 0.6, metalness: 0.3 });
    const metal = new THREE.MeshStandardMaterial({ color: '#c9ccd4', roughness: 0.28, metalness: 0.9 });
    const white = new THREE.MeshStandardMaterial({ color: '#f3f1ec', roughness: 0.45 });
    const glow = new THREE.MeshStandardMaterial({ color: '#0c1a20', emissive: '#8ff3ff', emissiveIntensity: 2.6 });

    this.group.add(mesh(new RoundedBoxGeometry(1.75, 0.5, 0.95, 4, 0.14), paint, 0, 0.06, 0));
    this.group.add(mesh(new RoundedBoxGeometry(1.15, 0.2, 0.8, 3, 0.08), white, -0.2, 0.36, 0));
    this.group.add(mesh(new RoundedBoxGeometry(0.22, 0.34, 1.1, 3, 0.08), dark, 0.92, -0.08, 0));

    const plate = new THREE.MeshStandardMaterial({
      roughness: 0.5,
      map: canvasTexture(128, 96, (context) => {
        context.fillStyle = '#f3f1ec';
        context.fillRect(0, 0, 128, 96);
        context.fillStyle = TEAM_COLORS[team];
        context.font = '800 84px sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(String(number), 64, 52);
      }),
    });
    const top = mesh(new THREE.PlaneGeometry(0.6, 0.46), plate, -0.42, 0.465, 0, false);
    top.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
    this.group.add(top);

    const trackShape = trackGeometry(2.1, 0.72, 0.34);
    const sideShape = new THREE.CylinderGeometry(0.27, 0.27, 0.36, 20);
    for (const side of [-1, 1]) {
      const texture = trackTexture();
      this.tracks.push(texture);
      const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85, side: THREE.DoubleSide });
      this.group.add(mesh(trackShape, material, 0, -0.18, side * 0.66));
      for (const x of [-0.69, 0, 0.69]) {
        const wheel = mesh(sideShape, x === 0 ? dark : metal, x, -0.18, side * 0.66);
        wheel.rotation.x = Math.PI / 2;
        this.group.add(wheel);
      }
      const nozzle = mesh(new THREE.CylinderGeometry(0.13, 0.2, 0.34, 16, 1, true), metal, -0.98, 0.16, side * 0.26);
      nozzle.rotation.z = -Math.PI / 2;
      this.group.add(nozzle);
      const flame = mesh(
        new THREE.ConeGeometry(0.17, 1.3, 12, 1, true).translate(0, 0.65, 0),
        new THREE.MeshBasicMaterial({
          color: team === 0 ? '#b99bff' : '#ffc061',
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
        -1.1,
        0.16,
        side * 0.26,
        false,
      );
      flame.rotation.z = Math.PI / 2;
      flame.visible = false;
      this.flames.push(flame);
      this.group.add(flame);
    }

    // The head is a camera that looks for the ball.
    this.head.position.set(0.42, 0.5, 0);
    this.head.add(mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.22, 16), dark, 0, 0.05, 0));
    this.head.add(mesh(new RoundedBoxGeometry(0.5, 0.42, 0.74, 4, 0.13), white, 0, 0.34, 0));
    this.head.add(mesh(new RoundedBoxGeometry(0.1, 0.3, 0.62, 3, 0.05), dark, 0.23, 0.34, 0));
    for (const side of [-1, 1]) {
      const eye = mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 20), glow, 0.285, 0.35, side * 0.16, false);
      eye.rotation.z = Math.PI / 2;
      this.head.add(eye);
    }
    this.group.add(this.head);

    this.antenna.position.set(-0.6, 0.42, 0.3);
    this.antenna.add(mesh(new THREE.CylinderGeometry(0.018, 0.026, 0.95, 8), dark, 0, 0.47, 0));
    this.antenna.add(
      mesh(
        new THREE.SphereGeometry(0.09, 16, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6 }),
        0,
        0.98,
        0,
      ),
    );
    this.group.add(this.antenna);

    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    this.label.scale.set(4.2, 0.79, 1);
    this.label.visible = false;
    this.bubble.renderOrder = 1;
    this.bubble.visible = false;
  }

  /** The label floats above the robot without turning with it, so it lives in the scene. */
  get nameTag(): THREE.Sprite {
    return this.label;
  }

  get named(): boolean {
    return this.labelText !== '';
  }

  /** People stand out, bots stay in the background. */
  setName(name: string, team: ArenaTeam, bot: boolean): void {
    if (name === this.labelText && bot === this.labelBot) return;
    this.labelText = name;
    this.labelBot = bot;
    this.label.scale.set(4.2, 0.79, 1).multiplyScalar(bot ? 0.72 : 1);
    this.label.visible = name !== '';
    if (!name) return;
    this.label.material.map?.dispose();
    this.label.material.map = canvasTexture(512, 96, (context) => {
      context.font = '700 52px Figtree, sans-serif';
      const width = Math.min(500, context.measureText(name).width + 76);
      context.fillStyle = bot ? 'rgba(18, 17, 24, 0.5)' : 'rgba(18, 17, 24, 0.85)';
      context.beginPath();
      context.roundRect(256 - width / 2, 8, width, 80, 18);
      context.fill();
      context.fillStyle = TEAM_COLORS[team];
      context.beginPath();
      context.roundRect(256 - width / 2 + 16, 28, 12, 40, 6);
      context.fill();
      context.fillStyle = bot ? 'rgba(255, 255, 255, 0.75)' : '#ffffff';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      // A long name becomes narrower instead of being cut off.
      context.fillText(name, 264, 51, 424);
    });
    this.label.material.needsUpdate = true;
  }

  /** A speech bubble for a few seconds. */
  say(text: string): void {
    this.speechTime = 3.5;
    this.bubble.material.map?.dispose();
    this.bubble.material.map = canvasTexture(512, 128, (context) => {
      context.font = '800 60px Figtree, sans-serif';
      const width = Math.min(500, context.measureText(text).width + 72);
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.roundRect(256 - width / 2, 4, width, 92, 30);
      context.moveTo(236, 94);
      context.lineTo(256, 124);
      context.lineTo(276, 94);
      context.fill();
      context.fillStyle = '#15131d';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, 256, 53, 440);
    });
    this.bubble.material.needsUpdate = true;
  }

  /** Close to the camera a bubble would cover everything. */
  fitBubble(camera: THREE.Vector3): void {
    const size = Math.min(1, this.bubble.position.distanceTo(camera) / 18);
    this.bubble.scale.set(5.2 * size, 1.3 * size, 1);
  }

  update(delta: number, speed: number, turn: number, boosting: boolean, ball: THREE.Vector3): void {
    this.tracks.forEach((texture, index) => {
      texture.offset.x -= (speed + (index === 0 ? turn : -turn) * 0.66) * delta * 5;
    });
    for (const flame of this.flames) {
      flame.visible = boosting;
      const size = 0.75 + Math.random() * 0.5;
      flame.scale.set(1, size, 1);
    }
    const local = this.group.worldToLocal(ball.clone());
    const wanted = Math.max(-1.5, Math.min(1.5, Math.atan2(-local.z, local.x)));
    this.head.rotation.y += (wanted - this.head.rotation.y) * Math.min(1, delta * 9);
    if (delta > 0) {
      const acceleration = Math.max(-60, Math.min(60, (speed - this.lastSpeed) / delta));
      this.lastSpeed = speed;
      this.swaySpeed += (acceleration * 0.9 - this.sway * 220 - this.swaySpeed * 7) * delta;
      this.sway = Math.max(-0.7, Math.min(0.7, this.sway + this.swaySpeed * delta));
      this.antenna.rotation.z = this.sway;
    }
    this.label.position.copy(this.group.position);
    this.label.position.y += 1.3 + 1.5 * this.group.scale.y;
    this.speechTime = Math.max(0, this.speechTime - delta);
    this.bubble.visible = this.speechTime > 0 && this.group.visible;
    this.bubble.position.copy(this.label.position);
    this.bubble.position.y += this.named ? 1.15 : 0.2;
  }
}

/** A classic football, painted pixel by pixel from the corners and faces of an icosahedron. */
export function ballModel(): THREE.Mesh {
  const golden = (1 + Math.sqrt(5)) / 2;
  const corners: THREE.Vector3[] = [];
  for (const a of [-1, 1]) {
    for (const b of [-golden, golden]) {
      corners.push(new THREE.Vector3(0, a, b), new THREE.Vector3(a, b, 0), new THREE.Vector3(b, 0, a));
    }
  }
  corners.forEach((corner) => corner.normalize());
  const faces: THREE.Vector3[] = [];
  corners.forEach((a, i) =>
    corners.slice(i + 1).forEach((b, j) =>
      corners.slice(i + j + 2).forEach((c) => {
        if (a.dot(b) > 0.4 && b.dot(c) > 0.4 && a.dot(c) > 0.4) {
          faces.push(a.clone().add(b).add(c).normalize());
        }
      }),
    ),
  );
  const width = 768;
  const height = 384;
  const map = canvasTexture(width, height, (context) => {
    const image = context.createImageData(width, height);
    const point = new THREE.Vector3();
    const highest = (list: THREE.Vector3[]) => {
      let first = -1;
      let second = -1;
      for (const entry of list) {
        const value = entry.dot(point);
        if (value > first) {
          second = first;
          first = value;
        } else if (value > second) second = value;
      }
      return [first, second] as const;
    };
    for (let y = 0; y < height; y += 1) {
      const theta = (y / height) * Math.PI;
      for (let x = 0; x < width; x += 1) {
        const phi = (x / width) * Math.PI * 2;
        point.set(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
        const [corner] = highest(corners);
        const [face, next] = highest(faces);
        const patch = corner > 0.945;
        const seam = !patch && face - next < 0.014;
        const color = patch ? [44, 40, 62] : seam ? [120, 116, 134] : [246, 244, 238];
        image.data.set([...color, 255], (y * width + x) * 4);
      }
    }
    context.putImageData(image, 0, 0);
  });
  return mesh(
    new THREE.SphereGeometry(ARENA.ballRadius, 48, 32),
    new THREE.MeshPhysicalMaterial({ map, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  );
}

/** Glowing batteries that refill the boost. */
export class BoostPads {
  readonly group = new THREE.Group();
  private readonly cells: THREE.Group[] = [];

  constructor() {
    const base = new THREE.MeshStandardMaterial({ color: '#2a2a31', roughness: 0.5, metalness: 0.5 });
    const shell = new THREE.MeshStandardMaterial({ color: '#e8fbe9', emissive: '#48ff8e', emissiveIntensity: 1.5, roughness: 0.4 });
    const cap = new THREE.MeshStandardMaterial({ color: '#d8dae0', metalness: 0.9, roughness: 0.25 });
    for (const [x, z] of ARENA_PADS) {
      const ring = mesh(new THREE.CylinderGeometry(1.45, 1.6, 0.12, 40), base, x, 0.06, z);
      this.group.add(ring);
      const cell = new THREE.Group();
      cell.position.set(x, 1.05, z);
      cell.add(mesh(new THREE.CylinderGeometry(0.34, 0.34, 1, 24), shell));
      cell.add(mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.2, 24), base, 0, -0.45, 0));
      cell.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.16, 16), cap, 0, 0.57, 0));
      this.cells.push(cell);
      this.group.add(cell);
    }
  }

  update(time: number, delta: number, mask: number): void {
    this.cells.forEach((cell, index) => {
      const target = (mask & (1 << index)) !== 0 ? 1 : 0.001;
      cell.scale.setScalar(cell.scale.x + (target - cell.scale.x) * Math.min(1, delta * 12));
      cell.rotation.set(0.25, time * 1.6 + index, 0);
      cell.position.y = 1.05 + Math.sin(time * 2.2 + index) * 0.12;
    });
  }
}
