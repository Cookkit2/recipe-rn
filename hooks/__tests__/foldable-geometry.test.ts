import {
  clearLayoutRect,
  resolvePaneArrangement,
  type ContainerGeometry,
} from "../foldable-geometry";

const geometry: ContainerGeometry = {
  width: 927,
  height: 716,
  insets: { top: 0, bottom: 34, left: 0, right: 84 },
  regions: [],
};

it("keeps the outer phone display in the existing compact presentation", () => {
  expect(resolvePaneArrangement({ ...geometry, width: 466, height: 678 }, 116)).toBeNull();
});

it("fits the expanded panes inside the toolbar and all four safe-area edges", () => {
  const panes = resolvePaneArrangement(geometry, 116)!;
  expect(panes.axis).toBe("horizontal");
  expect(panes.primary).toEqual({ x: 0, y: 116, width: 409.5, height: 566 });
  expect(panes.secondary.x + panes.secondary.width).toBe(843);
  expect(panes.secondary.y + panes.secondary.height).toBe(682);
});

it("keeps the expanded portrait canvas usable after reserving its vertical system bar", () => {
  const portrait = { ...geometry, width: 669, height: 951 };
  const flat = resolvePaneArrangement(portrait, 116)!;
  expect(flat).not.toBeNull();
  expect(flat.secondary.x + flat.secondary.width).toBe(585);
  const folded = resolvePaneArrangement(
    {
      ...portrait,
      regions: [{ kind: "division", isActive: true, x: 314.5, y: 0, width: 40, height: 951 }],
    },
    116
  )!;
  expect(folded.primary.width).toBe(314.5);
  expect(folded.secondary).toMatchObject({ x: 354.5, width: 230.5 });
});

it("uses the actual off-center vertical fold, without adding the hardware margins again", () => {
  const panes = resolvePaneArrangement(
    {
      ...geometry,
      regions: [{ kind: "division", isActive: true, x: 390, y: 0, width: 40, height: 716 }],
    },
    116
  )!;
  expect(panes.axis).toBe("horizontal");
  expect(panes.primary.x + panes.primary.width).toBe(390);
  expect(panes.secondary.x).toBe(430);
});

it("stacks two independently bounded panes around a tabletop fold", () => {
  const panes = resolvePaneArrangement(
    {
      ...geometry,
      regions: [{ kind: "division", isActive: true, x: 0, y: 350, width: 927, height: 32 }],
    },
    116
  )!;
  expect(panes.axis).toBe("vertical");
  expect(panes.primary).toEqual({ x: 0, y: 116, width: 843, height: 234 });
  expect(panes.secondary).toEqual({ x: 0, y: 382, width: 843, height: 300 });
});

it("ignores an inactive fold and handles a camera appearing without a resize", () => {
  const regions: ContainerGeometry["regions"] = [
    { kind: "division", isActive: false, x: 390, y: 0, width: 40, height: 716 },
    { kind: "occlusion", isActive: true, x: 700, y: 100, width: 50, height: 80 },
  ];
  const before = resolvePaneArrangement(geometry, 116)!;
  const after = resolvePaneArrangement({ ...geometry, regions }, 116)!;
  expect(after.primary).toEqual(before.primary);
  expect(after.secondary.y).toBe(180);
  expect(after.secondary.x).toBe(before.secondary.x);
});

it("does not treat a centered sheet as the full display or inherit its side rail", () => {
  const sheet = { x: 0, y: 0, width: 450, height: 600 };
  expect(clearLayoutRect(sheet, [{ x: 840, y: 0, width: 84, height: 716 }])).toEqual(sheet);
  expect(
    resolvePaneArrangement({
      ...geometry,
      ...sheet,
      insets: {
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
      },
    })
  ).toBeNull();
});

it("keeps a scrolling sheet entirely on one side of a fold and retains a clear bottom", () => {
  expect(
    clearLayoutRect({ x: 0, y: 0, width: 800, height: 700 }, [
      { x: 0, y: 330, width: 800, height: 40 },
      { x: 0, y: 0, width: 800, height: 50 },
    ])
  ).toEqual({ x: 0, y: 370, width: 800, height: 330 });
});
