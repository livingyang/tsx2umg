// Copyright Epic Games, Inc. All Rights Reserved.

#pragma once

#include "CoreMinimal.h"

namespace TSX2UMG
{
	/** Result of importing the `tsx2umg-assets/1` manifest. */
	struct FImportResult
	{
		/** manifest "name" (T_Bg / F_Title) -> imported object path (/Game/Generated/UI/MainMenu/T_Bg) */
		TMap<FString, FString> NameToObjectPath;
		int32 Added = 0;
		int32 Reimported = 0;
		TArray<FString> Warnings;
	};

	/**
	 * Imports PNG/JPG and TTF/OTF files listed in an `tsx2umg-assets/1` manifest into the project
	 * content folder, so that the baker can reference them by their manifest name.
	 *
	 * Manifest shape:
	 * {
	 *   "schema": "tsx2umg-assets/1",
	 *   "assets": [
	 *     { "name": "T_Bg",    "type": "image", "src": "art/bg.png"  },
	 *     { "name": "F_Title", "type": "font",  "src": "art/title.ttf" }
	 *   ]
	 * }
	 *
	 * "src" is resolved relative to the manifest file's directory.
	 * Destinations are always <OutRoot>/<PageName>/<Name>.
	 */
	class FTSX2UMGImporter
	{
	public:
		static bool Import(
			const FString& ManifestPath,
			const FString& OutRoot,
			const FString& PageName,
			FImportResult& OutResult,
			FString& OutError);
	};
}
