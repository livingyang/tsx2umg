// Copyright Epic Games, Inc. All Rights Reserved.

using UnrealBuildTool;
using System.Collections.Generic;

public class HostTarget : TargetRules
{
	public HostTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		// IncludeOrderVersion only exists on 5.0+ (TargetRules.cs); see HostEditor.Target.cs.
		ExtraModuleNames.AddRange(new string[] { });
	}
}
