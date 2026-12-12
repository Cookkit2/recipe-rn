import { useCallback } from "react";
import { useRouter } from "expo-router";
import { storage } from "~/data";
import { RECIPE_COOKED_KEY } from "~/constants/storage-keys";
import { presentPaywallIfNeeded } from "~/utils/subscription-utils";

/** Share the same cooking handoff between the phone toolbar and Duo's primary action. */
export function useStartCooking({
  recipeId,
  tailoredRecipeId,
  mode,
}: {
  recipeId: string;
  tailoredRecipeId?: string | null;
  mode: "original" | "tailored";
}) {
  const router = useRouter();
  return useCallback(async () => {
    const target = {
      pathname: "/recipes/[recipeId]/steps" as const,
      params:
        mode === "tailored"
          ? { recipeId, tailored: "1", tailoredId: tailoredRecipeId || "" }
          : { recipeId },
    };
    if (
      storage.get(RECIPE_COOKED_KEY) !== true ||
      (await presentPaywallIfNeeded({ triggerSource: "recipe_start_cooking" }))
    ) {
      router.push(target);
    }
  }, [router, recipeId, tailoredRecipeId, mode]);
}
