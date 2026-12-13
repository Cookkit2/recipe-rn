import { Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { H4, P } from "~/components/ui/typography";
import type { PantryCardItem } from "~/types/PantryItem";
import { Link } from "expo-router";
import OutlinedImage from "~/components/ui/outlined-image";
import * as Haptics from "expo-haptics";
import useColors from "~/hooks/useColor";
import useButtonAnimation from "~/hooks/animation/useButtonAnimations";
import { usePantryStore } from "~/store/PantryContext";
import ShapeContainer from "~/components/Shared/Shapes/ShapeContainer";
import { memo } from "react";

const IngredientItemCard = ({
  item,
  index,
  numColumns = 2,
}: {
  item: PantryCardItem;
  index: number;
  numColumns?: number;
}) => {
  const colors = useColors();

  const { animatedStyle, roundedStyle, onPressIn, onPressOut } = useButtonAnimation(true, 24);
  const { isRecipeOpen, updateRecipeOpen } = usePantryStore();

  const debouncedPress = () => {
    if (isRecipeOpen) {
      updateRecipeOpen(false);
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  return (
    <Animated.View
      style={[animatedStyle, { maxWidth: `${100 / numColumns}%` }]}
      className="p-3 flex-1"
    >
      <Link href={`/ingredient/${item.id}`} asChild>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[item.name, item.quantity, item.unit]
            .filter((v) => v != null)
            .join(" ")}
          accessibilityHint={`View details for ${item.name}`}
          onPress={debouncedPress}
          onPressIn={() => {
            if (onPressIn && !isRecipeOpen) {
              onPressIn();
            }
          }}
          onPressOut={() => {
            if (onPressOut && !isRecipeOpen) {
              onPressOut();
            }
          }}
        >
          <Link.AppleZoom>
            <Animated.View
              collapsable={false}
              className="w-full relative rounded-3xl flex items-center justify-center border-continuous aspect-square overflow-hidden"
              style={roundedStyle}
            >
              {/* Keep the colored surface inside the snapshot of the transparent cutout. */}
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: item.background_color || colors.muted },
                ]}
              />
              {item.image_url ? (
                <OutlinedImage source={item.image_url} size={64} />
              ) : (
                <ShapeContainer
                  index={index}
                  width={64}
                  height={64}
                  text="?"
                  textClassname="text-3xl text-foreground/70 leading-[2]"
                  color={colors.border}
                  collapsable={false}
                />
              )}
            </Animated.View>
          </Link.AppleZoom>
          <View className="mt-2">
            <H4 className="opacity-80 mb-[0.5] font-urbanist-regular">{item.name}</H4>
            <P className="text-muted-foreground font-urbanist-medium">
              {item.quantity} {item.unit}
            </P>
          </View>
        </Pressable>
      </Link>
    </Animated.View>
  );
};

export default memo(IngredientItemCard, (prevProps, nextProps) => {
  // Only re-render if these specific props change
  return (
    prevProps.item.id === nextProps.item.id &&
    prevProps.item.name === nextProps.item.name &&
    prevProps.item.quantity === nextProps.item.quantity &&
    prevProps.item.unit === nextProps.item.unit &&
    prevProps.item.image_url === nextProps.item.image_url &&
    prevProps.item.background_color === nextProps.item.background_color &&
    prevProps.index === nextProps.index &&
    prevProps.numColumns === nextProps.numColumns
  );
});
