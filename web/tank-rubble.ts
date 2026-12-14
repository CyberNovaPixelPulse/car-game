import * as THREE from "three";
import { terrainHeightAt } from "./tank-terrain";
import type { TankBattlefield } from "./tank-occupation";
import type { DamageMark } from "./tank-structures";

type Box = TankBattlefield["cover"][number];

// Each map groups the visible building under this name, in world coordinates.
export const structureName = (id: number) => `structure-${id}`;

function fragments(box: Box, hit: DamageMark) {
  let seed = (hit.id + 1) * 7919 + hit.damage;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const base = box.y ?? 0;
  const clamp = THREE.MathUtils.clamp;
  const centre = new THREE.Vector3(hit.x, hit.y, hit.z);
  const count = hit.collapsed
    ? Math.min(180, Math.ceil((box.width + box.depth) * 5))
    : 22;
  return Array.from({ length: count }, (_, i) => {
    const roof = i % 4 === 0;
    const start = new THREE.Vector3(
      box.x + (random() - 0.5) * box.width,
      base + random() * box.height * 0.7,
      box.z + (random() - 0.5) * box.depth,
    );
    if (roof) start.y = base + box.height * 0.75;
    else if (i % 2)
      start.x = box.x + (Math.sign(start.x - box.x) * box.width) / 2;
    else start.z = box.z + (Math.sign(start.z - box.z) * box.depth) / 2;
    if (!hit.collapsed) {
      start.set(
        clamp(hit.x, box.x - box.width / 2, box.x + box.width / 2),
        clamp(hit.y, base, base + box.height),
        clamp(hit.z, box.z - box.depth / 2, box.z + box.depth / 2),
      );
      start.add(
        new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5),
      );
    }
    const velocity = start.clone().sub(centre);
    const distance = velocity.length();
    velocity
      .normalize()
      .multiplyScalar((4 + random() * 6) / (1 + distance * 0.48));
    velocity.y = Math.abs(velocity.y) * 0.45 + random() * 2;
    const size = (hit.collapsed ? 0.55 : 0.12) * (0.55 + random());
    return {
      start,
      velocity,
      size,
      roof,
      spin: random() * 10 - 5,
      delay: Math.min(0.45, distance * 0.035),
    };
  });
}

/** Deterministic, bounded visual debris. Only the host decides when cover disappears. */
export class Rubble {
  private entries = new Map<
    number,
    {
      mark: string;
      mesh: THREE.InstancedMesh;
      pieces: ReturnType<typeof fragments>;
      frame: number;
    }
  >();
  private dummy = new THREE.Object3D();
  update(
    scene: THREE.Scene,
    field: TankBattlefield,
    marks: DamageMark[],
    now: number,
  ) {
    for (const [id, entry] of this.entries) {
      if (marks.some((m) => m.id === id)) continue;
      const building = scene.getObjectByName(structureName(id));
      if (building) building.visible = true;
      entry.mesh.removeFromParent();
      entry.mesh.dispose();
      entry.mesh.geometry.dispose();
      (entry.mesh.material as THREE.Material).dispose();
      this.entries.delete(id);
    }
    for (const hit of marks) {
      const key = hit.at + ":" + hit.damage;
      let entry = this.entries.get(hit.id);
      if (entry?.mark !== key) {
        const building = scene.getObjectByName(structureName(hit.id));
        const box = field.cover.find((c) => c.structure?.id === hit.id);
        if (!building || !box) continue;
        building.visible = !hit.collapsed;
        const pieces = fragments(box, hit);
        const mesh =
          entry?.mesh ??
          new THREE.InstancedMesh(
            new THREE.DodecahedronGeometry(1),
            new THREE.MeshStandardMaterial({ roughness: 1 }),
            180,
          );
        mesh.count = pieces.length;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        pieces.forEach((p, i) =>
          mesh.setColorAt(
            i,
            new THREE.Color(p.roof ? 0x514943 : 0xa18e76).multiplyScalar(
              0.6 + (i % 7) * 0.08,
            ),
          ),
        );
        mesh.instanceColor!.needsUpdate = true;
        if (!entry) scene.add(mesh);
        entry = { mark: key, mesh, pieces, frame: -1 };
        this.entries.set(hit.id, entry);
      }
      const frame = Math.min(5, Math.max(0, now - hit.at));
      if (entry.frame === frame) continue;
      entry.frame = frame;
      const d = this.dummy;
      entry.pieces.forEach(
        ({ start, velocity, size, roof, spin, delay }, i) => {
          // Ballistic arc, then dissipate horizontal motion on contact.
          const t = Math.max(0, frame - delay);
          const floor = (x: number, z: number) =>
            terrainHeightAt(field.terrain, x, z) + size * 0.24;
          const flight = (ground: number) =>
            (velocity.y +
              Math.sqrt(
                velocity.y ** 2 + 19.62 * Math.max(0, start.y - ground),
              )) /
            9.81;
          let land = flight(floor(start.x, start.z));
          land = flight(
            floor(start.x + velocity.x * land, start.z + velocity.z * land),
          );
          const slide = Math.max(0, t - land);
          const travel = Math.min(t, land) + 0.12 * (1 - Math.exp(-slide * 6));
          d.position.copy(start).addScaledVector(velocity, travel);
          const ground = floor(d.position.x, d.position.z);
          d.position.y = Math.max(
            ground,
            start.y + velocity.y * t - 4.905 * t * t,
          );
          d.rotation.set(spin * travel, spin + travel, spin * 0.41 * travel);
          d.scale.set(size * 1.5, size * (roof ? 0.24 : 0.65), size);
          d.updateMatrix();
          entry!.mesh.setMatrixAt(i, d.matrix);
        },
      );
      entry.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
