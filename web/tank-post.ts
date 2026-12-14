import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { SceneQuality } from "./tank-scene-quality";

export interface PostLook {
  /** Bloom strength, the spread of its glow and the brightness it starts at. */
  bloom: number;
  radius: number;
  threshold: number;
  /** Ambient occlusion on high quality (worth it in a small, closed scene). */
  occlusion?: boolean;
}

/**
 * The lens's answer to light. The scene renders in linear HDR with 4× MSAA;
 * whatever burns brighter than white (muzzle flashes, sparks, tracers, a
 * lamp's bulb) blooms past its edges, on high quality crevices and contact
 * shadows deepen with ground-truth ambient occlusion where the scene asks
 * for it, and tone mapping is applied once at the end. Low quality and
 * software renderers keep drawing straight to the screen.
 */
export class PostPipeline {
  private composer?: EffectComposer;
  private passes: { dispose(): void }[] = [];

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.Camera,
    private look: PostLook,
  ) {}

  /** Rebuild for a quality and drawing-buffer size (CSS pixels × ratio). */
  configure(
    quality: SceneQuality,
    width: number,
    height: number,
    ratio: number,
    software = false,
  ) {
    this.dispose();
    if (quality === "low" || software) return;
    // Multisampling a half-float target needs the float colour-buffer extension.
    const samples = this.renderer.extensions.has("EXT_color_buffer_float")
      ? 4
      : 0;
    const target = new THREE.WebGLRenderTarget(
      Math.round(width * ratio),
      Math.round(height * ratio),
      { type: THREE.HalfFloatType, samples },
    );
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);
    const render = new RenderPass(this.scene, this.camera);
    composer.addPass(render);
    this.passes.push(render);
    if (quality === "high" && this.look.occlusion) {
      const ao = new GTAOPass(
        this.scene,
        this.camera,
        Math.round(width * ratio),
        Math.round(height * ratio),
      );
      ao.blendIntensity = 0.85;
      composer.addPass(ao);
      this.passes.push(ao);
    }
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(width * ratio, height * ratio),
      this.look.bloom,
      this.look.radius,
      this.look.threshold,
    );
    composer.addPass(bloom);
    const output = new OutputPass();
    composer.addPass(output);
    this.passes.push(bloom, output);
    this.composer = composer;
  }

  render() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const pass of this.passes) pass.dispose();
    this.passes = [];
    this.composer?.dispose();
    this.composer = undefined;
  }
}
