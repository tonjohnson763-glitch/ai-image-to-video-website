type Point = { x: number; y: number };
type View = Point & { k: number };
type Input = Pick<PointerEvent, "pointerId" | "clientX" | "clientY">;
type NodePosition = Point & { id: string };

export function canvasGestures(io: {
  view: () => View;
  origin: () => Point;
  pan: (v: View) => void;
  drag: (node: NodePosition & { moved: boolean }, dx: number, dy: number) => void;
}) {
  const points = new Map<number, Point>();
  let view: View;
  let start: Point;
  let distance = 0;
  let node: (NodePosition & { moved: boolean }) | undefined;
  let frame: number | undefined;

  function geometry() {
    const [a, b] = points.values();
    if (!b) return { center: a, dist: 0 };
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }

  function render() {
    frame = undefined;
    const { center, dist } = geometry();
    const dx = center.x - start.x, dy = center.y - start.y;
    if (node) {
      io.drag(node, dx / view.k, dy / view.k);
      return;
    }
    const k = distance ? Math.min(2.5, Math.max(0.2, view.k * dist / distance)) : view.k;
    const origin = io.origin();
    const scale = k / view.k;
    view = {
      k,
      x: view.x + dx + (start.x - origin.x - view.x) * (1 - scale),
      y: view.y + dy + (start.y - origin.y - view.y) * (1 - scale),
    };
    start = center;
    distance = dist;
    io.pan(view);
  }

  function flush() {
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    render();
  }

  function reset() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    points.clear();
    node = undefined;
  }

  function end(e: Input) {
    if (!points.has(e.pointerId)) return;
    flush();
    points.delete(e.pointerId);
    if (!points.size) reset();
    else {
      start = geometry().center;
      distance = 0;
    }
  }

  return {
    reset, end,
    down(e: Input, target: HTMLElement, item?: NodePosition) {
      if (points.size >= 2 || (points.size && (node || item))) return false;
      flush();
      if (!points.size) view = io.view();
      node = item && { ...item, moved: false };
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ({ center: start, dist: distance } = geometry());
      // Window listeners also handle missing or rejected capture.
      try { target.setPointerCapture?.(e.pointerId); } catch { /* detached target */ }
      return true;
    },
    move(e: Input) {
      if (!points.has(e.pointerId)) return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      frame ??= requestAnimationFrame(render);
    },
  };
}
