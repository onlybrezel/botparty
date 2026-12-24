import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ARENA_CRATES, ArenaItem, type ArenaItemValue, type ArenaRobotState } from '@botparty/shared/arena';
import { canvasTexture, mesh } from './models';

export const ITEM_COLORS: Record<ArenaItemValue, string> = {
  [ArenaItem.None]: '#ffffff',
  [ArenaItem.Magnet]: '#ff5a4f',
  [ArenaItem.Glove]: '#ffb52e',
  [ArenaItem.Ice]: '#6fd8ff',
  [ArenaItem.Giant]: '#7dff8a',
};

const gloss = (color: string, more: THREE.MeshPhysicalMaterialParameters = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, clearcoat: 0.8, ...more });

function magnet(): THREE.Group {
  const group = new THREE.Group();
  const red = gloss('#e5322d');
  const tip = new THREE.MeshStandardMaterial({ color: '#e4e7ee', roughness: 0.2, metalness: 0.9 });
  const bow = mesh(new THREE.TorusGeometry(0.62, 0.21, 14, 30, Math.PI), red);
  bow.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  group.add(bow);
  for (const side of [-1, 1]) {
    for (const [x, material, length] of [
      [0.22, red, 0.46],
      [0.62, tip, 0.34],
    ] as const) {
      const leg = mesh(new THREE.CylinderGeometry(0.21, 0.21, length, 18), material, x, 0, side * 0.62);
      leg.rotation.z = Math.PI / 2;
      group.add(leg);
    }
  }
  return group;
}

function glove(): THREE.Group {
  const group = new THREE.Group();
  const leather = gloss('#e8332c');
  const fist = mesh(new THREE.SphereGeometry(0.72, 28, 20), leather, 0.35, 0, 0);
  fist.scale.set(1.12, 0.92, 1);
  const thumb = mesh(new THREE.CapsuleGeometry(0.24, 0.42, 6, 14), leather, 0.32, 0.36, 0.52);
  thumb.rotation.z = Math.PI / 2.4;
  const cuff = mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.46, 22), gloss('#f7f3ea'), -0.44, 0, 0);
  cuff.rotation.z = Math.PI / 2;
  group.add(fist, thumb, cuff);
  return group;
}

function crystal(): THREE.Group {
  const group = new THREE.Group();
  const ice = gloss('#a6e9ff', { emissive: new THREE.Color('#2aa8e8'), emissiveIntensity: 0.7, flatShading: true });
  for (let index = 0; index < 3; index += 1) {
    const bar = mesh(new THREE.OctahedronGeometry(0.75), ice);
    bar.scale.set(0.26, 1, 0.26);
    bar.rotation.z = (index * Math.PI) / 3;
    group.add(bar);
  }
  return group;
}

function mushroom(): THREE.Group {
  const group = new THREE.Group();
  const cap = mesh(new THREE.SphereGeometry(0.72, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), gloss('#35c956'), 0, 0.02, 0);
  group.add(cap, mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.6, 20), gloss('#f7efdd'), 0, -0.26, 0));
  for (let index = 0; index < 5; index += 1) {
    const angle = (index / 5) * Math.PI * 2;
    group.add(mesh(new THREE.SphereGeometry(0.15, 12, 8), gloss('#ffffff'), Math.cos(angle) * 0.56, 0.38, Math.sin(angle) * 0.56, false));
  }
  return group;
}

/** Boxes with a power-up that turn above the pitch. */
export class Crates {
  readonly group = new THREE.Group();
  private readonly boxes: THREE.Group[] = [];
  private readonly shine: THREE.MeshStandardMaterial;

  constructor() {
    const face = canvasTexture(256, 256, (context) => {
      const fill = context.createLinearGradient(0, 0, 256, 256);
      fill.addColorStop(0, '#ff4fa0');
      fill.addColorStop(0.5, '#8a4dff');
      fill.addColorStop(1, '#23c4ff');
      context.fillStyle = fill;
      context.fillRect(0, 0, 256, 256);
      context.strokeStyle = 'rgba(255,255,255,0.95)';
      context.lineWidth = 20;
      context.beginPath();
      context.roundRect(16, 16, 224, 224, 34);
      context.stroke();
      context.fillStyle = '#ffffff';
      context.font = '900 178px Figtree, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('?', 128, 138);
    });
    this.shine = new THREE.MeshStandardMaterial({ map: face, emissiveMap: face, emissive: '#ffffff', emissiveIntensity: 0.7, roughness: 0.3 });
    const shape = new RoundedBoxGeometry(1.6, 1.6, 1.6, 3, 0.2);
    const ring = new THREE.RingGeometry(1.2, 1.4, 40).rotateX(-Math.PI / 2);
    const floor = new THREE.MeshBasicMaterial({ color: '#c9a5ff', transparent: true, opacity: 0.55, depthWrite: false });
    for (const [x, z] of ARENA_CRATES) {
      const box = new THREE.Group();
      box.position.set(x, 1.5, z);
      box.add(mesh(shape, this.shine));
      this.boxes.push(box);
      this.group.add(box, mesh(ring, floor, x, 0.04, z, false));
    }
  }

