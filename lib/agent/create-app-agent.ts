import { LocalCookingAgent } from "./LocalCookingAgent";
import { supabase } from "~/lib/supabase/supabase-client";
import type { QueryClient } from "@tanstack/react-query";
import { pantryApi } from "~/data/api/pantryApi";
import { pantryQueryKeys } from "~/hooks/queries/pantryQueryKeys";
import { recipeQueryKeys } from "~/hooks/queries/recipeQueryKeys";
import { createCookingAgent } from "./factory";
import type { CookingAgent } from "./types";
import { readDeviceDietProfile } from "./tools/device-diet";
import { withLocalPantry } from "./tools/local-pantry";
import { EMPTY_DIET_PROFILE } from "./tools/planning";
import {
  asCookingSupabase,
  createSignedOutCookingDataClient,
  createSupabaseCookingDataClient,
} from "./tools/supabase-cooking-data";

export function createAppCookingAgent(queryClient?: QueryClient): CookingAgent {
  const cloudData = supabase
    ? createSupabaseCookingDataClient(asCookingSupabase(supabase), readDeviceDietProfile)
    : createSignedOutCookingDataClient(
        "Supabase is not configured, so the assistant cannot read the recipe catalog."
      );
  const data = withLocalPantry(
    {
      ...cloudData,
      getDietProfile: supabase
        ? cloudData.getDietProfile
        : async () => readDeviceDietProfile() ?? EMPTY_DIET_PROFILE,
    },
    pantryApi,
    () => {
      void queryClient?.invalidateQueries({ queryKey: pantryQueryKeys.all });
      void queryClient?.invalidateQueries({ queryKey: recipeQueryKeys.all });
    }
  );
  const cloud = createCookingAgent({ kind: "nebius", data });
  return new LocalCookingAgent(
    {
      listPantry: data.listPantry,
      getDietProfile: async () => readDeviceDietProfile() ?? EMPTY_DIET_PROFILE,
      listRecipes: async () => {
        const { recipeApi } = await import("~/data/api/recipeApi");
        const catalog = await recipeApi.fetchRecommendationCatalog();
        return {
          truncated: false,
          recipes: catalog.map((r) => ({
            id: r.id,
            title: r.title,
            tags: r.tags ?? [],
            allergens: r.allergens ?? [],
            calories: r.calories ?? null,
            protein: r.protein ?? null,
            carbs: r.carbs ?? null,
            fat: r.fat ?? null,
            fiber: r.fiber ?? null,
            servings: r.servings ?? null,
            prepMinutes: r.prepMinutes ?? null,
            cookMinutes: r.cookMinutes ?? null,
            ingredients: r.ingredients,
          })),
        };
      },
    },
    cloud,
    async (query) => {
      if (
        !queryClient?.getQueryData<{ enabled: boolean }>(["featureFlag", "on_device_ai"])?.enabled
      )
        return "other";
      const { requireOptionalNativeModule } = await import("expo-modules-core");
      const native = requireOptionalNativeModule<{
        classifyCookingRequest?: (text: string) => Promise<string>;
      }>("CookkitLayout");
      return native?.classifyCookingRequest?.(query) ?? "other";
    }
  );
}
