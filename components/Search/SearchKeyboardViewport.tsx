import type { ReactNode } from "react";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";

/** Both modes can mount after the keyboard is open; use the root's live height. */
export function SearchKeyboardViewport({
  children,
  testID,
}: {
  children: ReactNode;
  testID?: string;
}) {
  const { height } = useReanimatedKeyboardAnimation();
  const style = useAnimatedStyle(() => ({
    paddingBottom: Math.max(0, -height.value),
  }));
  return (
    <Animated.View testID={testID} style={[{ flex: 1 }, style]}>
      {children}
    </Animated.View>
  );
}
