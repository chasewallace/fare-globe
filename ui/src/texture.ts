// Base-map texture size. iPhone gets the 2048 map: Safari exposes no deviceMemory and every iPhone
// reports devicePixelRatio >= 2, so the old rule handed iPhones the 4096 map (a 32 MB canvas plus its
// GPU copy), which invites WebGL context loss under memory pressure.
export interface DeviceHints {
  userAgent: string;
  devicePixelRatio?: number;
  deviceMemory?: number;
}

export const isIPhone = (ua: string) => /\b(iPhone|iPod)\b/.test(ua);

export function textureWidthFor(h: DeviceHints): 2048 | 4096 {
  if (isIPhone(h.userAgent)) return 2048;
  if (h.deviceMemory && h.deviceMemory < 3) return 2048;
  return (h.devicePixelRatio || 1) >= 2 ? 4096 : 2048;
}
