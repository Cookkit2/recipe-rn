import { useCallback, useMemo, useState } from "react";
import { PixelRatio, StyleSheet, View, type LayoutChangeEvent, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FoldableGeometryContext } from "~/hooks/FoldableGeometryContext";
import type { ContainerGeometry } from "~/hooks/foldable-geometry";
import GeometryObserver from "./GeometryObserver";

/** Measure where content is actually presented, including inside native sheets. */
export default function FoldableLayoutView({ children, onLayout, ...props }: ViewProps) {
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [native, setNative] = useState<ContainerGeometry | null>(null);
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height }
      );
      onLayout?.(event);
    },
    [onLayout]
  );
  const geometry = useMemo(() => {
    if (!size.width || !size.height) return null;
    // UIKit and Yoga can round the same bounds differently. Keep the smaller
    // extent on each axis, without moving the native hinge or camera frames.
    const pixel = 1 / PixelRatio.get();
    if (
      native &&
      Math.abs(native.width - size.width) <= pixel &&
      Math.abs(native.height - size.height) <= pixel
    ) {
      return {
        ...native,
        width: Math.min(native.width, size.width),
        height: Math.min(native.height, size.height),
      };
    }
    // Ignore frames from a previous display during a fold or rotation.
    return { ...size, insets, regions: [] };
  }, [size, native, insets]);

  return (
    <View {...props} onLayout={measure} collapsable={false}>
      <GeometryObserver
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        accessible={false}
        onGeometryChange={(event) => setNative(event.nativeEvent)}
      />
      <FoldableGeometryContext.Provider value={geometry}>
        {children}
      </FoldableGeometryContext.Provider>
    </View>
  );
}
