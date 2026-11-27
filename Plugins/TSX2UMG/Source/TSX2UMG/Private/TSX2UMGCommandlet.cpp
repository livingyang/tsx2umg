// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGCommandlet.h"
#include "TSX2UMGRunner.h"

#include "Misc/Paths.h"

UTSX2UMGCommandlet::UTSX2UMGCommandlet()
{
	IsClient = false;
	IsServer = false;
	IsEditor = true;
	LogToConsole = true;
	ShowErrorCount = true;
}

int32 UTSX2UMGCommandlet::Main(const FString& Params)
{
	TSX2UMG::FRunOptions Options;
	FString Error;
	if (!TSX2UMG::FTSX2UMGRunner::ParseOptions(Params, Options, Error))
	{
		UE_LOG(LogTemp, Error, TEXT("TSX2UMG: %s"), *Error);
		return 2;
	}

	TSX2UMG::FRunResult Result = TSX2UMG::FTSX2UMGRunner::Run(Options);
	return Result.ExitCode;
}
