import React, { useContext } from "react";
import { PixelRatio, Text, View } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import FoldableLayoutView from "../FoldableLayoutView";
import { FoldableGeometryContext } from "~/hooks/FoldableGeometryContext";
import { resolvePaneArrangement, type ContainerGeometry } from "~/hooks/foldable-geometry";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 84, bottom: 34 }),
}));
jest.mock("../GeometryObserver", () => ({
  __esModule: true,
  default: (props: object) => <View {...props} testID="geometry-observer" />,
}));

function Geometry() {
  return <Text testID="geometry">{JSON.stringify(useContext(FoldableGeometryContext))}</Text>;
}

async function renderGeometry() {
  const screen = await render(
    <FoldableLayoutView testID="container">
      <Geometry />
    </FoldableLayoutView>
  );
  const current = () => JSON.parse(screen.getByTestId("geometry").props.children);
  const layout = (width: number, height: number) =>
    fireEvent(screen.getByTestId("container"), "layout", {
      nativeEvent: { layout: { width, height, x: 0, y: 0 } },
    });
  const native = (
    width: number,
    height: number,
    regions: object[] = [],
    insets = { top: 0, left: 0, right: 0, bottom: 0 }
  ) =>
    fireEvent(screen.getByTestId("geometry-observer"), "geometryChange", {
      nativeEvent: { width, height, insets, regions },
    });
  return { current, layout, native };
}

it("rejects stale native frames after resizing and accepts fold-only changes", async () => {
  const { current, layout, native } = await renderGeometry();
  expect(current()).toBeNull();
  await layout(450, 600);
  await native(450, 600);
  // A centered sheet uses its own native safe area, not the window's 84pt rail.
  expect(current().insets.right).toBe(0);
  await layout(951, 669);
  await native(450, 600);
  expect(current()).toMatchObject({ width: 951, height: 669, regions: [] });
  const fold = { kind: "division", isActive: true, x: 460, y: 0, width: 30, height: 669 };
  await native(951, 669, [fold]);
  expect(current().regions).toEqual([fold]);
  await native(951, 669);
  expect(current().regions).toEqual([]);
});

it("preserves the measured hinge and local safe area across fractional UIKit and Yoga rounding", async () => {
  const scale = jest.spyOn(PixelRatio, "get").mockReturnValue(3);
  try {
    const { current, layout, native } = await renderGeometry();
    const insets = { top: 12, left: 4, right: 32, bottom: 20 };
    const fold = { kind: "division", isActive: true, x: 314.5, y: 0, width: 40, height: 951 };
    await native(669, 950.75, [fold], insets);
    await layout(668.75, 951);
    const geometry: ContainerGeometry = current();
    expect(geometry).toMatchObject({ width: 668.75, height: 950.75, insets, regions: [fold] });
    const panes = resolvePaneArrangement(geometry)!;
    expect(panes.primary.x + panes.primary.width).toBe(fold.x);
    expect(panes.secondary.x).toBe(fold.x + fold.width);
    expect(panes.secondary.x + panes.secondary.width).toBe(668.75 - insets.right);
    expect(panes.secondary.y + panes.secondary.height).toBe(950.75 - insets.bottom);

    await layout(669.5, 951);
    expect(current()).toMatchObject({
      width: 669.5,
      height: 951,
      insets: { right: 84 },
      regions: [],
    });
    await layout(951, 668.75);
    await native(669, 950.75, [fold], insets);
    expect(current()).toMatchObject({
      width: 951,
      height: 668.75,
      insets: { right: 84 },
      regions: [],
    });
  } finally {
    scale.mockRestore();
  }
});
