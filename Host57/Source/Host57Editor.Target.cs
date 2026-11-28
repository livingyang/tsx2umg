// Copyright Epic Games, Inc. All Rights Reserved.

using UnrealBuildTool;

public class Host57EditorTarget : TargetRules
{
	public Host57EditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.AddRange(new string[] { });
	}
}
