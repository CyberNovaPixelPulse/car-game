// Local-only comparison. Both builds run from memory and share public assets.
// Open one URL at a time in iab, then start a practice session normally.
import { build } from "vite";
import { execFileSync } from "node:child_process";
import { relative } from "node:path";
import express from "express";

function measure() {
  const output = document.createElement("output");
  output.style.cssText =
    "position:fixed;bottom:0;right:0;z-index:99999;background:black;color:white;font:12px monospace;pointer-events:none";
  document.body.append(output);
  let menu, begin;
  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest("#practice-begin")) begin = performance.now();
    },
    true,
  );
  function wait() {
    if (!menu && document.querySelector("#practice-entry"))
      menu = performance.now();
    const station = document.querySelector(".battle-station");
    if (!begin || !station) return requestAnimationFrame(wait);
    const start = performance.now();
    const header = [
      location.port,
      innerWidth,
      innerHeight,
      devicePixelRatio,
      station.dataset.role,
      Math.round(menu),
      Math.round(start - begin),
    ].join(" ");
    output.textContent = header + " warmup";
    let count = 0,
      last,
      frames = [];
    const observer = new MutationObserver((records) => {
      count += records.length;
    });
    function sample(now) {
      if (!station.isConnected) {
        observer.disconnect();
        begin = undefined;
        return requestAnimationFrame(wait);
      }
      if (now - start >= 10000) {
        if (last === undefined)
          observer.observe(station, {
            subtree: true,
            attributes: true,
            childList: true,
            characterData: true,
          });
        else frames.push(now - last);
        last = now;
        if (now - start >= 70000) {
          observer.disconnect();
          frames.sort((a, b) => a - b);
          output.textContent =
            header +
            " frames " +
            frames.length +
            " mutations " +
            count +
            " p95 " +
            frames[Math.ceil(frames.length * 0.95) - 1]?.toFixed(2);
          return;
        }
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(wait);
}

const ref = "85070c4";
for (const base of [true, false]) {
  const port = base ? 4281 : 4282;
  const result = await build({
    ...(base
      ? {
          configFile: false,
          plugins: [
            {
              name: "reference-source",
              enforce: "pre",
              load(id) {
                const path = relative(process.cwd(), id.split("?")[0]);
                if (/^web\/.*\.(ts|json|css)$/.test(path))
                  return execFileSync("git", ["show", ref + ":" + path], {
                    encoding: "utf8",
                  });
              },
            },
          ],
        }
      : {}),
    build: { write: false, target: "es2022" },
    logLevel: "error",
  });
  const app = express();
  app.disable("etag");
  for (const file of result.output) {
    const data = file.type === "chunk" ? file.code : file.source;
    if (file.fileName === "index.html") {
      app.get("/", (_, res) =>
        res
          .type("html")
          .send(
            String(data).replace(
              "</body>",
              "<script>(" + measure.toString() + ")()</script></body>",
            ),
          ),
      );
    } else {
      app.get("/" + file.fileName, (_, res) =>
        res.type(file.fileName.split(".").pop()).send(Buffer.from(data)),
      );
    }
  }
  app.use(express.static("public"));
  app.listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + port + "/"),
  );
}
