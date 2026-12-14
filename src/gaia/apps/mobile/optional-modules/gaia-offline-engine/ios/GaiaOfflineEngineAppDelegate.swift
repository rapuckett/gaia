// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import UIKit

/// Reattaches model downloads at launch, before JavaScript runs, and takes iOS's background events for their sessions.
public class GaiaOfflineEngineAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    OfflineModelDownloader.reopenAll()
    return true
  }

  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    // Expo waits for every subscriber's handler, so a session that isn't ours is let go at once.
    if !OfflineModelDownloader.handleBackgroundEvents(sessionIdentifier: identifier, completion: completionHandler) {
      completionHandler()
    }
  }
}
