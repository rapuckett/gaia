// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import ExpoModulesCore
import GameController

/// Whether a hardware keyboard is attached, and, only while JS captures, the few navigation keys a list moves by.
public class GaiaHardwareKeyboardModule: Module {
  private var capturing = false
  private var observers: [NSObjectProtocol] = []

  public func definition() -> ModuleDefinition {
    Name("GaiaHardwareKeyboard")

    Events("onChange", "onKey")

    Function("isAttached") { () -> Bool in
      GCKeyboard.coalesced != nil
    }

    Function("setCapturing") { (on: Bool) in
      DispatchQueue.main.async {
        self.capturing = on
        self.listen()
      }
    }

    OnStartObserving("onChange") {
      self.stopObserving()
      let center = NotificationCenter.default
      for name in [Notification.Name.GCKeyboardDidConnect, .GCKeyboardDidDisconnect] {
        self.observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
          guard let self else { return }
          self.sendEvent("onChange", ["attached": GCKeyboard.coalesced != nil])
          // A newly connected keyboard is a new coalesced input, without the handler.
          self.listen()
        })
      }
    }

    OnStopObserving("onChange") {
      self.stopObserving()
    }

    OnDestroy {
      self.stopObserving()
      DispatchQueue.main.async { GCKeyboard.coalesced?.keyboardInput?.keyChangedHandler = nil }
    }
  }

  private func listen() {
    guard let input = GCKeyboard.coalesced?.keyboardInput else { return }
    guard capturing else {
      input.keyChangedHandler = nil
      return
    }
    input.keyChangedHandler = { [weak self] keyboard, _, keyCode, pressed in
      guard pressed, let key = Self.navigationKey(keyCode, command: Self.commandHeld(keyboard)) else { return }
      self?.sendEvent("onKey", ["key": key])
    }
  }

  private func stopObserving() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers = []
  }

  private static func commandHeld(_ keyboard: GCKeyboardInput) -> Bool {
    keyboard.button(forKeyCode: .leftGUI)?.isPressed == true || keyboard.button(forKeyCode: .rightGUI)?.isPressed == true
  }

  // Apple keyboards have no Home or End key: Command-Up and Command-Down stand in, as in macOS lists.
  private static func navigationKey(_ code: GCKeyCode, command: Bool) -> String? {
    switch code {
    case .upArrow: return command ? "home" : "up"
    case .downArrow: return command ? "end" : "down"
    case .home: return "home"
    case .end: return "end"
    case .returnOrEnter, .keypadEnter: return command ? nil : "enter"
    case .spacebar: return command ? nil : "space"
    default: return nil
    }
  }
}
