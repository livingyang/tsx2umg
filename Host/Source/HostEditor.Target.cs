// Copyright Epic Games, Inc. All Rights Reserved.

using UnrealBuildTool;
using System.Collections.Generic;

public class HostEditorTarget : TargetRules
{
	public HostEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		// IncludeOrderVersion only exists on 5.0+ (TargetRules.cs). The host project has no C++
		// of its own, so dropping it costs nothing here and keeps the same file valid on 4.27.
		ExtraModuleNames.AddRange(new string[] { });
	}
}
