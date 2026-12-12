import ExpoModulesCore
import UIKit

public class CookkitLayoutModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CookkitLayout")
    View(CookkitGeometryView.self) {
      Events("onGeometryChange")
    }
  }
}

/// Observes the same container that Yoga lays out, rather than UIScreen bounds.
/// React owns its children and scrolling; this view only reports hardware geometry.
final class CookkitGeometryView: ExpoView {
  let onGeometryChange = EventDispatcher()
  private var lastGeometry: NSDictionary?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    setNeedsUpdateConstraints()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    setNeedsUpdateConstraints()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsUpdateConstraints()
  }

  override func updateConstraints() {
    // UIKit tracks reserved-region reads here and invalidates constraints when
    // the fold/camera changes even if the view's bounds have not changed.
    var regions = [[String: Any]]()
    if #available(iOS 27.1, *) {
      for (kind, label) in [(UIView.ReservedRegion.Kind.division, "division"), (.occlusion, "occlusion")] {
        for region in reservedRegions(kind: kind, options: .includeInactive) {
          // The frame already includes Apple's interaction margins.
          regions.append([
            "kind": label,
            "isActive": region.isActive,
            "x": region.frame.minX,
            "y": region.frame.minY,
            "width": region.frame.width,
            "height": region.frame.height
          ])
        }
      }
    }
    super.updateConstraints()

    guard window != nil, bounds.width > 0, bounds.height > 0 else { return }
    let payload: [String: Any] = [
      "width": bounds.width,
      "height": bounds.height,
      "insets": [
        "top": safeAreaInsets.top, "bottom": safeAreaInsets.bottom,
        "left": safeAreaInsets.left, "right": safeAreaInsets.right
      ],
      "regions": regions
    ]
    let snapshot = payload as NSDictionary
    guard lastGeometry != snapshot else { return }
    lastGeometry = snapshot
    onGeometryChange(payload)
  }
}
