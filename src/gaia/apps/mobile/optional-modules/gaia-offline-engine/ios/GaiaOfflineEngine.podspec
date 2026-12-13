# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

require 'fileutils'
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

# The small model's engine: llama.cpp's published iOS xcframework (llama-<tag>-xcframework.zip, unzipped), never committed.
llama_dir = ENV['GAIA_OFFLINE_LLAMA_DIR']
if llama_dir.nil? || llama_dir.strip.empty?
  raise 'GaiaOfflineEngine: GAIA_OFFLINE_LLAMA_DIR is not set. A build with GAIA_OFFLINE_ENGINE=1 needs it to name the folder a llama.cpp llama-<tag>-xcframework.zip was unzipped in; see optional-modules/gaia-offline-engine/README.md.'
end
llama_dir = File.expand_path(llama_dir)
llama_xcframework = File.join(llama_dir, 'build-apple', 'llama.xcframework')
llama_header = File.join(llama_xcframework, 'ios-arm64', 'llama.framework', 'Headers', 'llama.h')
unless File.file?(llama_header)
  raise "GaiaOfflineEngine: #{llama_header} is missing from GAIA_OFFLINE_LLAMA_DIR. Unzip llama.cpp's llama-<tag>-xcframework.zip in #{llama_dir}; see optional-modules/gaia-offline-engine/README.md."
end
llama_sim_glob = File.join(llama_xcframework, 'ios-*simulator', 'llama.framework')
llama_sim_missing = "GaiaOfflineEngine: #{llama_xcframework} has no iOS simulator slice (llama.cpp's release zip ships only the device one), and a simulator build links it; see optional-modules/gaia-offline-engine/README.md."
Pod::UI.warn(llama_sim_missing) if Dir.glob(llama_sim_glob).empty?
# CocoaPods takes vendored frameworks only from inside the pod's folder, so a git-ignored link there names the one outside the repo.
llama_link = File.join(__dir__, 'Vendor', 'llama.xcframework')
if File.exist?(llama_link) && !File.symlink?(llama_link)
  raise "GaiaOfflineEngine: #{llama_link} is a real folder, not the link pod install makes. Delete it and run pod install again."
end
FileUtils.mkdir_p(File.dirname(llama_link))
FileUtils.rm_f(llama_link)
File.symlink(llama_xcframework, llama_link)

Pod::Spec.new do |s|
  s.name           = 'GaiaOfflineEngine'
  s.version        = '0.1.0'
  s.summary        = 'Chat on the phone with no PC, through the TensorFold or llama.cpp engine (experimental).'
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
  # Dynamic, so CocoaPods embeds and signs it; each SDK gets its own slice.
  s.vendored_frameworks = 'Vendor/llama.xcframework'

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
  # A no-op on device; on a simulator build it fails before compiling, not at the link with a bare "not found".
  s.script_phase = {
    name: 'Check the offline engine simulator slices',
    execution_position: :before_compile,
    always_out_of_date: '1',
    script: <<~SH,
      if [ "$PLATFORM_NAME" = iphonesimulator ] && [ ! -f #{sim_library.shellescape} ]; then
        echo #{"error: #{sim_missing}".shellescape}
        exit 1
      fi
      if [ "$PLATFORM_NAME" = iphonesimulator ] && ! ls -d #{File.join(llama_xcframework.shellescape, 'ios-*simulator', 'llama.framework')} >/dev/null 2>&1; then
        echo #{"error: #{llama_sim_missing}".shellescape}
        exit 1
      fi
    SH
  }
end
