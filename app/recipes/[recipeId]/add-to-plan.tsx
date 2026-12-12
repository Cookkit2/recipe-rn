import { useLocalSearchParams } from "expo-router";
import AddToPlanModal from "~/components/Recipe/Details/AddToPlanModal";
import { useRecipeDetailStore } from "~/store/RecipeDetailContext";

/**
 * Add to Plan Route
 *
 * This route displays a modal for selecting a date and meal slot
 * before adding a recipe to the meal plan.
 */
export default function AddToPlanRoute() {
  const { recipeId } = useLocalSearchParams<{ recipeId: string }>();
  const { selectedServings, updateServings } = useRecipeDetailStore();

  if (!recipeId) {
    return null;
  }

  return (
    <AddToPlanModal
      recipeId={recipeId}
      initialServings={selectedServings}
      onSaveServings={updateServings}
    />
  );
}
