import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";

export function packHeights(raw: Buffer, side: number) {
  if (!Number.isSafeInteger(side) || side < 2 || raw.length !== side * side * 2)
    throw new Error("Invalid G16 grid");
  const delta = Buffer.from(raw);
  for (let i = 2; i < raw.length; i += 2)
    delta.writeUInt16LE(
      (raw.readUInt16LE(i) - raw.readUInt16LE(i - 2)) & 65535,
      i,
    );
  return Buffer.concat([Buffer.from("G16\x01"), gzipSync(delta)]);
}

export function heightPlugin(): Plugin {
  const path = (file: string) =>
    fileURLToPath(new URL("../web/" + file, import.meta.url));
  return {
    name: "hill192-heights",
    enforce: "pre",
    load(id) {
      if (id !== path("hill192-height.ts")) return;
      const source = path("levels/hill192-pasture-height.json");
      this.addWatchFile(source);
      const { side, data } = JSON.parse(readFileSync(source, "utf8"));
      const packed = packHeights(Buffer.from(data, "base64"), side);
      const ref = this.meta.watchMode
        ? undefined
        : this.emitFile({
            type: "asset",
            name: "hill192-g16-v1.bin",
            source: packed,
          });
      const url = ref
        ? "import.meta.ROLLUP_FILE_URL_" + ref
        : JSON.stringify(
            "data:application/octet-stream;base64," + packed.toString("base64"),
          );
      return `
        import { decodeHeights } from "./decode-heights";
        export const side = ${side};
        export let samples;
        export async function prepareHeight() {
          if (samples) return;
          const response = await fetch(${url});
          if (!response.ok) throw new Error("地形下載失敗");
          samples = await decodeHeights(new Uint8Array(await response.arrayBuffer()),side);
        }
      `;
    },
  };
}
