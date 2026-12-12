import React from "react";
import { View, Pressable, ActivityIndicator, FlatList } from "react-native";
import { H3, P } from "~/components/ui/typography";
import { Image } from "expo-image";
import type { Recipe } from "~/types/Recipe";

interface RecipeSelectionSheetProps {
  isOpen: boolean;
  onClose: () => void;
  isLoading: boolean;
  recipes: Recipe[];
  onSelect: (recipe: Recipe) => void;
  targetLabel: string;
}

export function RecipeSelectionSheet({
  isOpen,
  onClose,
  isLoading,
  recipes,
  onSelect,
  targetLabel,
}: RecipeSelectionSheetProps) {
  if (!isOpen) return null;

  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      className="absolute inset-x-0 bottom-0 top-0 bg-background/80"
    >
      <View className="absolute bottom-0 left-0 right-0 max-h-[70%] bg-background rounded-t-3xl border-t border-border/20 shadow-2xl">
        {/* Handle Bar */}
        <View className="items-center pt-3 pb-1">
          <View className="w-10 h-1 bg-muted-foreground/30 rounded-full" />
        </View>

        {/* Header */}
        <View className="flex-row items-center justify-between px-6 py-3 border-b border-border/10">
          <View className="flex-1">
            <H3 className="font-bowlby-one">Select Recipe</H3>
            <P className="text-xs text-muted-foreground">{targetLabel}</P>
          </View>
          <Pressable
            onPress={onClose}
            className="min-h-11 min-w-11 justify-center p-2 active:opacity-70"
            accessibilityRole="button"
            accessibilityLabel="Close recipe selection"
          >
            <P className="text-muted-foreground font-urbanist-semibold">Done</P>
          </Pressable>
        </View>

        {/* Recipe List */}
        {isLoading ? (
          <View className="flex-1 items-center justify-center py-12">
            <ActivityIndicator size="large" />
            <P className="mt-4 text-muted-foreground">Loading recipes...</P>
          </View>
        ) : recipes.length === 0 ? (
          <View className="flex-1 items-center justify-center py-12 px-6">
            <P className="text-muted-foreground text-center">No recipes available.</P>
          </View>
        ) : (
          <FlatList
            data={recipes}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onSelect(item)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${item.title} to ${targetLabel}`}
                className="flex-row items-center gap-3 p-3 mb-3 bg-card rounded-xl"
              >
                <Image
                  source={{ uri: item.imageUrl }}
                  style={{ width: 56, height: 56, borderRadius: 10 }}
                  contentFit="cover"
                />
                <View className="flex-1">
                  <P className="font-urbanist-semibold" numberOfLines={2}>
                    {item.title}
                  </P>
                  <P className="text-xs text-muted-foreground mt-1">
                    {item.servings ?? 2} servings
                  </P>
                </View>
              </Pressable>
            )}
            className="flex-1 px-4 pt-4 pb-8"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 32 }}
          />
        )}
      </View>
    </View>
  );
}
