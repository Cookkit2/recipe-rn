import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { pantryQueryKeys } from "./pantryQueryKeys";
import { recipeQueryKeys } from "./recipeQueryKeys";
import type { ItemType, PantryItem } from "~/types/PantryItem";
import { pantryApi } from "~/data/api/pantryApi";
import { cancelExpiryNotification, rescheduleExpiryNotification } from "~/lib/notifications";
import { scheduleAchievementCheck } from "~/data/services/backgroundAchievements";
import { log } from "~/utils/logger";

/**
 * Shared cache invalidation logic for pantry mutations.
 *
 * Refreshes local UI immediately and queues achievement checks. Invalidates pantry, recipe recommendations,
 * and available recipes queries.
 */
function invalidateAfterPantryChange(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: pantryQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: recipeQueryKeys.recommendations() });
  void queryClient.invalidateQueries({ queryKey: recipeQueryKeys.available() });
  void queryClient.invalidateQueries({ queryKey: recipeQueryKeys.availability() });
  scheduleAchievementCheck();
}

/**
 * Hook to fetch all pantry items
 *
 * @returns React Query result with pantry items data
 *
 * @remarks
 * staleTime: 30 seconds - balances between freshness and performance
 * gcTime: 5 minutes - keeps cached data available for quick navigation back
 */
export function usePantryItems() {
  const pantryQuery = useQuery({
    queryKey: pantryQueryKeys.items(),
    queryFn: pantryApi.fetchAllPantryItems,
    networkMode: "always", // SQLite reads must also run when the device is offline.
    staleTime: 30 * 1000, // 30 seconds - balance between freshness and performance
    gcTime: 5 * 60 * 1000, // 5 minutes garbage collection
  });

  const namesMissingCategories = useMemo(
    () =>
      Array.from(
        new Set(
          pantryQuery.data
            ?.filter((item) => !item.categories?.length && !item.category)
            .map((item) => item.name)
        )
      ).sort(),
    [pantryQuery.data]
  );

  const { data: ingredientCategories } = useQuery({
    queryKey: pantryQueryKeys.ingredientCategories(namesMissingCategories),
    queryFn: () => pantryApi.fetchIngredientCategories(namesMissingCategories),
    enabled: namesMissingCategories.length > 0,
    networkMode: "online",
    staleTime: 30 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  // Cloud enrichment never controls the list's loading/error state or writes old
  // item snapshots back into the cache after an edit or deletion.
  const data = useMemo(() => {
    if (!ingredientCategories) return pantryQuery.data;
    return pantryQuery.data?.map((item) => {
      if (item.categories?.length || item.category) return item;
      const categories = ingredientCategories[item.name.toLowerCase()];
      if (!categories?.length) return item;
      return { ...item, categories, category: categories[0]?.name ?? "" };
    });
  }, [pantryQuery.data, ingredientCategories]);

  return { ...pantryQuery, data };
}

/**
 * Hook to fetch pantry items filtered by type
 *
 * @param type - The item type to filter by (e.g., "produce", "dairy", "meat", "pantry", or "all")
 * @returns Filtered pantry items of the specified type
 *
 * @remarks
 * This hook uses client-side filtering on the cached pantry items data.
 * When type is "all", returns all items without filtering.
 */
export function usePantryItemsByType(type: ItemType) {
  const { data: allItems, ...rest } = usePantryItems();

  const filteredData = useMemo(() => {
    if (!allItems) return [];
    if (type === "all") return allItems;
    return allItems.filter((item) => item.type === type);
  }, [allItems, type]);

  return {
    ...rest,
    data: filteredData,
  };
}

/**
 * Hook to search pantry items by name
 *
 * @param query - The search term to filter pantry items
 * @returns React Query result with filtered pantry items matching the search term
 *
 * @remarks
 * - Query is disabled until a search term is provided (query.length > 0)
 * - staleTime: 30 seconds for search results
 * - **Performance:** each run calls `fetchAllPantryItems` (full hydration). For typeahead UIs,
 *   prefer `usePantryItems()` plus client-side `filterPantryItemsByName` from `~/utils/filterPantryItemsByName`.
 */
function useSearchPantryItems(query: string) {
  return useQuery({
    queryKey: pantryQueryKeys.search(query),
    queryFn: () => pantryApi.searchPantryItems(query),
    enabled: query.length > 0, // Only run query if there's a search term
    staleTime: 30 * 1000, // 30 seconds for search results
  });
}

/**
 * Hook to get items expiring within a specified number of days
 *
 * @param days - Number of days to look ahead for expiring items (default: 3)
 * @returns React Query result with pantry items expiring soon
 *
 * @remarks
 * staleTime: 5 minutes - expiry status changes infrequently
 */
function useExpiringItems(days: number = 3) {
  return useQuery({
    queryKey: pantryQueryKeys.expiring(days),
    queryFn: () => pantryApi.getExpiringItems(days),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}

/**
 * Mutation hook to add a single pantry item
 *
 * @returns React Query mutation for adding a pantry item
 */
function useAddPantryItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: pantryApi.addPantryItem,
    onSuccess: () => invalidateAfterPantryChange(queryClient),
  });
}

/**
 * Mutation hook to add multiple pantry items at once
 *
 * @returns React Query mutation for adding an array of pantry items
 */
function useAddPantryItems() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: pantryApi.addPantryItems,
    onSuccess: () => invalidateAfterPantryChange(queryClient),
  });
}

