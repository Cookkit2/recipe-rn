import React from "react";
import { Platform, View } from "react-native";
import { Button } from "~/components//ui/button";
import { H4 } from "~/components//ui/typography";
import { Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Recipe } from "~/types/Recipe";
import { Edit2Icon, HeartIcon } from "lucide-uniwind";
import CookAction from "~/components/Shared/CookAction";
import { useStartCooking } from "~/hooks/useStartCooking";

export type BottomActionBarProps = {
  recipe: Recipe;
  baseRecipeId: string;
  tailoredRecipeId?: string | null;
  mode: "original" | "tailored";
  hasTailored: boolean;
  canTailor: boolean;
  isTailoring: boolean;
  onTailor: () => void;
  onToggleMode: () => void;
  onEdit?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  placement?: "floating" | "inline";
  hidden?: boolean;
};

const BottomActionBar = ({
  recipe,
  baseRecipeId,
  tailoredRecipeId,
  mode,
  hasTailored,
  canTailor,
  isTailoring,
  onTailor,
  onToggleMode,
  onEdit,
  isFavorite = false,
  onToggleFavorite,
  placement = "floating",
  hidden = false,
}: BottomActionBarProps) => {
  const { bottom, left, right } = useSafeAreaInsets();
  const navigateToCookingSteps = useStartCooking({
    recipeId: baseRecipeId || recipe.id,
    tailoredRecipeId,
    mode,
  });

  const showToggle = hasTailored;
  const toggleLabel = mode === "tailored" ? "View original" : "View tailored";
  const showTailor = canTailor && !hasTailored;
  const showEdit = onEdit !== undefined && mode === "original";
  const showFavorite = onToggleFavorite !== undefined;

  if (hidden) return null;

  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.Spacer />
        {showFavorite && (
          <Stack.Toolbar.Button
            icon={isFavorite ? "heart.fill" : "heart"}
            onPress={onToggleFavorite}
            disabled={isTailoring}
            accessibilityLabel={isFavorite ? "Remove from favorites" : "Add to favorites"}
          />
        )}
        {showEdit && (
          <Stack.Toolbar.Button icon="square.and.pencil" onPress={onEdit} disabled={isTailoring}>
            Edit
          </Stack.Toolbar.Button>
        )}
        {showTailor && (
          <Stack.Toolbar.Button
            icon="sparkles"
            onPress={onTailor}
            disabled={isTailoring}
            accessibilityLabel={isTailoring ? "Tailoring recipe" : "Tailor recipe to ingredients"}
          >
            {isTailoring ? "Tailoring…" : "Tailor"}
          </Stack.Toolbar.Button>
        )}
        {showToggle && (
          <Stack.Toolbar.Button
            icon="arrow.triangle.2.circlepath"
            onPress={onToggleMode}
            disabled={isTailoring}
            accessibilityLabel={toggleLabel}
          >
            {toggleLabel}
          </Stack.Toolbar.Button>
        )}
        <CookAction
          label="Cook"
          accessibilityLabel="Start cooking recipe"
          onPress={navigateToCookingSteps}
        />
        <Stack.Toolbar.Spacer />
      </Stack.Toolbar>
    );
  }

  return (
    <View
      className={
        placement === "inline"
          ? "flex-row flex-wrap items-center justify-center gap-2"
          : "absolute left-0 right-0 pt-3 flex-row items-center justify-center gap-2"
      }
      style={
        placement === "floating"
          ? { bottom: bottom + 8, paddingLeft: left, paddingRight: right, zIndex: 1 }
          : undefined
      }
    >
      {showFavorite && (
        <Button
          size="lg"
          variant="outline"
          className="rounded-full px-4"
          onPress={onToggleFavorite}
          disabled={isTailoring}
          accessibilityLabel={isFavorite ? "Remove from favorites" : "Add to favorites"}
        >
          <HeartIcon
            className={isFavorite ? "text-red-600" : "text-foreground"}
            size={16}
            strokeWidth={2.5}
            fill={isFavorite ? "currentColor" : "none"}
          />
        </Button>
      )}
      {showEdit && (
        <Button
          size="lg"
          variant="outline"
          className="rounded-full px-4"
          onPress={onEdit}
          disabled={isTailoring}
          accessibilityLabel="Edit recipe"
        >
          <H4 className="font-urbanist-semibold">Edit</H4>
          <Edit2Icon className="text-foreground" size={16} strokeWidth={2.5} />
        </Button>
      )}
      {showTailor && (
        <Button
          size="lg"
          variant="outline"
          className="rounded-full px-5"
          onPress={onTailor}
          disabled={isTailoring}
          accessibilityLabel={isTailoring ? "Tailoring recipe" : "Tailor recipe to ingredients"}
        >
          <H4 className="font-urbanist-semibold">{isTailoring ? "Tailoring..." : "Tailor"}</H4>
        </Button>
      )}
      {showToggle && (
        <Button
          size="lg"
          variant="outline"
          className="rounded-full px-5"
          onPress={onToggleMode}
          disabled={isTailoring}
          accessibilityLabel={toggleLabel}
        >
          <H4 className="font-urbanist-semibold">{toggleLabel}</H4>
        </Button>
      )}
      <CookAction
        label="Cook"
        onPress={navigateToCookingSteps}
        accessibilityLabel="Start cooking recipe"
      />
    </View>
  );
};

export default BottomActionBar;
