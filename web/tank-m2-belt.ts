import * as THREE from "three";
import { Spring } from "./tank-recoil";

/** M2 link pitch, metres. */
const PITCH = 0.0254;
/** Seconds the feed slide takes to drag the belt one link into the gun. */
const FEED = 0.045;
/** Where a hand holds a round: its case, this far forward of the base. */
const HOLD = 0.03;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * The linked belt climbing from the ammunition can into the M2's feedway,
 * drawn as instanced rounds along the curve that tools/blender/m2hb.py
 * exports (`belt_p0` inside the can to `belt_p2` at the feedway, with the
 * `belt_round_ap` / `belt_round_tracer` prototypes). Every round fired, the
 * feed slide drags the whole belt one link toward the gun: a round vanishes
 * into the feedway and the next comes up out of the can. The slack between
 * can and gun whips with each round's recoil and settles when the firing
 * stops. Four AP to one tracer, as the belt was loaded. Only the rounds left
 * in the belt are drawn, so near the end its last round climbs out of the
 * can and runs into the gun; a fresh belt is drawn up out of the can by its
 * first round.
 */
export class M2Belt {
  private ap: THREE.InstancedMesh;
  private tracer: THREE.InstancedMesh;
  /** Arc-length table from the feedway (s = 0) back into the can. */
  private table: { s: number; x: number; y: number }[] = [];
  private length = 0;
  private plane = 0;
  private fed = Number.NaN;
  private target = 0;
  private swing = new Spring(6, 0.22);
  private twist = new Spring(9, 0.3);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private axis = new THREE.Vector3(0, 0, 1);

  /** The belt from a loaded model, if it carries the belt nodes. */
  static from(art: THREE.Object3D) {
    const ap = art.getObjectByName("belt_round_ap");
    const tracer = art.getObjectByName("belt_round_tracer");
    const points = [0, 1, 2].map((i) => art.getObjectByName(`belt_p${i}`));
    const mesh = (o?: THREE.Object3D) =>
      o instanceof THREE.Mesh
        ? o
        : (o?.children.find((c) => c instanceof THREE.Mesh) as
            THREE.Mesh | undefined);
    const apMesh = mesh(ap),
      tracerMesh = mesh(tracer);
    if (!apMesh || !tracerMesh || points.some((p) => !p)) return undefined;
    return new M2Belt(
      apMesh,
      tracerMesh,
      points.map((p) => p!.position.clone()),
    );
  }

  private constructor(
    apMesh: THREE.Mesh,
    tracerMesh: THREE.Mesh,
    [p0, p1, p2]: THREE.Vector3[],
  ) {
    const parent = apMesh.parent!;
    this.ap = new THREE.InstancedMesh(apMesh.geometry, apMesh.material, 24);
    this.tracer = new THREE.InstancedMesh(
      tracerMesh.geometry,
      tracerMesh.material,
      8,
    );
    for (const mesh of [this.ap, this.tracer]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.count = 0;
      // Instances are placed in the prototypes' own space.
      mesh.position.copy(apMesh.position);
      mesh.quaternion.copy(apMesh.quaternion);
      parent.add(mesh);
    }
    apMesh.visible = tracerMesh.visible = false;
    // Quadratic Bezier from the feedway (t = 1) back into the can (t = 0).
    let s = 0,
      last: THREE.Vector2 | undefined;
    for (let i = 0; i <= 200; i++) {
      const t = 1 - i / 200;
      const a = (1 - t) * (1 - t),
        b = 2 * (1 - t) * t,
        c = t * t;
      const point = new THREE.Vector2(
        a * p0.x + b * p1.x + c * p2.x,
        a * p0.y + b * p1.y + c * p2.y,
      );
      if (last) s += point.distanceTo(last);
      this.table.push({ s, x: point.x, y: point.y });
      last = point;
    }
    this.length = s;
    this.plane = p0.z;
  }

