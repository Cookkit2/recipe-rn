import React, { useContext } from "react";
import { Text, View } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import FoldableLayoutView from "../FoldableLayoutView";
import { FoldableGeometryContext } from "~/hooks/FoldableGeometryContext";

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

it("rejects stale native frames after resizing and accepts fold-only changes", async () => {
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
  const native = (width: number, height: number, regions: object[] = []) =>
    fireEvent(screen.getByTestId("geometry-observer"), "geometryChange", {
      nativeEvent: { width, height, insets: { top: 0, left: 0, right: 0, bottom: 0 }, regions },
    });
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
