# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

# Adds the build phases that run manifests.sh to the app target. Called from the Podfile's post_integrate hook,
# because CocoaPods adds the phase that embeds and signs the frameworks only while it integrates.
module GaiaPrivacyManifests
  EMBED = '[CP] Embed Pods Frameworks'.freeze
  ADD = '[GAIA] Add privacy manifests'.freeze
  VERIFY = '[GAIA] Verify privacy manifests'.freeze

  def self.add_phases(installer)
    projects = installer.aggregate_targets.map(&:user_project).compact.uniq
    apps = projects.flat_map { |project| project.targets.select { |t| t.respond_to?(:symbol_type) && t.symbol_type == :application } }
    raise 'GAIA privacy manifests: the Xcode project has no app target; update plugins/privacyManifests/phases.rb.' if apps.empty?

    apps.each { |app| add_to(app) }
    projects.each(&:save)
  end

  def self.add_to(app)
    app.build_phases.select { |phase| [ADD, VERIFY].include?(phase.display_name) }.each(&:remove_from_project)
    embed = app.build_phases.index { |phase| phase.display_name == EMBED }
    raise "GAIA privacy manifests: #{app.name} has no \"#{EMBED}\" phase; update plugins/privacyManifests/phases.rb." if embed.nil?

    app.build_phases.insert(embed, script_phase(app, ADD, 'add'))
    app.build_phases << script_phase(app, VERIFY, 'verify')
  end

  def self.script_phase(app, name, step)
    phase = app.project.new(Xcodeproj::Project::Object::PBXShellScriptBuildPhase)
    phase.name = name
    phase.shell_script = "\"$SRCROOT/../plugins/privacyManifests/manifests.sh\" #{step}\n"
    phase.always_out_of_date = '1'
    phase
  end
end
