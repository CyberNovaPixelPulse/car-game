// Summarise a dedicated five-pair folder without discarding zero baselines.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const percentile = (values, p) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
export function compareRuns(runs) {
  if (runs.length !== 10) throw Error("Expected exactly ten runs");
  const pairs = [];
  for (let i = 0; i < 10; i += 2) {
    const pair = runs.slice(i, i + 2);
    if (new Set(pair.map((r) => r.port)).size !== 2)
      throw Error("Duplicate build in pair");
    pairs.push(
      pair
        .sort((a, b) => a.port - b.port)
        .map(({ port, file, data }) => {
          const { frames, cpu, load } = data;
          const duration = frames.reduce((a, b) => a + b, 0);
          if (
            ![4291, 4292].includes(port) ||
            duration < 59800 ||
            duration > 60300 ||
            cpu.length !== frames.length ||
            load?.length !== 2 ||
            ![...frames, ...cpu, ...load].every(
              (x) => Number.isFinite(x) && x >= 0,
            )
          )
            throw Error("Invalid evidence " + file);
          const result = {
            file,
            port,
            frames: frames.length,
            menu: load[0],
            start: load[1],
            total: load[0] + load[1],
            p95: percentile(frames, 0.95),
            p99: percentile(frames, 0.99),
            long: frames.filter((x) => x > 50).length,
            peak: Math.max(...frames),
          };
          let elapsed = 0;
          for (let j = 0; j < frames.length; j++) {
            elapsed += frames[j];
            for (const t of [15, 18])
              if (elapsed >= 1000 * t && elapsed < 1000 * (t + 1))
                result["cpu" + t] = Math.max(result["cpu" + t] || 0, cpu[j]);
          }
          return result;
        }),
    );
  }
  const stats = {};
  for (const key of [
    "start",
    "total",
    "p95",
    "p99",
    "long",
    "peak",
    "cpu15",
    "cpu18",
  ]) {
    const [before, after] = [0, 1].map((i) =>
      percentile(
        pairs.map((p) => p[i][key]),
        0.5,
      ),
    );
    const hits = pairs.filter(([a, b]) => b[key] <= a[key] * 1.05).length;
    stats[key] = {
      before,
      after,
      hits,
      within: after <= before * 1.05 && hits >= 4,
    };
  }
  return { order: runs.map((r) => r.port), stats, pairs };
}
if (import.meta.main) {
  const dir = process.argv[2];
  console.log(
    JSON.stringify(
      compareRuns(
        readdirSync(dir)
          .filter((f) => f.endsWith(".json"))
          .sort()
          .map((file) => ({
            file,
            port: Number(file.split("-")[1]),
            data: JSON.parse(readFileSync(join(dir, file))),
          })),
      ),
      null,
      2,
    ),
  );
}
