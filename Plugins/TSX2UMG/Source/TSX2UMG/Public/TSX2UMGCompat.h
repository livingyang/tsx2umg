// Copyright Epic Games, Inc. All Rights Reserved.
//
// TSX2UMGCompat.h — the semantic interface between "what we want to do" and
// "the UMG/Editor API that happens to exist in this engine version".
//
// Rules (see docs/web-to-umg-design.md §3.3):
//  * Business code (Builder/Importer/Report/Commandlet) never includes
//    EngineVersionComparison.h and never branches on engine version.
//  * Every version-specific decision lives in TSX2UMGCompat.cpp, right next to
//    the engine file that forced the decision.
//  * Unsupported versions must fail loudly, never produce a half-baked asset.

#pragma once

#include "CoreMinimal.h"
#include "Layout/Margin.h"
#include "Widgets/Layout/Anchors.h"

class UWidget;
class UWidgetBlueprint;
class UWidgetTree;
class UPanelSlot;
class UCanvasPanelSlot;
class UObject;
class UClass;

namespace TSX2UMG
{
	namespace Compat
	{
		/** Major/minor of the engine this module got compiled against. */
		int32 GetEngineMajor();
		int32 GetEngineMinor();

		/** True when this binary was actually compiled for a supported generation. */
		bool IsVersionAdapted();

		/** Human readable tag like "5.7 (G3, adapted)". Used in bake reports. */
		FString GetVersionTag();

		/**
		 * Creates (or recreates) a Widget Blueprint asset.
		 * Existing asset at the same path is deleted first so that re-baking is idempotent.
		 * On failure returns nullptr and OutError is set to a stable error code + detail.
		 */
		UWidgetBlueprint* CreateWidgetBlueprint(const FString& PackagePath, const FName AssetName, FString& OutError);

		UWidgetTree* GetWidgetTree(UWidgetBlueprint* Blueprint);

		/** Constructs a widget that is owned by the blueprint's WidgetTree (not the transient package). */
		UWidget* ConstructWidget(UWidgetTree* Tree, UClass* WidgetClass, FName WidgetName);

		void SetRootWidget(UWidgetBlueprint* Blueprint, UWidget* Widget);

		/** Adds a child to a panel and returns the created slot (may be null). */
		UPanelSlot* AddChild(UWidget* Parent, UWidget* Child);

		/** Canvas slot: one-shot layout write; ZOrder is separate on purpose. */
		void ApplyCanvasSlot(UCanvasPanelSlot* Slot, const FAnchors& InAnchors, const FMargin& InOffsets, const FVector2D& InAlignment, bool bAutoSize, int32 ZOrder);

		/** Box/Overlay/Button slot helpers. */
		void ApplyPadding(UPanelSlot* Slot, const FMargin& InPadding);
		void ApplyBoxAlign(UPanelSlot* Slot, uint8 HAlignValue, uint8 VAlignValue);
		/** 0 = Auto, 1 = Fill. FillWeight only matters for Fill. */
		void ApplyBoxSize(UPanelSlot* Slot, int32 SizeRule, float FillWeight);

		/** Marks the widget as a blueprint variable so外部 can access it by name. */
		void MarkWidgetVariable(UWidgetBlueprint* Blueprint, UWidget* Widget);

		/** Structural refresh + compile. Returns false with OutError on compile errors. */
		bool CompileBlueprint(UWidgetBlueprint* Blueprint, FString& OutError);

		/** Saves the package that owns the asset. */
		bool SaveAsset(UObject* Asset, FString& OutError);

		/** Builds a localizable FText with a runtime namespace/key (NSLOCTEXT needs literals). */
		FText MakeLocalizableText(const FString& Namespace, const FString& Key, const FString& Source);

		/** Deletes an existing asset by object path ("/Game/.../WBP_X"). Missing asset is not an error. */
		bool DeleteAssetIfExists(const FString& ObjectPath, FString& OutError);
	}
}
