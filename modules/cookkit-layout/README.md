# Container and fold geometry

`FoldableLayoutView` measures the React Native container that owns the content.
The local iOS module reports its safe-area insets and Apple's reserved regions
(camera occlusions and fold divisions), in that same coordinate system.

On iOS 27.1+, region reads occur in `updateConstraints()`, so UIKit invalidates
them when a region activates without a bounds change. The API's frames already
include interaction margins. Inactive regions never hide content. Earlier iOS
versions and Android/web use measured container sizes and safe-area insets.

Cookkit's Home panes are Yoga-managed React Native views, including an Expo UI
recycler. A native arrangement controller must not independently resize those
children behind Yoga's back. Instead the custom boundary consumes the native
frames: panes stay left/right around a vertical fold, top/bottom around a
horizontal fold, and inside the local safe area. The boundary sits outside
scroll views. The visual gap on a flat display is not a hardware hinge estimate.

Expanded Home shares the existing recommendation query, category filters,
scroll-aware presses and native image zoom. Its first result is featured and is
excluded from the two-column suggestions below. Compact Home keeps its drawer.
The Preferences sheet has its own boundary and safe-area provider, so a centered
sheet doesn't inherit the underlying window's vertical system bar.

Build with Xcode 27.1 or later for the reserved-region APIs. Native changes
require `pod install` and rebuilding the development client; runtime availability
checks retain support for earlier iOS versions.
Test closed/open/partially folded, rotated, active camera, recipe return,
category filtering, and the bottom of each scrolling pane and sheet.

References:

- https://developer.apple.com/documentation/technologyoverviews/preparing-your-app-for-iphone-duo
- https://developer.apple.com/documentation/uikit/uiview/reservedregion
