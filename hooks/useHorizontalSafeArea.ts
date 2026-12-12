import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Insets for screen content below a native header. The scroll view owns vertical insets. */
export function useHorizontalSafeArea() {
  const { left, right } = useSafeAreaInsets();
  return { marginLeft: left, marginRight: right };
}
