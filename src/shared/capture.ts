type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };

// Rounding the origin and length independently can add a pixel at the right
// or bottom edge on a fractional-scale display. Show exactly what we will crop.
export function capturePixels(rect: Rect, viewport: Size, image: Size) {
  const x = Math.round((rect.x * image.width) / viewport.width);
  const y = Math.round((rect.y * image.height) / viewport.height);
  return {
    x,
    y,
    width: Math.min(
      image.width - x,
      Math.round((rect.width * image.width) / viewport.width),
    ),
    height: Math.min(
      image.height - y,
      Math.round((rect.height * image.height) / viewport.height),
    ),
  };
}

// All coordinates are viewport CSS pixels. The text itself reports image pixels.
export function captureLabelPosition(
  rect: Rect,
  label: Size,
  viewport: Size,
  draggingUp: boolean,
) {
  const gap = 6,
    margin = 4;
  const maxLeft = viewport.width - label.width - margin;
  const maxTop = viewport.height - label.height - margin;
  if (maxTop < margin || maxLeft < margin) return null;
  const left = Math.max(margin, Math.min(rect.x, maxLeft));
  const above = rect.y - label.height - gap;
  const below = rect.y + rect.height + gap;
  // Prefer the stationary edge, away from the moving crosshair.
  if (draggingUp && below <= maxTop) return { left, top: below };
  if (above >= margin) return { left, top: above };
  if (below <= maxTop) return { left, top: below };
  const top = Math.max(
    margin,
    Math.min(draggingUp ? rect.y + rect.height - label.height : rect.y, maxTop),
  );
  const right = rect.x + rect.width + gap;
  if (right <= maxLeft) return { left: right, top };
  const before = rect.x - label.width - gap;
  if (before >= margin) return { left: before, top };
  return null;
}
