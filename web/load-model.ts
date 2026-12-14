import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { modelUrls } from "./model-urls";

export async function loadModel(
  loader: GLTFLoader,
  path: string,
  signal?: AbortSignal,
) {
  const packed = modelUrls[path];
  if (packed && typeof DecompressionStream !== "undefined") {
    try {
      const response = await fetch(packed, { signal });
      if (!response.ok || !response.body) throw new Error("Missing model");
      const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
      const bytes = await new Response(stream).arrayBuffer();
      signal?.throwIfAborted();
      return await loader.parseAsync(
        bytes,
        path.slice(0, path.lastIndexOf("/") + 1),
      );
    } catch {
      signal?.throwIfAborted();
      // The original model remains available on older or partial deployments.
    }
  }
  return loader.loadAsync(path);
}
