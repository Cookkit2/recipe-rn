import { Stack } from "expo-router";
import type { CookActionProps } from "./CookAction.types";

/** Both icon and title are required for UIKit's vertical Duo toolbar. */
export default function CookAction(props: CookActionProps) {
  return (
    <Stack.Toolbar.Button
      icon="fork.knife"
      variant="prominent"
      tintColor="#000000"
      style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "600" }}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      onPress={props.onPress}
    >
      {props.label}
    </Stack.Toolbar.Button>
  );
}
