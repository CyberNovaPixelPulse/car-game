import { simplifyHill, type HillInput } from "./hill192-simplify";

self.onmessage = async (event: MessageEvent<HillInput[]>) => {
  try {
    const results = await simplifyHill(event.data);
    postMessage(results, {
      transfer: results.flatMap((index) => (index ? [index.buffer] : [])),
    });
  } catch {
    postMessage(null);
  }
};
