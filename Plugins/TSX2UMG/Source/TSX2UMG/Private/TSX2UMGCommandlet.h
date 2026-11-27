// Copyright Epic Games, Inc. All Rights Reserved.

#pragma once

#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "TSX2UMGCommandlet.generated.h"

/**
 * UnrealEditor-Cmd.exe <Project>.uproject -run=TSX2UMG -unattended -nosplash
 *   -Ir=<umg-ir json> [-Assets=<assets manifest>] [-Out=/Game/Generated/UI]
 *   [-Report=<report json>] [-Force]
 *
 * Exit codes: 0 ok, 2 input/validation failure, 3 bake execution failure.
 */
UCLASS()
class UTSX2UMGCommandlet : public UCommandlet
{
	GENERATED_BODY()

public:
	UTSX2UMGCommandlet();

	//~ Begin UCommandlet interface
	virtual int32 Main(const FString& Params) override;
	//~ End UCommandlet interface
};
