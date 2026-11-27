// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGRunner.h"
#include "TSX2UMGBuilder.h"
#include "TSX2UMGCompat.h"
#include "TSX2UMGImporter.h"

#include "WidgetBlueprint.h"
#include "Dom/JsonObject.h"
#include "Dom/JsonValue.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Policies/CondensedJsonPrintPolicy.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "HAL/PlatformTime.h"

namespace TSX2UMG
{
namespace
{
	FString CodePart(const FString& Error)
	{
		int32 ColonIndex = INDEX_NONE;
		if (Error.FindChar(TEXT(':'), ColonIndex))
		{
			return Error.Left(ColonIndex);
		}
		return Error;
	}

	TSharedPtr<FJsonObject> MakeReport(const FRunOptions& Options, const FBuildStats& Stats, const FString& ErrorCode, const FString& ErrorMessage, double DurationMs, const FString& AssetPath)
	{
		TSharedPtr<FJsonObject> Report = MakeShared<FJsonObject>();
		Report->SetStringField(TEXT("schema"), TEXT("tsx2umg-report/1"));
		Report->SetBoolField(TEXT("ok"), ErrorCode.IsEmpty());

		TSharedPtr<FJsonObject> Engine = MakeShared<FJsonObject>();
		Engine->SetNumberField(TEXT("major"), Compat::GetEngineMajor());
		Engine->SetNumberField(TEXT("minor"), Compat::GetEngineMinor());
		Engine->SetNumberField(TEXT("patch"), 0);
		Engine->SetBoolField(TEXT("verified"), Compat::IsVersionAdapted());
		Engine->SetStringField(TEXT("tag"), Compat::GetVersionTag());
		Report->SetObjectField(TEXT("engine"), Engine);

		Report->SetStringField(TEXT("outRoot"), Options.OutRoot);
		Report->SetStringField(TEXT("asset"), AssetPath);
		Report->SetStringField(TEXT("ir"), Options.IrPath);
		Report->SetStringField(TEXT("assets"), Options.AssetsPath);

		TSharedPtr<FJsonObject> StatsObj = MakeShared<FJsonObject>();
		StatsObj->SetNumberField(TEXT("widgets"), Stats.Widgets);
		StatsObj->SetNumberField(TEXT("variables"), Stats.Variables);
		StatsObj->SetNumberField(TEXT("assetsAdded"), Stats.AssetsAdded);
		StatsObj->SetNumberField(TEXT("assetsReimported"), Stats.AssetsReimported);
		StatsObj->SetNumberField(TEXT("durationMs"), DurationMs);
		Report->SetObjectField(TEXT("stats"), StatsObj);

		TArray<TSharedPtr<FJsonValue>> Contracts;
		for (const FContractEntry& Contract : Stats.Contracts)
		{
			TSharedPtr<FJsonObject> Entry = MakeShared<FJsonObject>();
			Entry->SetStringField(TEXT("asset"), AssetPath);
			Entry->SetStringField(TEXT("widget"), Contract.WidgetName);
			Entry->SetStringField(TEXT("event"), Contract.EventName);
			Contracts.Add(MakeShared<FJsonValueObject>(Entry));
		}
		Report->SetArrayField(TEXT("contracts"), Contracts);

		TArray<TSharedPtr<FJsonValue>> Errors;
		if (!ErrorCode.IsEmpty())
		{
			TSharedPtr<FJsonObject> Entry = MakeShared<FJsonObject>();
			Entry->SetStringField(TEXT("code"), ErrorCode);
			Entry->SetStringField(TEXT("message"), ErrorMessage);
			Errors.Add(MakeShared<FJsonValueObject>(Entry));
		}
		Report->SetArrayField(TEXT("errors"), Errors);

		TArray<TSharedPtr<FJsonValue>> Warnings;
		for (const FString& Warning : Stats.Warnings)
		{
			TSharedPtr<FJsonObject> Entry = MakeShared<FJsonObject>();
			Entry->SetStringField(TEXT("message"), Warning);
			Warnings.Add(MakeShared<FJsonValueObject>(Entry));
		}
		Report->SetArrayField(TEXT("warnings"), Warnings);

		return Report;
	}

	void WriteReport(const FString& ReportPath, const TSharedPtr<FJsonObject>& Report)
	{
		if (ReportPath.IsEmpty())
		{
			return;
		}

		FString Json;
		TSharedRef<TJsonWriter<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>> Writer =
			TJsonWriterFactory<TCHAR, TPrettyJsonPrintPolicy<TCHAR>>::Create(&Json);
		FJsonSerializer::Serialize(Report.ToSharedRef(), Writer);

		const FString FullPath = FPaths::IsRelative(ReportPath) ? FPaths::Combine(FPaths::ProjectDir(), ReportPath) : ReportPath;
		IFileManager::Get().MakeDirectory(*FPaths::GetPath(FullPath), true);
		FFileHelper::SaveStringToFile(Json, *FullPath);
	}

