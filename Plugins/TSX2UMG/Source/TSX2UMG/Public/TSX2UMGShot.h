// Copyright Epic Games, Inc. All Rights Reserved.

#pragma once

#include "CoreMinimal.h"

namespace TSX2UMG
{
	/**
	 * Renders a baked widget blueprint to a PNG with FWidgetRenderer - no window, no viewport,
	 * no PIE session. This is the "channel B" of the three-way screenshot comparison described in
	 * the design doc: the same page rendered by the browser (channel A) and by the baked UMG.
	 *
	 * Must run in a fully initialized editor (GEditor + Slate + RHI). A commandlet is too early,
	 * so this is driven by the automation test `TSX2UMG.Shot` via -ExecCmds.
	 */
	class FTSX2UMGShot
	{
	public:
		static bool Capture(
			const FString& WidgetAssetPath,
			const FString& OutPngPath,
			const FVector2D& DrawSize,
			FString& OutError);
	};
}