  /** Point on the belt `s` metres from the feedway, and the way down toward the can. */
  private at(s: number) {
    const t = this.table;
    let i = 1;
    while (i < t.length - 1 && t[i].s < s) i++;
    const a = t[i - 1],
      b = t[i];
    const f = clamp01((s - a.s) / Math.max(1e-6, b.s - a.s));
    const dx = b.x - a.x,
      dy = b.y - a.y,
      d = Math.hypot(dx, dy) || 1;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      dx: dx / d,
      dy: dy / d,
    };
  }

  /** How far a fresh belt's first round is from the feedway, metres. */
  private lead(fresh: number) {
    return (1 - clamp01(fresh)) * (this.length + 0.03);
  }

  /**
   * Per frame. `shots` is the gun's round count and `rounds` what is left in
   * its belt; while a fresh belt goes in, `fresh` is how far its first round
   * has come from inside the can (0) to the feedway (1).
   */
  update(shots: number, rounds: number, fresh: number | undefined, dt: number) {
    if (Number.isNaN(this.fed) || shots < this.target)
      this.fed = this.target = shots;
    for (let round = this.target + 1; round <= shots; round++) {
      // Each pull of the feed slide snaps the slack one way, then the other.
      this.swing.kick(round % 2 ? 0.22 : -0.16);
      this.twist.kick(round % 2 ? -0.5 : 0.35);
    }
    this.target = shots;
    if (this.target - this.fed > 3) this.fed = this.target - 1;
    this.fed = Math.min(this.target, this.fed + dt / FEED);
    this.swing.step(dt);
    this.twist.step(dt);

    let ap = 0,
      tracer = 0;
    const place = (round: number, s: number) => {
      const point = this.at(Math.max(0, s));
      // The hanging middle of the belt moves most; the ends are held.
      const hang = Math.sin(Math.PI * clamp01(s / this.length));
      const sway = this.swing.x * hang;
      this.p.set(
        point.x - point.dy * sway,
        point.y + point.dx * sway,
        this.plane,
      );
      this.q.setFromAxisAngle(
        this.axis,
        Math.atan2(point.dy, point.dx) + this.twist.x * hang,
      );
      this.m.compose(this.p, this.q, this.one);
      if (round % 5 === 2) {
        if (tracer < this.tracer.instanceMatrix.count)
          this.tracer.setMatrixAt(tracer++, this.m);
      } else if (ap < this.ap.instanceMatrix.count)
        this.ap.setMatrixAt(ap++, this.m);
    };
    // The belt in the gun runs back from the feedway to its last round.
    const end = this.target + Math.max(0, rounds);
    for (let round = Math.ceil(this.fed - 0.2); round < end; round++) {
      const s = (round - this.fed) * PITCH;
      if (s > this.length + 0.02) break;
      if (s >= -0.004) place(round, s);
    }
    // A fresh belt coming up out of the can behind its first round. Once in
    // the feedway it lies just where the loaded belt will.
    if (fresh !== undefined && rounds <= 0) {
      const lead = this.lead(fresh);
      for (let k = 0; lead + k * PITCH <= this.length + 0.02; k++)
        place(this.target + k, lead + k * PITCH);
    }
    this.ap.count = ap;
    this.tracer.count = tracer;
    this.ap.instanceMatrix.needsUpdate = true;
    this.tracer.instanceMatrix.needsUpdate = true;
  }

  /**
   * Where his hand holds a fresh belt's first round (`fresh` as in update),
   * in world space; at the can's mouth until the round comes out of it.
   */
  holdPoint(fresh: number, out: THREE.Vector3) {
    const point = this.at(Math.min(this.length, this.lead(fresh)));
    this.ap.updateWorldMatrix(true, false);
    return this.ap.localToWorld(out.set(point.x, point.y, this.plane - HOLD));
  }

  /** The feed cover slammed on the belt: the slack jumps. */
  jolt(strength: number) {
    this.swing.kick(0.2 * strength);
    this.twist.kick(-0.4 * strength);
  }

  /** Rounds drawn now (AP, tracer), for checks. */
  get drawn() {
    return [this.ap.count, this.tracer.count] as const;
  }

  get moving() {
    return this.fed < this.target || this.swing.moving || this.twist.moving;
  }
}
