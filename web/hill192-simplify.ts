import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";

export interface HillInput {
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
  kind: "terrain" | "bank" | "relief" | "wood";
}

// Relative geometric error, in fractions of the longest local bounding-box side.
// Retain the complete boundary on adjacent tiles and banks to avoid cracks.
const tolerance = {
  terrain: 0.00025,
  bank: 0.0005,
  relief: 0.00008,
  wood: 0.006,
};

export async function simplifyHill(inputs: HillInput[]) {
  await MeshoptSimplifier.ready;
  return inputs.map(({ positions, indices, kind }) => {
    const [index] = MeshoptSimplifier.simplify(
      indices instanceof Uint32Array ? indices : new Uint32Array(indices),
      positions,
      3,
      Math.ceil((indices.length / 3) * 0.15) * 3,
      tolerance[kind],
      kind === "wood" ? [] : ["LockBorder"],
    );
    return index.length > 0 && index.length < indices.length
      ? indices instanceof Uint16Array
        ? new Uint16Array(index)
        : index
      : undefined;
  });
}
