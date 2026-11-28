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
#include "Styling/SlateBrush.h"
#include "Fonts/SlateFontInfo.h"

class UWidget;
class UWidgetBlueprint;
class UWidgetTree;
class UPanelSlot;
class UCanvasPanelSlot;
class UObject;
class UClass;
class UImage;
class UTextBlock;
class UTexture2D;
class UPackage;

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

		/** GridPanel cell placement (UGridSlot). */
		void ApplyGridCell(UPanelSlot* Slot, int32 Row, int32 Column, int32 Layer, int32 RowSpan, int32 ColumnSpan);

		/** UniformGridPanel cell placement (UUniformGridSlot). */
		void ApplyUniformGridCell(UPanelSlot* Slot, int32 Row, int32 Column);

		/** WrapBox per-child wrapping (UWrapBoxSlot). */
		void ApplyWrapFill(UPanelSlot* Slot, bool bFillEmptySpace, float FillSpanWhenLessThan);

		/** Marks the widget as a blueprint variable so外部 can access it by name. */
		void MarkWidgetVariable(UWidgetBlueprint* Blueprint, UWidget* Widget);

		/** Structural refresh + compile. Returns false with OutError on compile errors. */
		bool CompileBlueprint(UWidgetBlueprint* Blueprint, FString& OutError);

		/** Saves the package that owns the asset. */
		bool SaveAsset(UObject* Asset, FString& OutError);

		/**
		 * Writes a package to disk. Isolated because UPackage::SavePackage has two signatures across
		 * generations (5.0 switched to FSavePackageArgs).
		 */
		bool SavePackageToFile(UPackage* Package, UObject* Asset, const FString& FileName);

		/** Builds a localizable FText with a runtime namespace/key (NSLOCTEXT needs literals). */
		FText MakeLocalizableText(const FString& Namespace, const FString& Key, const FString& Source);

		/** Deletes an existing asset by object path ("/Game/.../WBP_X"). Missing asset is not an error. */
		bool DeleteAssetIfExists(const FString& ObjectPath, FString& OutError);

		// --- widget property access ---------------------------------------------
		// 4.27 exposes UImage::Brush / UTextBlock::Font as public UPROPERTYs; 5.x made them
		// private behind GetBrush()/GetFont(). Business code must not care which.

		FSlateBrush GetImageBrush(UImage* Image);
		void SetImageBrush(UImage* Image, const FSlateBrush& Brush);
		FSlateFontInfo GetTextFont(UTextBlock* Text);

		// --- textures ------------------------------------------------------------

		/**
		 * UI texture settings (srgb, no mips, UI compression + UI LOD group). 4.27 has no
		 * TC_UserInterface2D, so the generation-specific enum value lives in the compat layer.
		 */
		void ApplyUITextureSettings(UTexture2D* Texture);

		/** Number of mips in the built platform data, or INDEX_NONE when there is none. */
		int32 GetTextureMipCount(UTexture2D* Texture);

		/** True when the reported size disagrees with the first mip (placeholder device resource). */
		bool TextureNeedsResourceRebuild(UTexture2D* Texture);

		/** Releases, rebuilds and waits for the device resource of a texture. */
		void RebuildTextureResource(UTexture2D* Texture);

		/** Drains asynchronous asset compilation. No-op on generations without the manager. */
		void FinishAssetCompilation();

		// --- screenshot readback -------------------------------------------------

		/**
		 * Takes 8-bit pixels as read back from a linear render target and writes PNG bytes,
		 * doing the linear -> sRGB transfer the render target itself does not apply.
		 */
		void EncodeLinearPixelsToPNG(const TArray<FColor>& InLinearPixels, int32 Width, int32 Height, TArray<uint8>& OutPng);
	}
}
