// Copyright Epic Games, Inc. All Rights Reserved.

#pragma once

#include "CoreMinimal.h"

namespace TSX2UMG
{
	struct FRunOptions
	{
		FString IrPath;
		FString AssetsPath;
		FString OutRoot = TEXT("/Game/Generated/UI");
		FString ReportPath;
		bool bForce = false;
	};

	struct FRunResult
	{
		bool bOk = false;
		int32 ExitCode = 3;
		FString ErrorCode;
		FString ErrorMessage;
	};

	class FTSX2UMGRunner
	{
	public:
		/** Parses "-Ir= -Assets= -Out= -Report= -Force" from a commandlet param string. */
		static bool ParseOptions(const FString& Params, FRunOptions& OutOptions, FString& OutError);

		/** Full bake: IR -> WidgetBlueprint -> compile -> save -> report. */
		static FRunResult Run(const FRunOptions& Options);
	};
}
