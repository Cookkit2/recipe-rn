import { resolveFoldableLayout } from "../useFoldableLayout";

describe("resolveFoldableLayout", () => {
  it("classifies standard iPhone portrait as compact single-pane", () => {
    const layout = resolveFoldableLayout({ width: 393, height: 852 });
    expect(layout.sizeClass).toBe("compact");
    expect(layout.isDualPane).toBe(false);
    expect(layout.isShortViewport).toBe(false);
    expect(layout.gridColumns).toBe(2);
    expect(layout.dualPaneGridColumns).toBe(2);
  });

  it("classifies iPhone Duo outer cover display (~466x678pt) as compact short viewport", () => {
    const layout = resolveFoldableLayout({ width: 466, height: 678 });
    expect(layout.sizeClass).toBe("compact");
    expect(layout.isDualPane).toBe(false);
    expect(layout.isShortViewport).toBe(true);
    expect(layout.gridColumns).toBe(2);
    expect(layout.heroMaxHeight).toBeLessThanOrEqual(Math.round(678 * 0.42));
  });

  it("classifies iPhone Duo unfolded inner display (~669x890pt) as regular dual-pane", () => {
    const layout = resolveFoldableLayout({ width: 669, height: 890 });
    expect(layout.sizeClass).toBe("regular");
    expect(layout.isDualPane).toBe(true);
    expect(layout.hingeGutter).toBe(24);
    expect(layout.paneWidth).toBe(Math.floor((669 - 24) / 2));
    expect(layout.gridColumns).toBe(3);
    expect(layout.dualPaneGridColumns).toBe(2);
    expect(layout.heroMaxHeight).toBe(Math.round(890 * 0.42));
  });

  it("classifies iPhone Duo unfolded landscape (~890x626pt) as regular dual-pane short viewport", () => {
    const layout = resolveFoldableLayout({ width: 890, height: 626 });
    expect(layout.sizeClass).toBe("regular");
    expect(layout.isDualPane).toBe(true);
    expect(layout.isLandscape).toBe(true);
    expect(layout.isShortViewport).toBe(true);
    expect(layout.gridColumns).toBe(4);
    expect(layout.dualPaneGridColumns).toBe(2);
  });

  it("classifies iPad portrait (768x1024pt) as regular dual-pane", () => {
    const layout = resolveFoldableLayout({ width: 768, height: 1024 });
    expect(layout.sizeClass).toBe("regular");
    expect(layout.isDualPane).toBe(true);
    expect(layout.gridColumns).toBe(3);
  });

  it("keeps Jest default mock dimensions (750x1334, aspect 0.562) in single-pane mode", () => {
    const layout = resolveFoldableLayout({ width: 750, height: 1334 });
    expect(layout.isDualPane).toBe(false);
    expect(layout.sizeClass).toBe("compact");
  });
});
