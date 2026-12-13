import { useContext, useMemo } from "react";
import { useWindowDimensions } from "react-native";
import { FoldableGeometryContext } from "./FoldableGeometryContext";
import { resolvePaneArrangement, type ContainerGeometry } from "./foldable-geometry";

export type FoldableSizeClass = "compact" | "regular";

export interface FoldableLayout {
  width: number;
  height: number;
  /** "regular" when the window behaves like an unfolded iPhone Duo (~626-669pt+) or tablet canvas. */
  sizeClass: FoldableSizeClass;
  /** True when the container can accommodate two usable panes around its reserved regions. */
  isDualPane: boolean;
  /** True on the 5.4" outer iPhone Duo screen (~678pt tall) or half-folded tabletop postures. */
  isShortViewport: boolean;
  /** True when width exceeds height (e.g. unfolded landscape or tabletop half-pane). */
  isLandscape: boolean;
  /** Legacy visual spacing for screens without a measured boundary; not a hardware fold frame. */
  hingeGutter: number;
  /** Narrower measured pane width (or legacy estimated width outside a boundary). */
  paneWidth: number;
  /** Responsive column count for full-width recipe/ingredient grids (2 on compact, 3-4 on regular). */
  gridColumns: number;
  /** Responsive column count for grids placed inside one half of a dual-pane split. */
  dualPaneGridColumns: number;
  /** Clamped hero image height so square `windowWidth` heroes never swallow unfolded/landscape screens. */
  heroMaxHeight: number;
  /** Native reserved regions in the measured container, when it owns a boundary. */
  geometry: ContainerGeometry | null;
}

/**
 * Pure layout resolver for iPhone Duo (outer 5.4" compact display, inner 7.6" unfolded
 * book display, tabletop postures) and iPad/tablet viewports.
 *
 * Note: React Native's default Jest environment reports `{ width: 750, height: 1334 }`
 * (aspect ratio ~0.562, iPhone 6 pixel dimensions). Requiring an aspect ratio >= 0.62
 * alongside `width >= 600` accurately identifies unfolded book-style foldables (~0.70+)
 * and tablets (~0.65-1.33) without false-positiving tall narrow phone pixel dimensions.
 */
export function resolveFoldableLayout({
  width,
  height,
  geometry = null,
}: {
  width: number;
  height: number;
  geometry?: ContainerGeometry | null;
}): FoldableLayout {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const aspectRatio = safeWidth / safeHeight;

  const panes = geometry ? resolvePaneArrangement(geometry) : null;
  const isDualPane = geometry
    ? panes !== null
    : safeWidth >= 600 && safeHeight >= 520 && aspectRatio >= 0.62;
  const sizeClass: FoldableSizeClass = isDualPane ? "regular" : "compact";
  const isShortViewport = safeHeight < 720;
  const isLandscape = safeWidth > safeHeight;
  const hingeGutter = isDualPane ? 24 : 0;
  const paneWidth = panes
    ? Math.min(panes.primary.width, panes.secondary.width)
    : isDualPane
      ? Math.floor((safeWidth - hingeGutter) / 2)
      : safeWidth;

  const gridColumns = !isDualPane ? 2 : safeWidth >= 850 ? 4 : 3;
  const dualPaneGridColumns = paneWidth >= 460 ? 3 : 2;
  const heroMaxHeight = Math.min(safeWidth, Math.max(220, Math.round(safeHeight * 0.42)));

  return {
    width: safeWidth,
    height: safeHeight,
    sizeClass,
    isDualPane,
    isShortViewport,
    isLandscape,
    hingeGutter,
    paneWidth,
    gridColumns,
    dualPaneGridColumns,
    heroMaxHeight,
    geometry,
  };
}

export function useFoldableLayout(): FoldableLayout {
  const window = useWindowDimensions();
  const geometry = useContext(FoldableGeometryContext);
  const { width, height } = geometry ?? window;
  return useMemo(
    () => resolveFoldableLayout({ width, height, geometry }),
    [width, height, geometry]
  );
}

export default useFoldableLayout;
