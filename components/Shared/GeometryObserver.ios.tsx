import { requireNativeViewManager, requireOptionalNativeModule } from "expo-modules-core";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { ContainerGeometry } from "~/hooks/foldable-geometry";

interface Props extends ViewProps {
  onGeometryChange: (event: NativeSyntheticEvent<ContainerGeometry>) => void;
}

// Older dev clients keep the measured RN fallback until the native rebuild.
const NativeObserver = requireOptionalNativeModule("CookkitLayout")
  ? requireNativeViewManager<Props>("CookkitLayout")
  : null;

export default function GeometryObserver(props: Props) {
  return NativeObserver ? <NativeObserver {...props} /> : null;
}
