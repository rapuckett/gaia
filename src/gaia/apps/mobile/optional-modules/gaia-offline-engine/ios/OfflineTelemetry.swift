// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import Foundation
import UIKit
import os

/// Memory, heat and battery at one moment, as the device pass reads them.
struct TelemetrySample {
  /// Nil when task_info refuses, which the record shows as null rather than a made-up zero.
  let footprintBytes: UInt64?
  let peakFootprintBytes: UInt64?
  let availableBytes: UInt64
  let thermalState: Int
  let batteryLevel: Double
  let batteryState: String
  let lowPower: Bool

  var dictionary: [String: Any] {
    [
      "footprintBytes": footprintBytes.map { Double($0) } ?? NSNull(),
      "peakFootprintBytes": peakFootprintBytes.map { Double($0) } ?? NSNull(),
      "availableBytes": Double(availableBytes),
      "thermalState": thermalState,
      "batteryLevel": batteryLevel,
      "batteryState": batteryState,
      "lowPower": lowPower,
    ]
  }
}

enum OfflineTelemetry {
  /// The app's physical footprint now and its peak since launch (what iOS's memory limit counts).
  static func footprint() -> (now: UInt64, peak: UInt64)? {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    guard result == KERN_SUCCESS else { return nil }
    let peak = info.ledger_phys_footprint_peak > 0 ? UInt64(info.ledger_phys_footprint_peak) : info.phys_footprint
    return (info.phys_footprint, peak)
  }

  static func availableMemory() -> UInt64 {
    UInt64(os_proc_available_memory())
  }

  /// UIDevice is main-thread only; battery monitoring stays on once read.
  static func sample() -> TelemetrySample {
    let battery: (Double, String) = onMain {
      let device = UIDevice.current
      device.isBatteryMonitoringEnabled = true
      return (Double(device.batteryLevel), batteryStateName(device.batteryState))
    }
    let memory = footprint()
    let process = ProcessInfo.processInfo
    return TelemetrySample(
      footprintBytes: memory?.now,
      peakFootprintBytes: memory?.peak,
      availableBytes: availableMemory(),
      thermalState: process.thermalState.rawValue,
      batteryLevel: battery.0,
      batteryState: battery.1,
      lowPower: process.isLowPowerModeEnabled
    )
  }

  private static func batteryStateName(_ state: UIDevice.BatteryState) -> String {
    switch state {
    case .unplugged: return "unplugged"
    case .charging: return "charging"
    case .full: return "full"
    default: return "unknown"
    }
  }

  private static func onMain<T>(_ body: () -> T) -> T {
    Thread.isMainThread ? body() : DispatchQueue.main.sync(execute: body)
  }
}
