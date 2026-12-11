import * as THREE from "three";

/** A short luminous bloom at a real model muzzle, timed only by authority state. */
export class MuzzleFlash {
  private texture: THREE.CanvasTexture;
  private sprite: THREE.Sprite;
  constructor(
    private scene: THREE.Scene,
    private size: number,
  ) {
    // Flame petals of uneven length round a white-hot core, like the
    // flashes in the battle effects' atlas.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d")!;
    context.globalCompositeOperation = "lighter";
    const petals = [0.95, 0.62, 0.84, 0.55, 0.9, 0.68, 0.78];
    petals.forEach((reach, i) => {
      context.save();
      context.translate(64, 64);
      context.rotate((i / petals.length) * Math.PI * 2 + (i % 2) * 0.2);
      context.scale(1, 0.24);
      const flame = context.createRadialGradient(0, 0, 0, 0, 0, 62 * reach);
      flame.addColorStop(0, "rgba(255,240,200,0.9)");
      flame.addColorStop(0.35, "rgba(255,170,60,0.55)");
      flame.addColorStop(1, "rgba(255,90,20,0)");
      context.fillStyle = flame;
      context.beginPath();
      context.arc(31 * reach, 0, 31 * reach, 0, Math.PI * 2);
      context.fill();
      context.restore();
    });
    const core = context.createRadialGradient(64, 64, 0, 64, 64, 30);
    core.addColorStop(0, "rgba(255,255,240,1)");
    core.addColorStop(0.4, "rgba(255,226,150,0.85)");
    core.addColorStop(1, "rgba(255,140,40,0)");
    context.fillStyle = core;
    context.fillRect(0, 0, 128, 128);
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.texture,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.sprite.visible = false;
    scene.add(this.sprite);
  }
  present(
    muzzle: THREE.Object3D,
    until: number,
    now: number,
    duration: number,
  ) {
    this.sprite.visible = now < until;
    if (!this.sprite.visible) return;
    muzzle.updateWorldMatrix(true, false);
    muzzle.getWorldPosition(this.sprite.position);
    const remaining = Math.min(1, Math.max(0, (until - now) / duration));
    this.sprite.scale.setScalar(this.size * (0.7 + remaining * 0.3));
    this.sprite.material.opacity = remaining;
  }
  dispose() {
    this.scene.remove(this.sprite);
    this.sprite.material.dispose();
    this.texture.dispose();
  }
}
