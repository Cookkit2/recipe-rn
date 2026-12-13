export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface ReservedRegion extends LayoutRect {
  kind: "division" | "occlusion";
  isActive: boolean;
}

export interface ContainerGeometry {
  width: number;
  height: number;
  insets: LayoutInsets;
  regions: readonly ReservedRegion[];
}

export interface PaneArrangement {
  axis: "horizontal" | "vertical";
  primary: LayoutRect;
  secondary: LayoutRect;
}

function intersection(a: LayoutRect, b: LayoutRect): LayoutRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Largest rectangular area clear of camera/fold regions, in container coordinates. */
export function clearLayoutRect(rect: LayoutRect, obstacles: readonly LayoutRect[]): LayoutRect {
  let candidates = [rect];
  for (const obstacle of obstacles) {
    candidates = candidates.flatMap((candidate) => {
      const overlap = intersection(candidate, obstacle);
      if (!overlap) return [candidate];
      return [
        { ...candidate, height: overlap.y - candidate.y },
        {
          ...candidate,
          y: overlap.y + overlap.height,
          height: candidate.y + candidate.height - overlap.y - overlap.height,
        },
        { ...candidate, width: overlap.x - candidate.x },
        {
          ...candidate,
          x: overlap.x + overlap.width,
          width: candidate.x + candidate.width - overlap.x - overlap.width,
        },
      ].filter(({ width, height }) => width > 0 && height > 0);
    });
  }
  return (
    candidates.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? {
      ...rect,
      width: 0,
      height: 0,
    }
  );
}

export function safeContentRect(geometry: ContainerGeometry, headerBottom = 0): LayoutRect {
  const { width, height, insets } = geometry;
  const top = Math.max(insets.top, headerBottom);
  return {
    x: insets.left,
    y: top,
    width: Math.max(0, width - insets.left - insets.right),
    height: Math.max(0, height - top - insets.bottom),
  };
}

/**
 * Yoga owns these custom RN panes, so consume UIKit's actual reserved-region
 * frames at this boundary. A native arrangement controller cannot size Yoga's
 * recycled children. No pose/model guesses or fabricated hinge dimensions.
 */
export function resolvePaneArrangement(
  geometry: ContainerGeometry,
  headerBottom = 0
): PaneArrangement | null {
  const bounds = safeContentRect(geometry, headerBottom);
  const occlusions = geometry.regions.filter((r) => r.isActive && r.kind === "occlusion");
  const divisions = geometry.regions.filter((r) => r.isActive && r.kind === "division");
  const division = divisions
    .map((r) => intersection(bounds, r))
    .find((r) => r && (r.height >= bounds.height * 0.8 || r.width >= bounds.width * 0.8));

  let arrangement: PaneArrangement;
  if (division) {
    if (division.height > division.width) {
      arrangement = {
        axis: "horizontal",
        primary: { ...bounds, width: division.x - bounds.x },
        secondary: {
          ...bounds,
          x: division.x + division.width,
          width: bounds.x + bounds.width - division.x - division.width,
        },
      };
    } else {
      arrangement = {
        axis: "vertical",
        primary: { ...bounds, height: division.y - bounds.y },
        secondary: {
          ...bounds,
          y: division.y + division.height,
          height: bounds.y + bounds.height - division.y - division.height,
        },
      };
    }
  } else {
    // A visual gutter on a flat display, not a reserved hardware region.
    if (bounds.width < 560 || bounds.height < 400) return null;
    const width = (bounds.width - 24) / 2;
    arrangement = {
      axis: "horizontal",
      primary: { ...bounds, width },
      secondary: { ...bounds, x: bounds.x + width + 24, width },
    };
  }

  arrangement.primary = clearLayoutRect(arrangement.primary, [...divisions, ...occlusions]);
  arrangement.secondary = clearLayoutRect(arrangement.secondary, [...divisions, ...occlusions]);
  // Keep each independently scrollable pane usable, including tabletop poses.
  if ([arrangement.primary, arrangement.secondary].some((r) => r.width < 220 || r.height < 180)) {
    return null;
  }
  return arrangement;
}
