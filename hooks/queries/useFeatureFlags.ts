import { useQuery } from "@tanstack/react-query";
import { reviewApi } from "~/data/supabase-api/ReviewApi";

export function useFeatureFlag(key: string) {
  const { data, isLoading, isSuccess } = useQuery({
    queryKey: ["featureFlag", key],
    networkMode: "always",
    queryFn: () => reviewApi.fetchFeatureFlag(key),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  // A failed refresh can leave the previous result in the query cache.
  return {
    enabled: data?.enabled ?? false,
    isLoading,
    isAvailable: isSuccess && data?.isAvailable === true,
  };
}
