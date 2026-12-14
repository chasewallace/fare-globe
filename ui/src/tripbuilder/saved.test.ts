import { describe, expect, it } from "vitest";
import { detailHtml, mergeRefs, repoRefs, type SavedRef } from "./saved";

describe("saved trips on every device (committed trips/*.json)", () => {
  const ref = (id: string, label = id): SavedRef => ({ id, label, savedOn: "2026-12-14" });
  it("keeps this device's order and adds committed trips it doesn't have, marked as committed", () => {
    const a = "a".repeat(16), b = "b".repeat(16), c = "c".repeat(16);
    expect(mergeRefs([ref(a), ref(b)], [ref(c), ref(b)])).toEqual([
      { ...ref(a), inRepo: false }, { ...ref(b), inRepo: true }, { ...ref(c), inRepo: true },
    ]);
  });
  it("reads the build's list and ignores a broken or missing one", async () => {
    const ok = (body: unknown) => (async () => ({ ok: true, json: async () => body })) as unknown as typeof fetch;
    const id = "0123456789abcdef";
    expect(await repoRefs(ok([{ id, label: "Lisbon in June", savedOn: "2026-12-14" }, { id: "nope", label: "x" }]))).toEqual([{ id, label: "Lisbon in June", savedOn: "2026-12-14" }]);
    expect(await repoRefs((async () => ({ ok: false })) as unknown as typeof fetch)).toEqual([]);
    expect(await repoRefs((async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toEqual([]);
  });
  it("offers no Remove for a committed trip, since it would come back", () => {
    const id = "0123456789abcdef";
    const m = { ref: { ...ref(id), inRepo: true }, file: null, draftAlert: null, copied: false };
    expect(detailHtml(m)).not.toContain('data-tb="forget"');
    expect(detailHtml({ ...m, ref: ref(id) })).toContain('data-tb="forget"');
  });
});
