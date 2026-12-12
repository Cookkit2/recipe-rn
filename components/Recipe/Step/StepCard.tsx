import React, { useEffect } from "react";
import ScrollAwarePressable from "~/components/Shared/ScrollAwarePressable";
import Animated, {
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  withSpring,
  useSharedValue,
  withTiming,
  withDelay,
  type SharedValue,
  Easing,
} from "react-native-reanimated";
import type { RecipeIngredient, RecipeStep } from "~/types/Recipe";
import type { StepPageData } from "~/types/Recipe";
import { IngredientsContent } from "./IngredientContent";
import { useRecipeSteps } from "~/store/RecipeStepsContext";
import StepContent from "./StepContent";
import CongratulationsContent from "./CongratulationsContent";
import { CURVES } from "~/constants/curves";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";

const StepCard: React.FC<{
  index: number;
  data: StepPageData;
  animationValue: SharedValue<number>;
}> = ({ data, animationValue, index }) => {
  const { stepPages, currentStep, goToNextStep, goToPreviousStep, recipe } = useRecipeSteps();
  const { isShortViewport, isDualPane } = useFoldableLayout();
  const leftLength = stepPages.length - 1;

  // Falling animation values
  const fallAnimationProgress = useSharedValue(0);
  const randomRotation = useSharedValue(-3 + Math.random() * 6); // Small random rotation for final position
  const pressScale = useSharedValue(1); // Press scale animation

  useEffect(() => {
    // Start the falling animation with a delay based on index
    fallAnimationProgress.value = withDelay(
      index * 200, // Stagger the animation
      withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic) })
    );
  }, [fallAnimationProgress, index]);

  // Press handlers
  const handlePressIn = () => {
    pressScale.value = withTiming(1.02, CURVES["expressive.fast.effects"]);
    randomRotation.value = withTiming(0, CURVES["expressive.fast.effects"]);
  };

  const handlePressOut = () => {
    pressScale.value = withTiming(1, CURVES["expressive.fast.effects"]);
  };

  const cardStyle = useAnimatedStyle(() => {
    // Existing card rotation and scaling based on stack position
    const rotate = interpolate(animationValue.value, [0, leftLength], [0, 15], Extrapolation.CLAMP);

    const scale = interpolate(
      animationValue.value,
      [0, leftLength],
      [1, 0.85],
      Extrapolation.CLAMP
    );

    const translateY = interpolate(
      animationValue.value,
      [0, leftLength],
      [0, 50],
      Extrapolation.CLAMP
    );

    // Falling animation
    const fallY = interpolate(
      fallAnimationProgress.value,
      [0, 1],
      [-1500, 0], // Start from above the screen
      Extrapolation.CLAMP
    );

    const fallScale = interpolate(
      fallAnimationProgress.value,
      [0, 0.8, 1],
      [1.2, 0.95, 1], // Slight bounce effect
      Extrapolation.CLAMP
    );

    const shadowOpacity = interpolate(
      animationValue.value,
      [0, leftLength],
      [0.5, 1],
      Extrapolation.CLAMP
    );

    return {
      transform: [
        { rotateZ: `${rotate + randomRotation.value}deg` }, // Stack rotation + random rotation
        { scale: withSpring(scale * fallScale * pressScale.value) },
        { translateY: withSpring(translateY + fallY) },
      ],
      shadowOpacity: withSpring(shadowOpacity),
    };
  });

  let content = null;

  switch (data.type) {
    case "ingredients":
      content = (
        <IngredientsContent
          ingredients={data.content as RecipeIngredient[]}
          totalSteps={stepPages.length}
        />
      );
      break;
    case "congratulations":
      content = <CongratulationsContent />;
      break;
    case "step":
      content = <StepContent step={data.content as RecipeStep} totalSteps={stepPages.length} />;
      break;
    default: {
      const _: never = data.type;
      break;
    }
  }

  const cardPaddingClass = isShortViewport
    ? "flex-1 px-5 py-6"
    : isDualPane
      ? "flex-1 px-6 py-8"
      : "flex-1 px-8 py-16";

  return (
    <ScrollAwarePressable
      accessible={false}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      className={cardPaddingClass}
    >
      <Animated.View
        className="flex-1 bg-muted rounded-3xl border-continuous shadow-xl"
        style={[cardStyle]}
        shouldRasterizeIOS={true}
        renderToHardwareTextureAndroid={true}
      >
        {content}
        {data.type === "step" && index === currentStep && (
          <>
            {index > 0 && (
              <ScrollAwarePressable
                accessibilityRole="button"
                accessibilityLabel="Previous step"
                style={{ position: "absolute", left: 0, top: "15%", bottom: "15%", width: 44 }}
                onPress={goToPreviousStep}
              />
            )}
            {index < leftLength && (
              <ScrollAwarePressable
                accessibilityRole="button"
                accessibilityLabel="Next step"
                style={{ position: "absolute", right: 0, top: "15%", bottom: "15%", width: 44 }}
                onPress={() => goToNextStep(recipe.servings ?? 1)}
              />
            )}
          </>
        )}
      </Animated.View>
    </ScrollAwarePressable>
  );
};

export default StepCard;
