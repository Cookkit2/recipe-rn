import { createContext } from "react";
import type { ContainerGeometry } from "./foldable-geometry";

export const FoldableGeometryContext = createContext<ContainerGeometry | null>(null);
