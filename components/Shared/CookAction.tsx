import { View } from "react-native";
import { UtensilsCrossedIcon } from "lucide-uniwind";
import { Button } from "~/components/ui/button";
import { H4 } from "~/components/ui/typography";
import type { CookActionProps } from "./CookAction.types";

export default function CookAction(props: CookActionProps) {
  return (
    <Button
      size="lg"
      className="rounded-2xl border-continuous bg-foreground"
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
    >
      <View className="flex-row items-center gap-2 justify-center">
        <UtensilsCrossedIcon className="text-background" size={18} strokeWidth={3} />
        <H4 className="font-urbanist-bold text-background">{props.label}</H4>
      </View>
    </Button>
  );
}
