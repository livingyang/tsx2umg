// Copyright Epic Games, Inc. All Rights Reserved.

#pragma once

#include "CoreMinimal.h"

class UWidgetBlueprint;
class UWidget;
class UWidgetTree;
class UPanelSlot;
class FJsonObject;
class FJsonValue;

namespace TSX2UMG
{
	/** One externally visible binding the generated blueprint offers (no events are generated). */
	struct FContractEntry
	{
		FString WidgetName;
		FString EventName;
	};

	struct FBuildStats
	{
		int32 Widgets = 0;
		int32 Variables = 0;
		int32 AssetsAdded = 0;
		int32 AssetsReimported = 0;
		TArray<FContractEntry> Contracts;
		TArray<FString> Warnings;
	};

	/**
	 * Turns an `umg-ir/1` document into a real widget tree inside the blueprint.
	 * Returns false with an "E_xxx: detail" string; no partial mutation is rolled back
	 * on purpose (the asset is a build artifact and gets recreated next run anyway).
	 */
	class FTSX2UMGBuilder
	{
	public:
		static bool Build(UWidgetBlueprint* Blueprint, const TSharedPtr<FJsonObject>& Ir, const TMap<FString, FString>& AssetMap, FBuildStats& OutStats, FString& OutError);

	private:
		static UWidget* BuildNode(UWidgetTree* Tree, const TSharedPtr<FJsonObject>& Node, const FString& NodePath, FBuildStats& Stats, FString& OutError);

		static bool ApplySlot(UWidget* Child, UPanelSlot* Slot, const TSharedPtr<FJsonObject>& SlotObj, const FString& NodePath, FString& OutError);

		static bool ApplyStyle(UWidget* Widget, const TSharedPtr<FJsonObject>& StyleObj, const FString& NodePath, FString& OutError);

		static bool ApplyBrush(UWidget* Widget, const TSharedPtr<FJsonObject>& BrushObj, const FString& NodePath, FString& OutError);

		static bool ApplyText(UWidget* Widget, const TSharedPtr<FJsonObject>& TextObj, const FString& NodePath, FString& OutError);

		/** Per-widget scalars (`control`): percent, value/min/max, index, padding, stretch, ... */
		static bool ApplyControl(UWidget* Widget, const FString& Type, const TSharedPtr<FJsonObject>& ControlObj, const FString& NodePath, FString& OutError);

		/** Flat-brush skins for the widgets whose engine skin is not reproducible from the IR. */
		static void ApplyFlatSkin(UWidget* Widget);
	};
}

