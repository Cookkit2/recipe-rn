import { useHorizontalSafeArea } from "~/hooks/useHorizontalSafeArea";
import { useState } from "react";
import { Alert, FlatList, View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner-native";
import { useAuthState } from "~/auth";
import { useCurrentHousehold } from "~/hooks/queries/useHouseholdQueries";
import { useMyRecipes } from "~/hooks/queries/useMyRecipes";
import { isCurrentMember } from "~/data/services/householdScope";
import {
  listHouseholdRecipes,
  publishToHousehold,
  saveHouseholdRecipe,
  removeFromHousehold,
} from "~/data/api/householdCookbook";
import { Button } from "~/components/ui/button";
import { P } from "~/components/ui/typography";
import ScrollAwarePressable from "~/components/Shared/ScrollAwarePressable";

type CookbookAction = {
  id: string;
  kind: "save" | "share" | "remove";
  householdId: string;
  userId: string;
};

export default function HouseholdCookbook() {
  const horizontalInsets = useHorizontalSafeArea();
  const { user } = useAuthState();
  const { data: household } = useCurrentHousehold();
  const householdId = household?.supabaseId;
  const router = useRouter();
  const queries = useQueryClient();
  const [publishing, setPublishing] = useState(false);
  const mine = useMyRecipes();
  const key = ["household", "cookbook", user?.id, householdId];
  const shared = useQuery({
    queryKey: key,
    enabled: !!user && !user.isAnonymous && !!householdId,
    queryFn: () => listHouseholdRecipes(householdId!),
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
  });
  const action = useMutation({
    retry: false,
    mutationFn: async ({ id, kind, householdId, userId }: CookbookAction) => {
      if (kind === "share") return publishToHousehold(householdId, userId, id);
      if (kind === "remove") return removeFromHousehold(householdId, userId, id);
      return saveHouseholdRecipe(householdId, userId, id);
    },
    onSuccess: (saved, request) => {
      if (!isCurrentMember(request.householdId, request.userId)) return;
      if (saved) {
        void queries.invalidateQueries({ queryKey: ["recipes"] });
        router.push({ pathname: "/recipes/[recipeId]", params: { recipeId: saved } });
        return;
      }
      setPublishing(false);
      void shared.refetch();
    },
    onError: (error, request) => {
      if (isCurrentMember(request.householdId, request.userId)) toast.error(error.message);
    },
  });
  // Bind confirmations to the account and household shown when the dialog opened.
  const run = (kind: CookbookAction["kind"], id: string) => {
    if (user && householdId) action.mutate({ id, kind, householdId, userId: user.id });
  };
  const items = publishing
    ? (mine.data ?? []).map((recipe) => ({ id: recipe.id, title: recipe.title, own: false }))
    : (shared.data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        own: row.author_id === user?.id,
      }));
  const query = publishing ? mine : shared;
  return (
    <View className="flex-1 bg-background" style={horizontalInsets}>
      <Stack.Screen options={{ title: "Household cookbook" }} />
      {(!user || !householdId) && (
        <View className="p-6">
          <P>Join a household to open its cookbook.</P>
        </View>
      )}
      {!!user && !!householdId && (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 24, gap: 12, paddingBottom: 64 }}
          onRefresh={() => void query.refetch()}
          refreshing={query.isRefetching}
          ListHeaderComponent={
            <View className="gap-4 mb-3">
              <P>
                {publishing
                  ? "Choose a recipe from My Recipes. Only household members can see it. Members can keep saved copies."
                  : "Tap a recipe to save it to My Recipes and open it."}
              </P>
              <Button
                variant="secondary"
                disabled={action.isPending}
                onPress={() => setPublishing(!publishing)}
              >
                <P>{publishing ? "Back to cookbook" : "Share a recipe"}</P>
              </Button>
            </View>
          }
          ListEmptyComponent={
            <P>
              {query.isPending
                ? "Loading…"
                : query.isError
                  ? "Couldn’t load recipes. Pull down to retry."
                  : publishing
                    ? "Import or favorite a recipe first."
                    : "No recipes shared yet."}
            </P>
          }
          renderItem={({ item }) => (
            <View className="flex-row items-center rounded-2xl bg-muted/50">
              <ScrollAwarePressable
                className="flex-1 p-4"
                disabled={action.isPending}
                accessibilityRole="button"
                accessibilityLabel={
                  publishing ? `Share ${item.title} with household` : `Save and open ${item.title}`
                }
                accessibilityState={{ disabled: action.isPending }}
                onPress={() =>
                  publishing
                    ? Alert.alert("Share with your household?", item.title, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Share",
                          onPress: () => run("share", item.id),
                        },
                      ])
                    : run("save", item.id)
                }
              >
                <P>{item.title}</P>
              </ScrollAwarePressable>
              {item.own && (
                <Button
                  variant="ghost"
                  accessibilityLabel={`Remove ${item.title} from household`}
                  disabled={action.isPending}
                  onPress={() =>
                    Alert.alert("Remove from cookbook?", "Saved copies stay in My Recipes.", [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: () => run("remove", item.id),
                      },
                    ])
                  }
                >
                  <P className="text-destructive">Remove</P>
                </Button>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}
