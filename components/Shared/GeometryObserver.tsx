import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { ContainerGeometry } from "~/hooks/foldable-geometry";

export default function GeometryObserver(
  _props: ViewProps & { onGeometryChange: (event: NativeSyntheticEvent<ContainerGeometry>) => void }
) {
  return null;
}
