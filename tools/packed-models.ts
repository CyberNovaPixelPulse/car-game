import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";

// Keep the source GLBs for editors, development and decoder fallback.
// Rollup gives each compressed file a content-addressed URL.
export const modelPaths = [
  "/art/hill192/cover.glb",
  "/art/vehicles/sherman.glb",
  "/art/vehicles/panzer.glb",
  "/art/vehicles/tiger.glb",
];

export function packedModels(): Plugin {
  return {
    name: "packed-models",
    apply: "build",
    enforce: "pre",
    load(id) {
      if (!id.endsWith("/web/model-urls.ts")) return;
      const entries = modelPaths.map((path) => {
        const file = "public" + path;
        this.addWatchFile(file);
        const source = readFileSync(file);
        const bytes = gzipSync(source, { level: 9 });
        if (bytes.length > source.length * 0.75) return "";
        const ref = this.emitFile({
          type: "asset",
          name: path.split("/").at(-1) + ".bin",
          source: bytes,
        });
        return (
          JSON.stringify(path) + ": import.meta.ROLLUP_FILE_URL_" + ref + ","
        );
      });
      return "export const modelUrls = {" + entries.join("") + "};";
    },
  };
}
