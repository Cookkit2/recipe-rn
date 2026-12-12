import { TEST_IDS } from "~/constants/test-ids";
import { Pressable, View } from "react-native";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { SymbolView } from "expo-symbols";
import { useUniwind } from "uniwind";
import useColors from "~/hooks/useColor";
import type { PantryHeaderActionsProps } from "./PantryHeaderActions.types";

/** Keep the glass inside the animated header and give each symbol its own native hit target. */
export default function PantryHeaderActions(props: PantryHeaderActionsProps) {
  const colors = useColors();
  const { theme } = useUniwind();
  const glass = isLiquidGlassAvailable();
  const actions = [
    {
      label: "Search",
      testID: TEST_IDS.home.searchButton,
      symbol: "magnifyingglass",
      onPress: props.onSearch,
    },
    {
      label: "Add ingredient",
      testID: TEST_IDS.home.addIngredientButton,
      symbol: "plus",
      onPress: props.onAdd,
    },
    {
      label: "Profile",
      testID: TEST_IDS.home.profileButton,
      symbol: "person",
      onPress: props.onProfile,
    },
  ] as const;
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      {actions.map(({ label, testID, symbol, onPress }) => (
        <GlassView
          key={label}
          isInteractive
          colorScheme={theme === "dark" ? "dark" : "light"}
          style={{
            borderRadius: 22,
            width: 44,
            height: 44,
            backgroundColor: glass ? undefined : colors.muted,
          }}
        >
          <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={props.disabled}
            onPress={onPress}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <SymbolView name={symbol} size={22} tintColor={colors.foreground} weight="regular" />
            </View>
          </Pressable>
        </GlassView>
      ))}
    </View>
  );
}
