// A decoder for Google Flights `tfs` links, separate from src/gflights.ts so tests don't share its mistakes.
/** Minimal protobuf reader for Google's `tfs`: legs with their date and airports, and the trip type. */
export function decodeTfs(url: string) {
  const tfs = new URL(url).searchParams.get("tfs")!;
  const bin = atob(tfs.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((tfs.length + 3) % 4));
  const buf = [...bin].map((c) => c.charCodeAt(0));
  const read = (b: number[]) => {
    const out: [number, number | number[]][] = [];
    let i = 0;
    const varint = () => { let n = 0, s = 1, x; do { x = b[i++]; n += (x & 127) * s; s *= 128; } while (x & 128); return n; };
    while (i < b.length) {
      const k = varint(), f = Math.floor(k / 8);
      if ((k & 7) === 0) out.push([f, varint()]);
      else { const n = varint(); out.push([f, b.slice(i, i + n)]); i += n; }
    }
    return out;
  };
  const str = (b: number[]) => String.fromCharCode(...b);
  const top = read(buf);
  const legs = top.filter(([f]) => f === 3).map(([, v]) => {
    const l = read(v as number[]);
    const codes = (f: number) => l.filter(([g]) => g === f).map(([, x]) => str(read(x as number[]).find(([g]) => g === 2)![1] as number[]));
    return { date: str(l.find(([f]) => f === 2)![1] as number[]), from: codes(13), to: codes(14) };
  });
  return { legs, kind: top.find(([f]) => f === 19)?.[1] };
}
