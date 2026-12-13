import React from "react";
import { Button } from "~/components/ui/button";
import { P } from "~/components/ui/typography";
import { View } from "react-native";
import { ArrowUpRightIcon, type LucidePropsWithClassName } from "lucide-uniwind";

export default function ListButton({
  title,
  icon,
  onPress,
  external,
  testID,
}: {
  title: string;
  icon?: (props: LucidePropsWithClassName) => React.ReactNode;
  onPress: () => void;
  external?: boolean;
  testID?: string;
}) {
  const Icon = icon as React.ComponentType<LucidePropsWithClassName>;

  return (
    <Button
      variant="ghost"
      className="flex flex-row justify-start items-center gap-6 px-6"
      size="lg"
      onPress={onPress}
      enableAnimation={false}
      accessibilityRole={external ? "link" : "button"}
      accessibilityLabel={title}
      testID={testID}
      accessibilityHint={external ? `Opens ${title} in a browser` : `Navigates to ${title}`}
    >
      {icon && <Icon className="text-foreground" size={24} strokeWidth={2} />}
      <P className="shrink text-lg font-urbanist-semibold">{title}</P>
      <View className="flex-1" />
      {external && <ArrowUpRightIcon className="text-foreground" size={18} strokeWidth={1.618} />}
    </Button>
  );
}
