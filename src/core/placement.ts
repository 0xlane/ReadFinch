export type Point = { x: number; y: number };
export type Bounds = Point & { width: number; height: number };
export type PanelPlacement = Point & {
  width: number;
  maxHeight: number;
  side: "above" | "below";
};

// Keep the edge nearest the pointer fixed as content grows. Reserving a tall
// invisible box above the pointer leaves short results hundreds of pixels away.
export function planPanel(anchor: Point, area: Bounds): PanelPlacement {
  const margin = 8,
    gap = 12;
  const top = Math.ceil(area.y + margin),
    bottom = Math.floor(area.y + area.height - margin);
  const width = Math.min(500, Math.max(1, Math.floor(area.width - margin * 2)));
  const x = Math.round(
    Math.max(
      area.x + margin,
      Math.min(anchor.x + 10, area.x + area.width - width - margin),
    ),
  );
  const below = bottom - anchor.y - gap,
    above = anchor.y - gap - top;
  const side = below >= above ? "below" : "above";
  const y = Math.round(
    Math.max(
      top,
      Math.min(bottom, side === "below" ? anchor.y + gap : anchor.y - gap),
    ),
  );
  return {
    x,
    y,
    width,
    side,
    maxHeight: Math.max(
      1,
      Math.min(680, side === "below" ? bottom - y : y - top),
    ),
  };
}

export function panelBounds(
  plan: PanelPlacement,
  requestedHeight: number,
): Bounds {
  const height = Math.round(
    Math.max(1, Math.min(requestedHeight, plan.maxHeight)),
  );
  return {
    x: plan.x,
    y: plan.side === "above" ? plan.y - height : plan.y,
    width: plan.width,
    height,
  };
}

// Arrange an existing reading window and a new result on the same display.
// On narrow displays stack them so that both titles and controls remain visible.
export function comparisonPanels(
  original: Bounds,
  area: Bounds,
): [PanelPlacement, PanelPlacement] {
  const gap = 10,
    margin = 8;
  const available = area.width - margin * 2;
  const stack = available < 2 * 320 + gap;
  const width = Math.min(
    500,
    stack ? available : Math.floor((available - gap) / 2),
  );
  const maxHeight = Math.min(
    680,
    Math.floor(
      (area.height - margin * 2 - (stack ? gap : 0)) / (stack ? 2 : 1),
    ),
  );
  const x = Math.max(
    area.x + margin,
    Math.min(
      original.x,
      area.x + area.width - margin - (stack ? width : 2 * width + gap),
    ),
  );
  const y = Math.max(
    area.y + margin,
    Math.min(
      original.y,
      area.y + area.height - margin - (stack ? 2 * maxHeight + gap : maxHeight),
    ),
  );
  const first: PanelPlacement = { x, y, width, maxHeight, side: "below" };
  return [
    first,
    {
      ...first,
      x: stack ? x : x + width + gap,
      y: stack ? y + maxHeight + gap : y,
    },
  ];
}
// Coordinates are Electron screen DIPs throughout; do not convert them twice.
export function besideCursor(
  anchor: Point,
  size: { width: number; height: number },
  area: Bounds,
  position: "auto" | "above" | "below" = "auto",
) {
  const margin = 8;
  const width = Math.min(size.width, Math.max(1, area.width - margin * 2));
  const height = Math.min(size.height, Math.max(1, area.height - margin * 2));
  const left = area.x + margin;
  const right = area.x + area.width - margin;
  const beside =
    anchor.x + 10 + width <= right ? anchor.x + 10 : anchor.x - 10 - width;
  const x = Math.max(
    left,
    Math.min(
      position === "auto" ? beside : anchor.x - width / 2,
      right - width,
    ),
  );
  const above = anchor.y - height - (position === "auto" ? 10 : 16);
  const below = anchor.y + 16;
  const preferAbove = position === "above" && above >= area.y + margin;
  let y =
    preferAbove || below + height > area.y + area.height - margin
      ? above
      : below;
  y = Math.max(
    area.y + margin,
    Math.min(y, area.y + area.height - height - margin),
  );
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}
