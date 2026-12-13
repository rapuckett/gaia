# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

require 'shellwords'

# Linked only into builds made with GAIA_OFFLINE_ENGINE=1 (plugins/withOfflineEngine adds this folder to autolinking).
# The engine is a TensorFold checkout with zig-out/ios/libtfqwen4.a built (and zig-out/ios-sim/ for simulator builds); it is
# never committed here.
engine_dir = ENV['GAIA_OFFLINE_ENGINE_DIR']
if engine_dir.nil? || engine_dir.strip.empty?
  raise 'GaiaOfflineEngine: GAIA_OFFLINE_ENGINE_DIR is not set. A build with GAIA_OFFLINE_ENGINE=1 needs it to name a TensorFold checkout with zig-out/ios/libtfqwen4.a built; see optional-modules/gaia-offline-engine/README.md.'
end
engine_dir = File.expand_path(engine_dir)
library = File.join(engine_dir, 'zig-out', 'ios', 'libtfqwen4.a')
header = File.join(engine_dir, 'tools', 'ios', 'tfqwen4.h')
[library, header].each do |file|
  next if File.file?(file)
  raise "GaiaOfflineEngine: #{file} is missing from GAIA_OFFLINE_ENGINE_DIR. Build it with `zig build qwen4-app-lib` in #{engine_dir}; see optional-modules/gaia-offline-engine/README.md."
end
# The simulator slice is needed only by simulator builds, which the check phase below stops when it is missing.
sim_library = File.join(engine_dir, 'zig-out', 'ios-sim', 'libtfqwen4.a')
sim_missing = "GaiaOfflineEngine: #{sim_library} is missing, and a simulator build links it. Build it with `zig build qwen4-app-lib-sim` in #{engine_dir}; see optional-modules/gaia-offline-engine/README.md."
Pod::UI.warn(sim_missing) unless File.file?(sim_library)

Pod::Spec.new do |s|
  s.name           = 'GaiaOfflineEngine'
  s.version        = '0.1.0'
  s.summary        = 'Chat on the phone with no PC, through the TensorFold engine (experimental).'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'Advanced Micro Devices, Inc.'
  s.homepage       = 'https://amd-gaia.ai'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Metal is the only framework the archive imports (nm -u); UIKit is for the battery reading, Network and CryptoKit
  # for the model download.
  s.frameworks = 'Metal', 'UIKit', 'Network', 'CryptoKit'

  s.source_files = '**/*.swift'
  s.preserve_paths = 'CTFQwen4/*'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_INCLUDE_PATHS' => '"$(PODS_TARGET_SRCROOT)/CTFQwen4"',
    'HEADER_SEARCH_PATHS' => "\"#{File.dirname(header)}\"",
  }
  # The app target links the archive (the pod is a static framework), and its Swift build resolves the pod's
  # C module too, since GaiaOfflineEngine's swiftmodule names it.
  s.user_target_xcconfig = {
    # Each SDK finds its own slice; device builds resolve to the same folder as before.
    'GAIA_OFFLINE_ENGINE_LIB_DIR' => File.dirname(library),
    'GAIA_OFFLINE_ENGINE_LIB_DIR[sdk=iphonesimulator*]' => File.dirname(sim_library),
    'LIBRARY_SEARCH_PATHS' => '$(inherited) "$(GAIA_OFFLINE_ENGINE_LIB_DIR)"',
    'OTHER_LDFLAGS' => '$(inherited) -ltfqwen4',
    'SWIFT_INCLUDE_PATHS' => "$(inherited) \"#{File.join(__dir__, 'CTFQwen4')}\"",
    'HEADER_SEARCH_PATHS' => "$(inherited) \"#{File.dirname(header)}\"",
  }
  # A no-op on device; on a simulator build it fails before compiling, not at the link with a bare "library not found".
  s.script_phase = {
    name: 'Check the offline engine simulator slice',
    execution_position: :before_compile,
    always_out_of_date: '1',
    script: <<~SH,
      if [ "$PLATFORM_NAME" = iphonesimulator ] && [ ! -f #{sim_library.shellescape} ]; then
        echo #{"error: #{sim_missing}".shellescape}
        exit 1
      fi
    SH
  }
end
