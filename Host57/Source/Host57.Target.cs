// Copyright Epic Games, Inc. All Rights Reserved.
//
// 5.7-only host. The 4.27 host cannot be reused here: `EngineAssociation` decides which engine
// compiles the plugin, and a 5.7 bake must write to its own /Game tree so it never touches the
// 4.27 .uassets. There is no C++ module in this project — the plugin is the only code.

using UnrealBuildTool;

public class Host57Target : TargetRules
{
	public Host57Target(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { });
	}
}
