import * as THREE from 'three';

interface Particle {
  velocity: THREE.Vector3;
  life: number;
  span: number;
  size: number;
  spin: number;
  gravity: number;
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** Sparks, confetti and exhaust from one pool of small tiles. */
export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private readonly particles: Array<Particle | null>;
  private readonly positions: THREE.Vector3[];
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private next = 0;

  constructor(private readonly capacity: number) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }),
      capacity,
    );
    this.mesh.frustumCulled = false;
    this.particles = Array.from({ length: capacity }, () => null);
    this.positions = Array.from({ length: capacity }, () => new THREE.Vector3());
    for (let index = 0; index < capacity; index += 1) {
      this.mesh.setMatrixAt(index, HIDDEN);
      this.mesh.setColorAt(index, new THREE.Color('#ffffff'));
    }
  }

  private add(at: THREE.Vector3, color: string, particle: Particle): void {
    const index = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.positions[index]?.copy(at);
    this.particles[index] = particle;
    this.mesh.setColorAt(index, new THREE.Color(color));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  sparks(at: THREE.Vector3, power: number): void {
    const count = Math.min(26, Math.round(power * 0.8));
    for (let index = 0; index < count; index += 1) {
      const velocity = new THREE.Vector3().randomDirection().multiplyScalar(4 + Math.random() * power * 0.45);
      const span = 0.25 + Math.random() * 0.3;
      this.add(at, index % 2 ? '#ffffff' : '#ffe28a', { velocity, life: span, span, size: 0.14, spin: 9, gravity: 12 });
    }
  }

  confetti(at: THREE.Vector3, color: string, count: number): void {
    const towards = -Math.sign(at.x) || 1;
    for (let index = 0; index < count; index += 1) {
      const velocity = new THREE.Vector3(
        towards * (4 + Math.random() * 26),
        8 + Math.random() * 22,
        (Math.random() - 0.5) * 34,
      );
      const span = 1.6 + Math.random() * 1.6;
      const shade = index % 3 === 0 ? '#ffffff' : color;
      this.add(at, shade, { velocity, life: span, span, size: 0.2 + Math.random() * 0.2, spin: 7, gravity: 15 });
    }
  }

  exhaust(at: THREE.Vector3, direction: THREE.Vector3, color: string): void {
    const velocity = direction
      .clone()
      .multiplyScalar(-6)
      .add(new THREE.Vector3().randomDirection().multiplyScalar(1.6));
    const span = 0.3 + Math.random() * 0.25;
    this.add(at, color, { velocity, life: span, span, size: 0.24, spin: 4, gravity: -3 });
  }

  smoke(at: THREE.Vector3): void {
    const velocity = new THREE.Vector3((Math.random() - 0.5) * 1.2, 3 + Math.random() * 1.5, (Math.random() - 0.5) * 1.2);
    const span = 1.1 + Math.random() * 0.8;
    this.add(at, '#b9b5c9', { velocity, life: span, span, size: 0.55 + Math.random() * 0.4, spin: 1.5, gravity: -1.5 });
  }

  /** A burst in all directions, for wrecks and power-ups. */
  burst(at: THREE.Vector3, colors: readonly string[], count: number, power: number): void {
    for (let index = 0; index < count; index += 1) {
      const velocity = new THREE.Vector3().randomDirection().multiplyScalar(power * (0.35 + Math.random() * 0.65));
      velocity.y = Math.abs(velocity.y) + 2;
      const span = 0.4 + Math.random() * 0.6;
      const color = colors[index % colors.length] ?? '#ffffff';
      this.add(at, color, { velocity, life: span, span, size: 0.16 + Math.random() * 0.2, spin: 11, gravity: 10 });
    }
  }

  update(delta: number): void {
    this.particles.forEach((particle, index) => {
      if (!particle) return;
      const position = this.positions[index] as THREE.Vector3;
      particle.life -= delta;
      if (particle.life <= 0) {
        this.particles[index] = null;
        this.mesh.setMatrixAt(index, HIDDEN);
        return;
      }
      particle.velocity.y -= particle.gravity * delta;
      particle.velocity.multiplyScalar(1 - Math.min(1, delta * 1.1));
      position.addScaledVector(particle.velocity, delta);
      if (position.y < 0.08) {
        position.y = 0.08;
        particle.velocity.set(0, 0, 0);
      }
      this.axis.set(Math.sin(index), Math.cos(index * 1.7), Math.sin(index * 2.3)).normalize();
      this.rotation.setFromAxisAngle(this.axis, particle.life * particle.spin);
      this.scale.setScalar(particle.size * Math.min(1, (particle.life / particle.span) * 2));
      this.mesh.setMatrixAt(index, this.matrix.compose(position, this.rotation, this.scale));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** A streak behind something fast. */
export class Trail {
  readonly mesh: THREE.Mesh;
  private readonly points: THREE.Vector3[] = [];
  private readonly position: THREE.BufferAttribute;
  private readonly color: THREE.BufferAttribute;
  private readonly tint: THREE.Color;

  constructor(
    color: string,
    private readonly width = 1,
    private readonly length = 22,
  ) {
    this.tint = new THREE.Color(color);
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(this.length * 6), 3);
    this.color = new THREE.BufferAttribute(new Float32Array(this.length * 6), 3);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('color', this.color);
    const index: number[] = [];
    for (let step = 1; step < this.length; step += 1) {
      const base = step * 2;
      index.push(base - 2, base - 1, base, base, base - 1, base + 1);
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** The strength goes from 0 to 1. */
  update(at: THREE.Vector3, strength: number, camera: THREE.Vector3): void {
    if (this.points[0] && this.points[0].distanceTo(at) > 8) this.points.length = 0;
    this.points.unshift(at.clone());
    this.points.length = Math.min(this.points.length, this.length);
    this.mesh.visible = strength > 0.01;
    for (let step = 0; step < this.length; step += 1) {
      const point = this.points[Math.min(step, this.points.length - 1)] as THREE.Vector3;
      const before = this.points[Math.min(step + 1, this.points.length - 1)] as THREE.Vector3;
      const side = new THREE.Vector3()
        .subVectors(point, before)
        .cross(new THREE.Vector3().subVectors(camera, point))
        .normalize()
        .multiplyScalar(this.width * (1 - step / this.length));
      const fade = strength * (1 - step / this.length) ** 2 * 0.5;
      this.position.setXYZ(step * 2, point.x + side.x, point.y + side.y, point.z + side.z);
      this.position.setXYZ(step * 2 + 1, point.x - side.x, point.y - side.y, point.z - side.z);
      const { r, g, b } = this.tint;
      this.color.setXYZ(step * 2, r * fade, g * fade, b * fade);
      this.color.setXYZ(step * 2 + 1, r * fade, g * fade, b * fade);
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
  }
}
