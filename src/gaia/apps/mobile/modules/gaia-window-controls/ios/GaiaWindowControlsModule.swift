// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import UIKit

/// The parts of the app's window the system covers, such as the window controls an iPad draws over an iPhone app.
public class GaiaWindowControlsModule: Module {
  private let lock = NSLock()
  private var last: [CGRect] = []
  private var view: CoveredFramesView?
  private var observers: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("GaiaWindowControls")

    Events("onChange")

    Function("frames") { () -> [[String: Double]] in
      self.lock.lock()
      defer { self.lock.unlock() }
      return self.last.map(Self.record)
    }

    OnCreate {
      guard #available(iOS 27.1, *) else { return }
      DispatchQueue.main.async { [self] in
        self.watch()
        // The window may not be up yet, and a new scene brings a new one.
        for name in [UIWindow.didBecomeVisibleNotification, UIWindow.didBecomeKeyNotification] {
          self.observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            self?.watch()
          })
        }
      }
    }

    OnDestroy {
      let view = self.view
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
      self.observers = []
      DispatchQueue.main.async { view?.removeFromSuperview() }
    }
  }

  /// Sits in the window itself, behind the app: a full-screen modal takes the app's own views out of the window.
  @available(iOS 27.1, *)
  private func watch() {
    guard view?.window == nil else { return }
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    guard let window = windows.first(where: { $0.windowLevel == .normal && $0.rootViewController != nil && !$0.isHidden }) else { return }
    view?.removeFromSuperview()
    let view = CoveredFramesView(frame: window.bounds)
    view.onFrames = { [weak self] in self?.report($0) }
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.insertSubview(view, at: 0)
    self.view = view
  }

  private func report(_ frames: [CGRect]) {
    lock.lock()
    let changed = frames != last
    last = frames
    lock.unlock()
    if changed { sendEvent("onChange", ["frames": frames.map(Self.record)]) }
  }

  private static func record(_ frame: CGRect) -> [String: Double] {
    ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
  }
}

/// UIKit runs `updateConstraints` again when a region read in it changes.
private final class CoveredFramesView: UIView {
  var onFrames: (([CGRect]) -> Void)?

  override class var requiresConstraintBasedLayout: Bool { true }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    setNeedsUpdateConstraints()
  }

  override func updateConstraints() {
    if #available(iOS 27.1, *), window != nil {
      onFrames?(reservedRegions(kind: .occlusion).map(\.frame))
    }
    super.updateConstraints()
  }
}
