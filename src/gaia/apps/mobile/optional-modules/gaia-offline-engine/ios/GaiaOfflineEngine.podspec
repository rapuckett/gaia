# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

# Linked only into builds made with GAIA_OFFLINE_ENGINE=1 (plugins/withOfflineEngine adds this folder to autolinking).
# The engine is a TensorFold checkout with zig-out/ios/libtfqwen4.a built; it is never committed here.
engine_dir = ENV['GAIA_OFFLINE_ENGINE_DIR']
if engine_dir.nil? || engine_dir.empty?
  # Walk up to the checkout whose .local/vendor holds it; a worktree under .worktrees finds the main checkout's copy.
  dir = __dir__
  until dir == File.dirname(dir)
    candidate = File.join(dir, '.local', 'vendor', 'tensorfold')
    if File.directory?(candidate)
      engine_dir = candidate
      break
    end
    dir = File.dirname(dir)
  end
end
if engine_dir.nil? || engine_dir.empty?
  raise 'GaiaOfflineEngine: no engine found. Set GAIA_OFFLINE_ENGINE_DIR to a TensorFold checkout, or clone it into <repo>/.local/vendor/tensorfold; see optional-modules/gaia-offline-engine/README.md.'
end
engine_dir = File.expand_path(engine_dir)
library = File.join(engine_dir, 'zig-out', 'ios', 'libtfqwen4.a')
header = File.join(engine_dir, 'tools', 'ios', 'tfqwen4.h')
[library, header].each do |file|
  next if File.file?(file)
  raise "GaiaOfflineEngine: #{file} is missing. Build it with `zig build qwen4-app-lib` in #{engine_dir}; see optional-modules/gaia-offline-engine/README.md."
end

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
  # Metal is the only framework the archive imports (nm -u); UIKit is for the battery reading.
  s.frameworks = 'Metal', 'UIKit'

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
    'LIBRARY_SEARCH_PATHS' => "$(inherited) \"#{File.dirname(library)}\"",
    'OTHER_LDFLAGS' => '$(inherited) -ltfqwen4',
    'SWIFT_INCLUDE_PATHS' => "$(inherited) \"#{File.join(__dir__, 'CTFQwen4')}\"",
    'HEADER_SEARCH_PATHS' => "$(inherited) \"#{File.dirname(header)}\"",
  }
end
