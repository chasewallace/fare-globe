// iPhone keyboard: when the on-screen keyboard opens or changes height, the visual viewport shrinks but the
// page does not, so a field near the bottom of the sheet (the planner's composer, the wishlist field) can end up
// under the keyboard. On each resize of the visual viewport, bring the focused field inside `root` back into
// view. Does nothing where visualViewport is missing (older browsers, tests).

export function keepFieldVisible(root: HTMLElement, win: (Window & typeof globalThis) | undefined = typeof window === "undefined" ? undefined : window): () => void {
  const vv = win?.visualViewport;
  if (!win || !vv) return () => {};
  let frame = 0;
  const onResize = () => {
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(() => {
      const el = win.document.activeElement as HTMLElement | null;
      if (!el || !root.contains(el) || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      const r = el.getBoundingClientRect();
      // only move when the field's bottom edge is below what the keyboard leaves visible
      if (r.bottom > vv.height + vv.offsetTop - 4) el.scrollIntoView({ block: "nearest" });
    });
  };
  vv.addEventListener("resize", onResize);
  return () => vv.removeEventListener("resize", onResize);
}
