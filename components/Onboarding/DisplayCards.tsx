import React, { useEffect, useMemo } from "react";
import { View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { dummyPantryItems } from "~/data/dummy/dummy-data";
import OutlinedImage from "~/components/ui/outlined-image";
import RotationCard from "~/components/Shared/RotationCard";

const innerImages = dummyPantryItems.slice(0, 4).map(({ image_url }, i) => ({
  id: `inner-${i.toString()}`,
  url: image_url,
}));

const outerImages = dummyPantryItems.slice(5, 10).map(({ image_url }, i) => ({
  id: `outer-${i.toString()}`,
  url: image_url,
}));

export function usePlacements(
  images: Array<{ id: string; url: any }>,
  magicMultiplier1: number,
  magicMultiplier2: number,
  magicAngle: number
) {
  return useMemo(() => {
    const n = images.length || 1;
    return images.map((img, idx) => {
      // Create varied spacing instead of even distribution
      const baseAngle = (idx / n) * Math.PI * 2;
      const randomOffset = Math.sin((idx + 1) * magicMultiplier1) * magicMultiplier2 * magicAngle;
      const angle = baseAngle + randomOffset;
      return { ...img, angle };
    });
  }, [images, magicMultiplier1, magicMultiplier2, magicAngle]);
}

export interface Placement {
  id: string;
  url: any;
  angle: number;
}

interface OrbitingAvatarsProps {
  placements: Placement[];
  radius: number;
  avatarSize: number;
  center: number;
  orbitStyle: any;
  rotationDegrees: SharedValue<number>;
  size: number;
  imageSize: number;
}

export function OrbitingAvatars({
  placements,
  radius,
  avatarSize,
  center,
  orbitStyle,
  rotationDegrees,
  size,
  imageSize,
}: OrbitingAvatarsProps) {
  return (
    <Animated.View className="absolute inset-0" style={[orbitStyle, { width: size, height: size }]}>
      {placements.map((p, i) => {
        const x = center + radius * Math.cos(p.angle) - avatarSize / 2;
        const y = center + radius * Math.sin(p.angle) - avatarSize / 2;
        return (
          <View
            key={p.id}
            className="absolute rounded-full"
            style={[
              {
                width: avatarSize,
                height: avatarSize,
                left: x,
                top: y,
              },
            ]}
          >
            <RotationCard
              index={i}
              total={placements.length}
              counterRotationValue={rotationDegrees}
            >
              <OutlinedImage source={p.url} size={imageSize} />
            </RotationCard>
          </View>
        );
      })}
    </Animated.View>
  );
}

export default function DisplayCards() {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width * 0.9, height * 0.42, 360);

  const center = size / 2;

  const centerRingRadius = size * 0.15;
  const ring1Radius = size * 0.3;
  const ring2Radius = size * 0.45;

  const outerRadius = size * 0.48;
  const avatarSizeOuter = size * 0.16;

  const innerRadius = size * 0.27;
  const avatarSizeInner = size * 0.12;

  const rotate = useSharedValue(0);
  const pulse = useSharedValue(1);
  const rotationDegrees = useSharedValue(0);

  useEffect(() => {
    rotate.value = withRepeat(withTiming(1, { duration: 48000, easing: Easing.linear }), -1, false);
    pulse.value = withRepeat(
      withTiming(1.12, { duration: 3400, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, [rotate, pulse, rotationDegrees]);

  const ring1Style = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
    opacity: 0.35 + (pulse.value - 1) * 1.2,
  }));

  const ring2Style = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + (pulse.value - 1) * 0.7 }],
    opacity: 0.25 + (pulse.value - 1),
  }));

  const orbitStyle = useAnimatedStyle(() => {
    const degrees = rotate.value * 360;
    rotationDegrees.value = degrees;
    return {
      transform: [
        {
          rotate: `${degrees}deg`,
        },
      ],
    };
  });

  // Precompute angle placements for inner avatars with varied spacing
  const innerPlacements = usePlacements(innerImages, 17.3, 0.5, Math.PI / 6);
  // Precompute angle placements for outer avatars with varied spacing
  const placements = usePlacements(outerImages, 23.7, 0.7, Math.PI / 4);

  return (
    <View className="justify-center self-center" style={[{ width: size, height: size }]}>
      {/* Center Ring */}
      <View
        className="absolute inset-0 bg-primary rounded-full"
        style={[
          {
            width: centerRingRadius * 2,
            height: centerRingRadius * 2,
            left: center - centerRingRadius,
            top: center - centerRingRadius,
          },
        ]}
      />

      {/* Second Outer Rings */}
      <Animated.View
        className="absolute rounded-full bg-primary/60"
        style={[
          ring1Style,
          {
            width: ring1Radius * 2,
            height: ring1Radius * 2,
            left: center - ring1Radius,
            top: center - ring1Radius,
          },
        ]}
      />

      {/* Outest Rings */}
      <Animated.View
        className="absolute rounded-full bg-primary/20"
        style={[
          ring2Style,
          {
            width: ring2Radius * 2,
            height: ring2Radius * 2,
            left: center - ring2Radius,
            top: center - ring2Radius,
          },
        ]}
      />

      {/* Rotating Avatars */}
      <OrbitingAvatars
        placements={placements}
        radius={outerRadius}
        avatarSize={avatarSizeOuter}
        center={center}
        orbitStyle={orbitStyle}
        rotationDegrees={rotationDegrees}
        size={size}
        imageSize={72}
      />

      <OrbitingAvatars
        placements={innerPlacements}
        radius={innerRadius}
        avatarSize={avatarSizeOuter}
        center={center}
        orbitStyle={orbitStyle}
        rotationDegrees={rotationDegrees}
        size={size}
        imageSize={64}
      />
    </View>
  );
}
