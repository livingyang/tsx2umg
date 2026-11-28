// Copyright Epic Games, Inc. All Rights Reserved.
// TSX2UMG editor module. See docs/web-to-umg-design.md.

using UnrealBuildTool;

public class TSX2UMG : ModuleRules
{
	public TSX2UMG(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		// Editor-only is declared in TSX2UMG.uplugin ("Type": "Editor"); Build.cs cannot set it.

		// The only place where dependencies vary by engine version.
		// Everything semantic lives in TSX2UMGCompat.cpp behind UE_VERSION_* guards.
		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"Slate",
			"SlateCore",
			"UMG",
			"UMGEditor",
			"UnrealEd",
			"AssetTools",
			"AssetRegistry",
			"Kismet",
			"KismetCompiler",
			"BlueprintGraph",
			"Json",
			"JsonUtilities",
			"RenderCore",
			"ImageWrapper",
			
			"Projects"
		});

		if (Target.bBuildEditor)
		{
			PrivateDependencyModuleNames.Add("EditorScriptingUtilities");
		}
	}
}

