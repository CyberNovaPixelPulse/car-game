import * as THREE from "three";
import { SceneAmmo, loadAmmo, type AmmoPiece } from "./tank-ammo-art";
import type { TankState } from "./tank-core";
import { ENEMY_RULES } from "./tank-settings";

const NOSE = new THREE.Vector3(0, 0, -1);

interface Flight {
  root: THREE.Group;
  art: AmmoPiece;
  body?: THREE.Object3D;
}

/**
 * Shells in flight drawn as the real projectiles: nose along the velocity,
 * the tracer burning in the base (red for ours, white-hot for German rounds).
 * The glowing trail behind them stays with BattleEffects. Presentation only.
 */
export class ShellFlights {
  private flights = new Map<string, Flight>();
  private ammo = new SceneAmmo();
  private tracerMap: THREE.CanvasTexture;
  private tracers: { us: THREE.SpriteMaterial; de: THREE.SpriteMaterial };
  private dir = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    manager?: THREE.LoadingManager,
  ) {
    void loadAmmo(manager);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const c = canvas.getContext("2d")!;
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.16, "rgba(255,250,240,0.95)");
    g.addColorStop(0.42, "rgba(255,255,255,0.32)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    this.tracerMap = new THREE.CanvasTexture(canvas);
    this.tracerMap.colorSpace = THREE.SRGBColorSpace;
    const tracer = (color: number) =>
      new THREE.SpriteMaterial({
        map: this.tracerMap,
        color,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
    this.tracers = { us: tracer(0xff4b2e), de: tracer(0xffd9a8) };
  }

  update(state: TankState) {
    const live = new Set<string>();
    for (const p of state.weapon.projectiles) {
      const key = `p${p.id}`;
      live.add(key);
      const art: AmmoPiece =
        p.shell === "ap"
          ? "shell_ap"
          : p.shell === "smoke"
            ? "shell_smoke"
            : "shell_he";
      this.place(key, art, "us", p.x, p.y, p.z, p.vx, p.vy, p.vz);
    }
    for (const p of state.battle.projectiles) {
      const key = `e${p.id}`;
      live.add(key);
      const art: AmmoPiece =
        p.damage >= ENEMY_RULES.damage.tiger ? "shell_pzgr88" : "shell_pzgr75";
      this.place(key, art, "de", p.x, p.y, p.z, p.vx, 0, p.vz);
    }
    for (const [key, flight] of this.flights)
      if (!live.has(key)) {
        this.scene.remove(flight.root);
        this.flights.delete(key);
      }
  }

  private place(
    key: string,
    art: AmmoPiece,
    side: "us" | "de",
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
  ) {
    let flight = this.flights.get(key);
    if (!flight) {
      const root = new THREE.Group();
      const tracer = new THREE.Sprite(this.tracers[side]);
      tracer.scale.setScalar(side === "us" ? 0.5 : 0.42);
      tracer.renderOrder = 3;
      root.add(tracer);
      flight = { root, art };
      this.scene.add(root);
      this.flights.set(key, flight);
    }
    if (!flight.body) {
      flight.body = this.ammo.piece(art);
      if (flight.body) flight.root.add(flight.body);
    }
    flight.root.position.set(x, y, z);
    this.dir.set(vx, vy, vz);
    if (this.dir.lengthSq() > 1e-6)
      flight.root.quaternion.setFromUnitVectors(NOSE, this.dir.normalize());
  }

  /** Take every instance out of the scene; the shared shell art stays loaded. */
  dispose() {
    for (const flight of this.flights.values()) this.scene.remove(flight.root);
    this.flights.clear();
    this.ammo.dispose();
    this.tracerMap.dispose();
    this.tracers.us.dispose();
    this.tracers.de.dispose();
  }
}
