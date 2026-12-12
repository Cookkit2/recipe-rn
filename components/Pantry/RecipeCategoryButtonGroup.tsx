import React, { startTransition, useState } from "react";
import { DicesIcon, GlobeIcon, IceCreamConeIcon, MartiniIcon, SoupIcon } from "lucide-uniwind";
import { Button } from "~/components/ui/button";
import { P } from "~/components/ui/typography";
import { ScrollView, View } from "react-native";
import { usePantryStore } from "~/store/PantryContext";
import { useRecipeStore } from "~/store/RecipeContext";
import { useLightColors } from "~/hooks/useColor";
import { useRandomRecipeRecommendation } from "~/hooks/queries/useRecipeQueries";
import { useRouter } from "expo-router";
import { toast } from "sonner-native";
import { Separator } from "../ui/separator";
import ImportRecipeDialog from "./ImportRecipeDialog";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { cn } from "~/lib/utils";

const RECIPE_TAGS: {
  label: string;
  icon: React.JSX.Element;
  tag: string;
}[] = [
  {
    label: "Meal",
    icon: <SoupIcon size={18} strokeWidth={3} />,
    tag: "meal",
  },
  {
    label: "Dessert",
    icon: <IceCreamConeIcon size={18} strokeWidth={3} />,
    tag: "dessert",
  },
  {
    label: "Drink",
    icon: <MartiniIcon size={18} strokeWidth={3} />,
    tag: "drink",
  },
];

export default function RecipeCategoryButtonGroup({
  standalone = false,
}: {
  standalone?: boolean;
}) {
  const { isDualPane } = useFoldableLayout();

  if (isDualPane || standalone) {
    return (
      <View className="flex-row items-center pb-3 pl-3 pr-3">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            padding: 4,
          }}
        >
          {RECIPE_TAGS.map(({ label, icon, tag }) => (
            <DualPaneChipButton key={tag} label={label} icon={icon} tag={tag} />
          ))}
        </ScrollView>
      </View>
    );
  }

  return (
    <View className="mb-0.5">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="flex-row gap-3 px-6"
      >
        {RECIPE_TAGS.map(({ label, icon, tag }) => (
          <SegmentedButton key={tag} label={label} icon={icon} tag={tag} />
        ))}
        {/* <RecipeQuickActions /> */}
      </ScrollView>
    </View>
  );
}

/** Kept for later; the Home category strip currently only shows recipe filters. */
function RecipeQuickActions() {
  const { updateRecipeOpen: updateSelection } = usePantryStore();
  const { selectedRecipeTags } = useRecipeStore();
  const lightColors = useLightColors();
  const router = useRouter();
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);

  // Hook for getting random recipe recommendations
  const { getRandomRecipe, hasRecipes, isLoading } = useRandomRecipeRecommendation({
    categories: selectedRecipeTags.length > 0 ? selectedRecipeTags : undefined,
    maxRecommendations: 20,
  });

  const handleChooseForMe = () => {
    if (isLoading) {
      toast.warning("Loading recipes, please wait...");
      return;
    }

    if (!hasRecipes) {
      toast.warning("No recipes available. Try adding more ingredients!");
      return;
    }

    const randomRecipe = getRandomRecipe();
    if (randomRecipe) {
      // Close the recipe selection panel
      updateSelection(false);
      // Navigate to the random recipe
      router.push(`/recipes/${randomRecipe.id}`);
    } else {
      toast.error("Something went wrong finding a recipe. Please try again.");
    }
  };

  return (
    <>
      <Separator orientation="vertical" className="h-8 self-center bg-border/50" />
      {!isLoading && hasRecipes && (
        <Button
          variant="outline"
          className="rounded-2xl border-continuous flex-row items-center gap-2 border-white/20 bg-transparent"
          onPress={handleChooseForMe}
          accessibilityRole="button"
          accessibilityLabel="Choose a random recipe"
        >
          <DicesIcon color={lightColors.background} size={18} strokeWidth={3} />
          <P
            className="text-lg font-urbanist-semibold leading-snug"
            style={{
              color: lightColors.background,
            }}
          >
            Choose for me!
          </P>
        </Button>
      )}
      <Button
        variant="outline"
        className="rounded-2xl border-continuous flex-row items-center gap-2 border-white/20 bg-transparent"
        onPress={() => setIsImportDialogOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Import recipe from URL"
      >
        <GlobeIcon color={lightColors.background} size={18} strokeWidth={3} />
        <P
          className="text-lg font-urbanist-semibold leading-snug"
          style={{
            color: lightColors.background,
          }}
        >
          Import
        </P>
      </Button>
      <ImportRecipeDialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen} />
    </>
  );
}

const DualPaneChipButton = React.memo(function DualPaneChipButton({
  label,
  icon,
  tag,
}: {
  label: string;
  icon: React.JSX.Element;
  tag: string;
}) {
  const { selectedRecipeTags, updateRecipeTag } = useRecipeStore();
  const isSelected = selectedRecipeTags.includes(tag);

  return (
    <Button
      size="sm"
      containerClassName="shrink-0"
      className={cn(
        "flex-row items-center gap-1 rounded-full border-continuous border border-transparent",
        isSelected ? "bg-foreground/80" : "bg-background border-border"
      )}
      onPress={() => updateRecipeTag(tag)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={`Filter by ${label}`}
      accessibilityState={{ selected: isSelected }}
    >
      {React.cloneElement(icon, {
        size: 16,
        strokeWidth: 2,
        className: cn(isSelected ? "text-background" : "text-foreground"),
      })}
      <P
        className={cn(
          "text-sm font-urbanist-medium tracking-wider",
          isSelected ? "text-background" : "text-foreground"
        )}
      >
        {label}
      </P>
    </Button>
  );
});

const SegmentedButton = React.memo(function SegmentedButton({
  label,
  icon,
  tag,
}: {
  label: string;
  icon: React.JSX.Element;
  tag: string;
}) {
  const { snapToExpanded } = usePantryStore();
  const { selectedRecipeTags, updateRecipeTag } = useRecipeStore();
  const lightColors = useLightColors();

  return (
    <Button
      variant="default"
      className={"rounded-2xl border-continuous flex-row gap-2 items-center"}
      style={{
        backgroundColor: selectedRecipeTags.includes(tag)
          ? lightColors.primary
          : lightColors.mutedForeground,
      }}
      onPress={() => {
        updateRecipeTag(tag);
        startTransition(() => snapToExpanded());
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={`Filter by ${label}`}
      accessibilityState={{ selected: selectedRecipeTags.includes(tag) }}
    >
      {React.cloneElement(icon, {
        style: {
          color: selectedRecipeTags.includes(tag)
            ? lightColors.primaryForeground
            : lightColors.background,
        },
      })}
      <P
        className={"text-lg font-urbanist-semibold leading-snug"}
        style={{
          color: selectedRecipeTags.includes(tag)
            ? lightColors.primaryForeground
            : lightColors.background,
        }}
      >
        {label}
      </P>
    </Button>
  );
});
