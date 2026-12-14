import { packedModels } from "./tools/packed-models";
import { heightPlugin } from "./tools/height-plugin";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [heightPlugin(), packedModels()],
  build: {
    target: "es2022",
  },
  server: {
    host: "0.0.0.0",
    port: Number(process.env.WEB_PORT || 4273),
    strictPort: true,
  },
});