/**
 * Mutation hook to add multiple pantry items with metadata (categories, synonyms)
 *
 * @returns React Query mutation for adding pantry items with additional metadata
 *
 * @remarks
 * Use this when adding pantry items that have category tags and synonyms for better ingredient matching.
 */
export function useAddPantryItemsWithMetadata() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: pantryApi.addPantryItemsWithMetadata,
    onSuccess: () => invalidateAfterPantryChange(queryClient),
  });
}

/**
 * Mutation hook to update an existing pantry item
 *
 * @returns React Query mutation for updating a pantry item
 *
 * @remarks
 * Updates the item in cache optimistically and reschedules expiry notifications if the item has an expiry date.
 */
export function useUpdatePantryItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<PantryItem> }) =>
      pantryApi.updatePantryItem(id, updates),
    onSuccess: async (updatedItem) => {
      queryClient.setQueryData<PantryItem[]>(pantryQueryKeys.items(), (oldData) => {
        if (!oldData) return oldData;
        if (updatedItem.depleted) return oldData.filter((item) => item.id !== updatedItem.id);
        return oldData.map((item) => (item.id === updatedItem.id ? updatedItem : item));
      });

      queryClient.invalidateQueries({ queryKey: pantryQueryKeys.expiring() });
      invalidateAfterPantryChange(queryClient);
      const reminder = updatedItem.depleted
        ? cancelExpiryNotification(updatedItem.id)
        : rescheduleExpiryNotification(updatedItem);
      void reminder.catch((error) => log.warn("Expiry reminder update failed", error));
    },
  });
}

/**
 * Mutation hook to delete a pantry item
 *
 * @returns React Query mutation for deleting a pantry item
 *
 * @remarks
 * Removes the item from cache and cancels any scheduled expiry notifications.
 */
export function useDeletePantryItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: pantryApi.deletePantryItem,
    onSuccess: async (_, deletedId) => {
      queryClient.setQueryData<PantryItem[]>(pantryQueryKeys.items(), (oldData) => {
        if (!oldData) return oldData;
        return oldData.filter((item) => item.id !== deletedId);
      });

      queryClient.invalidateQueries({ queryKey: pantryQueryKeys.expiring() });
      invalidateAfterPantryChange(queryClient);
      void cancelExpiryNotification(deletedId).catch((error) =>
        log.warn("Expiry reminder cancellation failed", error)
      );
    },
  });
}

/**
 * Hook to manually refresh pantry data
 *
 * @returns Object containing a refresh function
 *
 * @remarks
 * Call `refresh()` to invalidate and refetch all pantry queries.
 * Useful after making changes outside of the mutation hooks.
 */
export function useRefreshPantryItems() {
  const queryClient = useQueryClient();

  const refresh = () => {
    return queryClient.invalidateQueries({
      queryKey: pantryQueryKeys.all,
    });
  };

  return { refresh };
}