  update(time: number, delta: number, mask: number): void {
    this.shine.emissiveIntensity = 0.6 + Math.sin(time * 4) * 0.2;
    this.boxes.forEach((box, index) => {
      const there = (mask & (1 << index)) !== 0;
      const size = box.scale.x + ((there ? 1 : 0.001) - box.scale.x) * Math.min(1, delta * (there ? 7 : 18));
      box.scale.setScalar(size);
      box.rotation.set(Math.sin(time * 0.9 + index) * 0.25, time * 1.3 + index, Math.cos(time * 0.8 + index) * 0.2);
      box.position.y = 1.55 + Math.sin(time * 2 + index * 1.4) * 0.2;
    });
  }
}

/** What a robot carries or is under the spell of. Hangs on the robot model. */
export class ItemRig {
  readonly group = new THREE.Group();
  private readonly held: Record<number, THREE.Group>;
  private readonly horseshoe = magnet();
  private readonly fist = glove();
  private readonly spring: THREE.Mesh;
  private readonly block: THREE.Mesh;
  private readonly rings: THREE.Mesh[] = [];
  private punch = 0;
  private cold = 0;

  constructor() {
    this.held = {
      [ArenaItem.Magnet]: magnet(),
      [ArenaItem.Glove]: glove(),
      [ArenaItem.Ice]: crystal(),
      [ArenaItem.Giant]: mushroom(),
    };
    for (const item of Object.values(this.held)) {
      item.scale.setScalar(0.62);
      item.position.set(-0.5, 1.75, 0);
      item.visible = false;
      this.group.add(item);
    }
    this.horseshoe.position.set(1.35, 0.35, 0);
    this.horseshoe.scale.setScalar(1.15);
    const coil: THREE.Vector3[] = [];
    for (let step = 0; step <= 90; step += 1) {
      const angle = (step / 90) * Math.PI * 2 * 8;
      coil.push(new THREE.Vector3(step / 90, Math.cos(angle) * 0.24, Math.sin(angle) * 0.24));
    }
    this.spring = mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 260, 0.045, 6),
      new THREE.MeshStandardMaterial({ color: '#d7dae2', roughness: 0.2, metalness: 0.95 }),
      0.8,
      0.3,
      0,
    );
    this.block = mesh(
      new RoundedBoxGeometry(2.7, 1.9, 2.1, 2, 0.12),
      new THREE.MeshPhysicalMaterial({
        color: '#a9e6ff',
        emissive: '#2a90c8',
        emissiveIntensity: 0.28,
        roughness: 0.08,
        clearcoat: 1,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
      0,
      0.4,
      0,
      false,
    );
    for (let index = 0; index < 3; index += 1) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.045, 8, 44),
        new THREE.MeshBasicMaterial({ color: '#ff8d80', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      ring.rotation.y = Math.PI / 2;
      this.rings.push(ring);
      this.group.add(ring);
    }
    this.group.add(this.horseshoe, this.fist, this.spring, this.block);
  }

  update(time: number, delta: number, state: ArenaRobotState): void {
    for (const [item, model] of Object.entries(this.held)) {
      model.visible = Number(item) === state.item;
      model.rotation.y = time * 2.4;
      model.position.y = 1.75 + Math.sin(time * 3) * 0.08;
    }
    this.horseshoe.visible = state.magnet;
    this.rings.forEach((ring, index) => {
      const way = 1 - ((time * 1.7 + index / 3) % 1);
      ring.visible = state.magnet;
      ring.position.set(2 + way * 5, 0.4, 0);
      ring.scale.setScalar(0.5 + way * 1.6);
      (ring.material as THREE.MeshBasicMaterial).opacity = (1 - way) * 0.8;
    });
    this.punch += ((state.punching ? 1 : 0) - this.punch) * Math.min(1, delta * (state.punching ? 26 : 9));
    const reach = this.punch * 6;
    this.fist.visible = this.spring.visible = this.punch > 0.03;
    this.fist.position.set(1.2 + reach, 0.3, 0);
    this.fist.scale.setScalar(0.7 + this.punch * 0.75);
    this.spring.scale.x = Math.max(0.05, 0.2 + reach);
    this.cold += ((state.frozen ? 1 : 0) - this.cold) * Math.min(1, delta * 10);
    this.block.visible = this.cold > 0.05;
    this.block.scale.setScalar(Math.max(0.01, this.cold));
  }
}
