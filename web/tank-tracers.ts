import * as THREE from "three";

/** How one kind of tracer round looks and flies. */
export interface TracerSpec {
  /** Metres per second down the line of fire. */
  speed: number;
  /** Length of the glowing streak behind the head, metres. */
  streak: number;
  /** Half-width of the glow, metres; on screen never thinner than `minPixels`. */
  width: number;
  minPixels: number;
  /** Colour of the burning compound (linear RGB; the core burns near white). */
  color: [number, number, number];
  /** Metres the trace takes to light after leaving the muzzle. */
  ignite: number;
  /** How hot the compound burns; 1 unless the round should stand out more. */
  brightness?: number;
}

/** .50 M2 with M17 tracer: red-orange, about 870 m/s. */
export const M2_TRACER: TracerSpec = {
  speed: 870,
  streak: 9,
  width: 0.035,
  minPixels: 0.9,
  color: [1, 0.42, 0.14],
  ignite: 5,
};

/**
 * .30 M1919 in the bow mount: the driver walks its fire onto a target by
 * watching the tracers through his slit, so they burn long, thick and hot.
 */
export const M1919_TRACER: TracerSpec = {
  speed: 850,
  streak: 12,
  width: 0.05,
  minPixels: 1.8,
  color: [1, 0.5, 0.18],
  ignite: 2,
  brightness: 1.7,
};

interface Round {
  from: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  travelled: number;
  spec: TracerSpec;
  arrive?: () => void;
}

/**
 * Machine-gun tracers as rounds in flight: each is a glowing streak racing
 * from the muzzle to where the hit-scan ended, drawn as a camera-facing
 * ribbon built in screen space so it keeps its true perspective whether it
 * crosses the view or flies straight away from the gun, and stays at least a
 * pixel or two wide far down range. A callback fires as the head arrives.
 */
export class TracerRounds {
  readonly mesh: THREE.Mesh;
  private rounds: Round[] = [];
  private geometry: THREE.InstancedBufferGeometry;
  private material: THREE.ShaderMaterial;
  private tail: THREE.InstancedBufferAttribute;
  private head: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;

  constructor(private capacity = 48) {
    const geometry = new THREE.InstancedBufferGeometry();
    // x picks the end (0 tail, 1 head), y the side of the ribbon.
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0],
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const attribute = (items: number) =>
      new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * items),
        items,
      ).setUsage(THREE.DynamicDrawUsage);
    this.tail = attribute(3);
    this.head = attribute(3);
    this.look = attribute(4);
    this.tint = attribute(3);
    geometry.setAttribute("tailPos", this.tail);
    geometry.setAttribute("headPos", this.head);
    geometry.setAttribute("look", this.look);
    geometry.setAttribute("tint", this.tint);
    geometry.instanceCount = 0;
    this.geometry = geometry;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: { resolution: { value: new THREE.Vector2(1280, 720) } },
      vertexShader: `attribute vec3 tailPos;
        attribute vec3 headPos;
        attribute vec4 look;
        attribute vec3 tint;
        uniform vec2 resolution;
        varying vec2 vUv;
        varying vec3 vTint;
        varying float vAlpha;
        varying float vBright;
        void main() {
          vec4 a = modelViewMatrix * vec4(tailPos, 1.0);
          vec4 b = modelViewMatrix * vec4(headPos, 1.0);
          // Clip the streak to just in front of the lens.
          const float near = -0.2;
          if (a.z > near && b.z > near) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          if (a.z > near) a = mix(a, b, (a.z - near) / (a.z - b.z));
          if (b.z > near) b = mix(b, a, (b.z - near) / (b.z - a.z));
          vec4 ca = projectionMatrix * a;
          vec4 cb = projectionMatrix * b;
          vec2 halfRes = resolution * 0.5;
          vec2 sa = ca.xy / ca.w * halfRes;
          vec2 sb = cb.xy / cb.w * halfRes;
          vec2 d = sb - sa;
          float len = length(d);
          vec2 dir = len > 0.001 ? d / len : vec2(1.0, 0.0);
          vec2 side = vec2(-dir.y, dir.x);
          bool atHead = position.x > 0.5;
          vec4 c = atHead ? cb : ca;
          float depth = -(atHead ? b.z : a.z);
          float pixelsPerMetre = projectionMatrix[1][1] * halfRes.y / depth;
          float w = clamp(look.x * pixelsPerMetre, look.y, 5.0);
          // Round the ends by running the ribbon a half-width past them.
          vec2 offset = side * position.y * w + dir * (atHead ? w : -w);
          c.xy += offset / halfRes * c.w;
          gl_Position = c;
          vUv = position.xy;
          vTint = tint;
          vAlpha = look.w;
          vBright = look.z;
        }`,
      fragmentShader: `varying vec2 vUv;
        varying vec3 vTint;
        varying float vAlpha;
        varying float vBright;
        void main() {
          float across = 1.0 - abs(vUv.y);
          float glow = pow(across, 1.7);
          float core = pow(across, 7.0);
          // Brightest at the head, burning away down the streak.
          float along = vUv.x * vUv.x;
          float alpha = (0.8 * glow + core) * along * vAlpha;
          if (alpha < 0.003) discard;
          vec3 colour = mix(vTint, vec3(1.0, 0.93, 0.78), core);
          gl_FragColor = vec4(colour * 1.6 * vBright, alpha);
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  get flying() {
    return this.rounds.length;
  }

  /** Viewport size in drawing-buffer pixels. */
  setResolution(width: number, height: number) {
    this.material.uniforms.resolution.value.set(width, height);
  }

  fire(
    from: THREE.Vector3,
    to: THREE.Vector3,
    spec: TracerSpec,
    arrive?: () => void,
  ) {
    const dir = to.clone().sub(from);
    const length = dir.length();
    if (length < 0.01) return void arrive?.();
    if (this.rounds.length >= this.capacity) this.rounds.shift()?.arrive?.();
    this.rounds.push({
      from: from.clone(),
      dir: dir.divideScalar(length),
      length,
      travelled: 0,
      spec,
      arrive,
    });
  }

  step(dt: number) {
    if (!this.rounds.length) return;
    let n = 0;
    const tail = new THREE.Vector3(),
      head = new THREE.Vector3();
    this.rounds = this.rounds.filter((r) => {
      r.travelled += r.spec.speed * dt;
      if (r.arrive && r.travelled >= r.length) {
        r.arrive();
        r.arrive = undefined;
      }
      const back = r.travelled - r.spec.streak;
      if (back >= r.length) return false;
      tail.copy(r.from).addScaledVector(r.dir, Math.max(0, back));
      head.copy(r.from).addScaledVector(r.dir, Math.min(r.length, r.travelled));
      this.tail.setXYZ(n, tail.x, tail.y, tail.z);
      this.head.setXYZ(n, head.x, head.y, head.z);
      const lit = Math.min(1, r.travelled / r.spec.ignite);
      this.look.setXYZW(
        n,
        r.spec.width,
        r.spec.minPixels,
        r.spec.brightness ?? 1,
        lit * lit,
      );
      this.tint.setXYZ(n, ...r.spec.color);
      n++;
      return true;
    });
    this.geometry.instanceCount = n;
    if (!n) return;
    for (const attribute of [this.tail, this.head, this.look, this.tint]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, n * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  clear() {
    this.rounds = [];
    this.geometry.instanceCount = 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