	bool ValidateOutRoot(const FString& OutRoot, FString& OutError)
	{
		if (!OutRoot.StartsWith(TEXT("/Game/")))
		{
			OutError = FString::Printf(TEXT("E_OUT_INVALID: -Out must start with /Game/, got '%s'"), *OutRoot);
			return false;
		}
		if (OutRoot.Contains(TEXT("//")) || OutRoot.Contains(TEXT(".")) || OutRoot.Contains(TEXT("\\")))
		{
			OutError = FString::Printf(TEXT("E_OUT_INVALID: -Out '%s' is not a clean package path"), *OutRoot);
			return false;
		}
		return true;
	}
}

bool FTSX2UMGRunner::ParseOptions(const FString& Params, FRunOptions& OutOptions, FString& OutError)
{
	FParse::Value(*Params, TEXT("Ir="), OutOptions.IrPath);
	FParse::Value(*Params, TEXT("Assets="), OutOptions.AssetsPath);
	FParse::Value(*Params, TEXT("Out="), OutOptions.OutRoot);
	FParse::Value(*Params, TEXT("Report="), OutOptions.ReportPath);
	OutOptions.bForce = FParse::Param(*Params, TEXT("Force"));

	if (OutOptions.IrPath.IsEmpty())
	{
		OutError = TEXT("E_IR_MISSING: -Ir=<path to umg-ir json> is required");
		return false;
	}
	if (!FPaths::FileExists(OutOptions.IrPath))
	{
		OutError = FString::Printf(TEXT("E_IR_MISSING: IR file not found: %s"), *OutOptions.IrPath);
		return false;
	}
	return ValidateOutRoot(OutOptions.OutRoot, OutError);
}

FRunResult FTSX2UMGRunner::Run(const FRunOptions& Options)
{
	const double StartSeconds = FPlatformTime::Seconds();
	FBuildStats Stats;
	FRunResult Result;

	FString PageName;
	FString AssetPath;

	// Every exit path writes a report: CI and agents branch on the JSON, not on stdout.
	auto Fail = [&](const FString& Error, int32 ExitCode) -> FRunResult
	{
		Result.bOk = false;
		Result.ExitCode = ExitCode;
		Result.ErrorCode = CodePart(Error);
		Result.ErrorMessage = Error;
		const double DurationMs = (FPlatformTime::Seconds() - StartSeconds) * 1000.0;
		WriteReport(Options.ReportPath, MakeReport(Options, Stats, Result.ErrorCode, Error, DurationMs, AssetPath));
		UE_LOG(LogTemp, Error, TEXT("TSX2UMG: %s"), *Error);
		return Result;
	};

	TSharedPtr<FJsonObject> Ir;
	{
		FString IrText;
		if (!FFileHelper::LoadFileToString(IrText, *Options.IrPath))
		{
			return Fail(FString::Printf(TEXT("E_IR_JSON: failed to read %s"), *Options.IrPath), 2);
		}

		TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(IrText);
		if (!FJsonSerializer::Deserialize(Reader, Ir) || !Ir.IsValid())
		{
			return Fail(FString::Printf(TEXT("E_IR_JSON: failed to parse %s"), *Options.IrPath), 2);
		}
	}

	if (!Ir->TryGetStringField(TEXT("name"), PageName) || PageName.IsEmpty())
	{
		return Fail(TEXT("E_IR_SCHEMA: IR missing 'name'"), 2);
	}

	const FString AssetName = FString::Printf(TEXT("WBP_%s"), *PageName);
	AssetPath = FString::Printf(TEXT("%s/%s"), *Options.OutRoot, *AssetName);

	FString Error;
	UWidgetBlueprint* Blueprint = Compat::CreateWidgetBlueprint(Options.OutRoot, FName(*AssetName), Error);
	if (!Blueprint)
	{
		return Fail(Error, 2);
	}

	// Assets first: the builder can only bind textures/fonts that already exist as uassets.
	FImportResult Import;
	if (!FTSX2UMGImporter::Import(Options.AssetsPath, Options.OutRoot, PageName, Import, Error))
	{
		return Fail(Error, 2);
	}
	Stats.AssetsAdded = Import.Added;
	Stats.AssetsReimported = Import.Reimported;
	Stats.Warnings.Append(Import.Warnings);

	if (!FTSX2UMGBuilder::Build(Blueprint, Ir, Import.NameToObjectPath, Stats, Error))
	{
		return Fail(Error, 2);
	}

	if (!Compat::CompileBlueprint(Blueprint, Error))
	{
		return Fail(Error, 3);
	}

	if (!Compat::SaveAsset(Blueprint, Error))
	{
		return Fail(Error, 3);
	}

	Result.bOk = true;
	Result.ExitCode = 0;

	const double DurationMs = (FPlatformTime::Seconds() - StartSeconds) * 1000.0;
	WriteReport(Options.ReportPath, MakeReport(Options, Stats, FString(), FString(), DurationMs, AssetPath));

	UE_LOG(LogTemp, Display, TEXT("TSX2UMG: baked %s (%d widgets, %d variables) in %.0f ms"), *AssetPath, Stats.Widgets, Stats.Variables, DurationMs);
	return Result;
}
}

