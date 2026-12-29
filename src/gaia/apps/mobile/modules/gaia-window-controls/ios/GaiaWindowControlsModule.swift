// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import UIKit

/// The parts of the app's window the system covers, such as the window controls an iPad draws over an iPhone app.
public class GaiaWindowControlsModule: Module {
  private let lock = NSLock()
  private var last = WindowReport()
  private var view: CoveredFramesView?
  private var observers: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("GaiaWindowControls")

    Events("onWindowControlsChange")

    Function("report") { () -> [String: Any?] in
      self.lock.lock()
      defer { self.lock.unlock() }
      return self.last.record
    }

    OnCreate {
      guard #available(iOS 26.0, *) else { return }
      // Set before the app's script can ask, so its first frame already leaves the room.
      if System.isPadModel { self.last = WindowReport(expected: true) }
      DispatchQueue.main.async { [self] in
        self.follow()
        // The window may not be up yet, and a new scene brings a new one.
        for name in [UIWindow.didBecomeVisibleNotification, UIWindow.didBecomeKeyNotification, UIScene.didActivateNotification] {
          self.observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.follow() }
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

  /// Asked again at each window event: UIKit's early answer about the device may not be its last.
  @available(iOS 26.0, *)
  @MainActor private func follow() {
    let isPad = System.isPad
    guard isPad || System.saysWhatIsCovered else { return }
    if isPad, last == WindowReport() { report(WindowReport(expected: true)) }
    watch()
  }

  /// Sits in the window itself, behind the app: a full-screen modal takes the app's own views out of the window.
  @available(iOS 26.0, *)
  private func watch() {
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    if let view, let window = view.window, windows.contains(window) {
      view.setNeedsLayout()
      return
    }
    guard let window = windows.first(where: { $0.windowLevel == .normal && $0.rootViewController != nil && !$0.isHidden }) else { return }
    view?.removeFromSuperview()
    let view = CoveredFramesView(frame: window.bounds)
    view.onReport = { [weak self] in self?.report($0) }
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.insertSubview(view, at: 0)
    self.view = view
  }

  private func report(_ report: WindowReport) {
    lock.lock()
    let changed = report != last
    last = report
    lock.unlock()
    if changed { sendEvent("onWindowControlsChange", report.record) }
  }
}

private struct WindowReport: Equatable {
  struct Corners: Equatable {
    var top, left, right, below: Double
  }

  var frames: [CGRect]?
  var corners: Corners?
  /// An iPad whose window isn't measured yet.
  var expected = false

  var record: [String: Any?] {
    [
      "frames": frames?.map { ["x": $0.minX, "y": $0.minY, "width": $0.width, "height": $0.height] },
      "corners": corners.map {
        ["top": $0.top, "left": $0.left, "right": $0.right, "below": $0.below]
      },
      "expected": expected,
    ]
  }
}

private enum System {
  /// Stands in for an older iPadOS: launch with `-GaiaOlderWindowControls corners`, or `fixed` for one with no corner insets either.
  static let older: String? = {
    #if DEBUG
    return UserDefaults.standard.string(forKey: "GaiaOlderWindowControls")
    #else
    return nil
    #endif
  }()

  static var saysWhatIsCovered: Bool {
    if #available(iOS 27.1, *) { return older == nil }
    return false
  }

  /// The hardware's own name. A simulator's is the Mac's, so there the simulated one is read. A Mac calls itself an iPad.
  static let isPadModel: Bool = {
    guard !ProcessInfo.processInfo.isiOSAppOnMac else { return false }
    #if targetEnvironment(simulator)
    return getenv("SIMULATOR_MODEL_IDENTIFIER").map { String(cString: $0).hasPrefix("iPad") } ?? false
    #else
    var system = utsname()
    uname(&system)
    let machine = withUnsafeBytes(of: &system.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    return machine.hasPrefix("iPad")
    #endif
  }()

  /// An iPhone app on an iPad has the iPhone's idiom, so the model is asked too.
  @MainActor static var isPad: Bool {
    guard !ProcessInfo.processInfo.isiOSAppOnMac else { return false }
    let device = UIDevice.current
    return isPadModel || device.userInterfaceIdiom == .pad || device.model.hasPrefix("iPad")
  }
}

/// UIKit runs `updateConstraints` again when a region read in it changes.
private final class CoveredFramesView: UIView {
  var onReport: ((WindowReport) -> Void)?

  override class var requiresConstraintBasedLayout: Bool { true }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    if #available(iOS 26.0, *), !System.saysWhatIsCovered { followCorners() }
  }

  required init?(coder: NSCoder) { nil }

  /// The safe area can settle after the first layout without another one.
  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    measure()
    setNeedsUpdateConstraints()
  }

  override func updateConstraints() {
    measure()
    super.updateConstraints()
  }

  private func measure() {
    guard window != nil else { return }
    if #available(iOS 27.1, *), System.saysWhatIsCovered {
      onReport?(WindowReport(frames: reservedRegions(kind: .occlusion).map(\.frame)))
    } else if #available(iOS 26.0, *) {
      onReport?(WindowReport(corners: corners))
    }
  }

  @available(iOS 26.0, *)
  private var corners: WindowReport.Corners {
    let beside = edgeInsets(for: .safeArea(cornerAdaptation: .horizontal))
    let under = edgeInsets(for: .safeArea(cornerAdaptation: .vertical))
    let known = System.older != "fixed"
    return .init(
      top: safeAreaInsets.top,
      left: known ? beside.left : 0,
      right: known ? beside.right : 0,
      below: known ? under.top : safeAreaInsets.top
    )
  }

  /// A view held to the corners' guide, so a change in them lays this one out again.
  @available(iOS 26.0, *)
  private func followCorners() {
    let follower = UIView()
    follower.isHidden = true
    follower.translatesAutoresizingMaskIntoConstraints = false
    addSubview(follower)
    let guide = layoutGuide(for: .safeArea(cornerAdaptation: .horizontal))
    NSLayoutConstraint.activate([
      follower.topAnchor.constraint(equalTo: guide.topAnchor),
      follower.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
      follower.leftAnchor.constraint(equalTo: guide.leftAnchor),
      follower.rightAnchor.constraint(equalTo: guide.rightAnchor),
    ])
  }
}
