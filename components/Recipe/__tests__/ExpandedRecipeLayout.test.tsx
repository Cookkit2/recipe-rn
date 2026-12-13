import React, { type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { fireEvent, render, within } from "@testing-library/react-native";
import ExpandedRecipeLayout from "../Details/ExpandedRecipeLayout";
import { resolvePaneArrangement, type ContainerGeometry } from "~/hooks/foldable-geometry";

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { ScrollView: require("react-native").ScrollView },
}));
jest.mock("expo-image", () => ({
  Image: (props: object) =>
    React.createElement(require("react-native").View, { ...props, testID: "recipe-photo" }),
}));
jest.mock("expo-router", () => ({
  Link: {
    AppleZoomTarget: ({ children }: { children: React.ReactNode }) =>
      React.createElement(require("react-native").View, { testID: "zoom-target" }, children),
  },
}));
jest.mock("~/components/ui/typography", () => ({ H1: require("react-native").Text }));

const geometry: ContainerGeometry = {
  width: 951,
  height: 669,
  insets: { top: 82, bottom: 34, left: 0, right: 84 },
  regions: [],
};
const recipe = {
  title: "Cold-dressed Indian Lettuce with Sesame Paste",
  imageUrl: "https://example.com/lettuce.jpg",
};

it.each(["flat", "book", "tabletop"])(
  "keeps image/title together and the scrollable details/action in the other safe pane: %s",
  async (pose) => {
    const measured: ContainerGeometry = {
      ...geometry,
      regions:
        pose === "book"
          ? [{ kind: "division", isActive: true, x: 455.5, y: 0, width: 40, height: 669 }]
          : pose === "tabletop"
            ? [{ kind: "division", isActive: true, x: 0, y: 320, width: 951, height: 40 }]
            : [],
    };
    const panes = resolvePaneArrangement(measured)!;
    expect(panes).not.toBeNull();
    const cook = jest.fn();
    const scrollRef = React.createRef<ComponentRef<typeof ScrollView>>();
    const screen = await render(
      <ExpandedRecipeLayout
        recipe={recipe}
        panes={panes}
        scrollRef={scrollRef}
        actions={<Pressable accessibilityLabel="Cook" onPress={cook} />}
      >
        <Text>Ready by 10:47 PM</Text>
        <Text>2 servings</Text>
        <Text>Indian lettuce, sesame paste</Text>
      </ExpandedRecipeLayout>
    );
    const identity = screen.getByTestId("recipe-identity-pane");
    const information = screen.getByTestId("recipe-information-pane");
    expect(within(identity).getByText(recipe.title)).toBeTruthy();
    expect(within(identity).getByTestId("recipe-photo").props.source.uri).toBe(recipe.imageUrl);
    expect(within(identity).queryByText("2 servings")).toBeNull();
    expect(within(information).getByText("2 servings")).toBeTruthy();
    expect(within(information).getByText("Indian lettuce, sesame paste")).toBeTruthy();
    expect(screen.getAllByTestId("zoom-target")).toHaveLength(1);
    expect(screen.getByText(recipe.title).props.numberOfLines).toBeUndefined();

    const identityFrame = StyleSheet.flatten(identity.props.style);
    const informationFrame = StyleSheet.flatten(information.props.style);
    for (const frame of [identityFrame, informationFrame]) {
      expect(frame.top).toBeGreaterThanOrEqual(measured.insets.top);
      expect(frame.left + frame.width).toBeLessThanOrEqual(867);
      expect(frame.top + frame.height).toBeLessThanOrEqual(635);
    }
    if (pose === "tabletop") {
      expect(identityFrame.top + identityFrame.height).toBeLessThanOrEqual(320);
      expect(informationFrame.top).toBeGreaterThanOrEqual(360);
    } else {
      expect(identityFrame.left + identityFrame.width).toBeLessThan(informationFrame.left);
    }
    const imageHeight = StyleSheet.flatten(screen.getByTestId("recipe-photo").props.style).height;
    expect(imageHeight).toBeLessThan(identityFrame.height);
    // Both panes have independent scrolling; the Cook action remains outside the details scroll.
    expect(screen.getByTestId("recipe-identity-scroll")).toBeTruthy();
    const details = screen.getByTestId("recipe-information-scroll");
    expect(details.props.contentInsetAdjustmentBehavior).toBe("never");
    expect(within(details).queryByLabelText("Cook")).toBeNull();
    expect(scrollRef.current).not.toBeNull();
    await fireEvent.press(within(information).getByLabelText("Cook"));
    expect(cook).toHaveBeenCalledTimes(1);
  }
);
