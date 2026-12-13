// Sample-data adapter: answers /api/* paths from ui/fixtures/*.json, the way the static snapshot does.
// Loaded lazily, only in fixtures mode. asOf is shifted to "2h ago" so the age text looks real.
import { createStaticApi } from "./static-api";

const files = import.meta.glob("../fixtures/*.json");

async function load<T>(name: string): Promise<T | null> {
  const key = `../fixtures/${name}.json`;
  const loader = files[key];
  if (!loader) return null;
  const mod = (await loader()) as { default: T };
  return structuredClone(mod.default);
}

const asOf = () => new Date(Date.now() - 2 * 3600 * 1000).toISOString();
const handle = createStaticApi(load, asOf);

export async function handleFixture(path: string): Promise<unknown> {
  // Simulate a little network latency so loading states are exercised.
  await new Promise((r) => setTimeout(r, 120));
  return handle(path);
}
