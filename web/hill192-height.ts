// Node art exporters and reference tests read the original Unreal samples.
// Vite supplies the compressed module to the browser instead.
import pasture from "./levels/hill192-pasture-height.json" with { type: "json" };
export const side = pasture.side;
export const samples = Uint8Array.from(atob(pasture.data), (c) =>
  c.charCodeAt(0),
);
export function prepareHeight() {
  // Already decoded for offline tools.
}
