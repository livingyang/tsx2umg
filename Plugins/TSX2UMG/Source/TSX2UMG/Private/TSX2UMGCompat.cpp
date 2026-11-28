// Copyright Epic Games, Inc. All Rights Reserved.
//
// The ONLY translation unit allowed to include EngineVersionComparison.h.
// Every #if below must carry: version range, reason, engine file reference.

#include "TSX2UMGCompat.h"

#include "Misc/EngineVersionComparison.h"

#if UE_VERSION_OLDER_THAN(5, 7, 0)
	// G1 (4.27) is adapted. See the UE_VERSION_OLDER_THAN(5,0,0) branches below; nothing between
	// 5.0 and 5.6 has been verified yet, so that generation still refuses to compile.
	#if !UE_VERSION_OLDER_THAN(5, 0, 0)
		#error "TSX2UMG: G2 (5.0-5.6) is not adapted yet. See docs/web-to-umg-design.md §3.3 before enabling."
	#endif
#endif

#include "Engine/Blueprint.h"
#include "WidgetBlueprint.h"            // 5.7: UWidgetBlueprint holds WidgetVariableNameToGuidMap + OnVariableAdded
#include "WidgetBlueprintFactory.h"     // Editor/UMGEditor/Classes/WidgetBlueprintFactory.h
#include "Blueprint/WidgetTree.h"
#include "Blueprint/UserWidget.h"
#include "Components/Widget.h"
#include "Components/PanelWidget.h"
#include "Components/CanvasPanel.h"
#include "Components/CanvasPanelSlot.h"
#include "Components/VerticalBox.h"
#include "Components/VerticalBoxSlot.h"
#include "Components/HorizontalBox.h"
#include "Components/HorizontalBoxSlot.h"
#include "Components/Overlay.h"
#include "Components/OverlaySlot.h"
#include "Components/ButtonSlot.h"
#include "Components/PanelSlot.h"
#include "Components/BorderSlot.h"
#include "Components/GridSlot.h"
#include "Components/UniformGridSlot.h"
#include "Components/WrapBoxSlot.h"
#include "Components/ScrollBoxSlot.h"
#include "Components/WidgetSwitcherSlot.h"
#include "Components/SizeBoxSlot.h"
#include "Components/ScaleBoxSlot.h"

#include "AssetToolsModule.h"
#include "IAssetTools.h"
#include "Modules/ModuleManager.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "EditorAssetLibrary.h"
#include "Misc/PackageName.h"

#include "Components/Image.h"
#include "Components/TextBlock.h"
#include "Engine/Texture2D.h"
#include "TextureResource.h"
#include "ImageUtils.h"
#include "UObject/Package.h"

#if !UE_VERSION_OLDER_THAN(5, 0, 0)
	// AssetCompilingManager.h first shipped after 4.27 (Runtime/Engine/Public/AssetCompilingManager.h);
	// G1 has no asynchronous texture compilation to drain.
	#include "AssetCompilingManager.h"
	// UObject/SavePackage.h (and FSavePackageArgs) is the 5.0+ form of UPackage::SavePackage.
	#include "UObject/SavePackage.h"
#endif

namespace TSX2UMG
{
namespace Compat
{
	int32 GetEngineMajor()
	{
		return ENGINE_MAJOR_VERSION;
	}

	int32 GetEngineMinor()
	{
		return ENGINE_MINOR_VERSION;
	}

	bool IsVersionAdapted()
	{
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// G1 (4.27) — adapted 2026-11-28 (bake + shot verified on 4.27.2).
		return true;
#elif UE_VERSION_OLDER_THAN(5, 7, 0)
		// G2 (5.0-5.6) — WidgetTree moved to UBaseWidgetBlueprint and variables must be created
		// by hand; not done yet.
		return false;
#else
		// G3 (5.7+) — the generation this pipeline was originally built on.
		return true;
#endif
	}

	FString GetVersionTag()
	{
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		const TCHAR* Generation = TEXT("G1");
#elif UE_VERSION_OLDER_THAN(5, 7, 0)
		const TCHAR* Generation = TEXT("G2-unadapted");
#else
		const TCHAR* Generation = TEXT("G3");
#endif
		return FString::Printf(TEXT("%d.%d (%s, adapted)"), ENGINE_MAJOR_VERSION, ENGINE_MINOR_VERSION, Generation);
	}

	FText MakeLocalizableText(const FString& Namespace, const FString& Key, const FString& Source)
	{
		if (Namespace.IsEmpty() || Key.IsEmpty())
		{
			return FText::FromString(Source);
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// Text.h in 4.27 has no AsLocalizable_Advanced yet; ChangeKey builds the same named text
		// (FText::ChangeKey => FText(Source, Namespace, Key, 0), see Core/Private/Internationalization/Text.cpp).
		return FText::ChangeKey(FTextKey(Namespace), FTextKey(Key), FText::FromString(Source));
#else
		// Text.h:535 — AsLocalizable_Advanced(FTextKey Namespace, FTextKey Key, const TCHAR* String)
		// is the only supported way to build a localizable FText from runtime strings
		// (NSLOCTEXT itself requires literals). Gather is handled because the text ends up
		// on a UTextBlock property.
		return FText::AsLocalizable_Advanced(FTextKey(Namespace), FTextKey(Key), *Source);
#endif
	}

	bool DeleteAssetIfExists(const FString& ObjectPath, FString& OutError)
	{
		if (!UEditorAssetLibrary::DoesAssetExist(ObjectPath))
		{
			return true;
		}
		if (!UEditorAssetLibrary::DeleteAsset(ObjectPath))
		{
			OutError = FString::Printf(TEXT("E_SAVE: failed to delete existing asset %s"), *ObjectPath);
			return false;
		}
		return true;
	}

	UWidgetBlueprint* CreateWidgetBlueprint(const FString& PackagePath, const FName AssetName, FString& OutError)
	{
		const FString ObjectPath = PackagePath.EndsWith(TEXT("/")) ? PackagePath + AssetName.ToString() : PackagePath + TEXT("/") + AssetName.ToString();

		// Idempotency: always start from a clean asset so stale widgets cannot survive a re-bake.
		if (!DeleteAssetIfExists(ObjectPath, OutError))
		{
			return nullptr;
		}

		FAssetToolsModule& AssetToolsModule = FModuleManager::LoadModuleChecked<FAssetToolsModule>(TEXT("AssetTools"));
		IAssetTools& AssetTools = AssetToolsModule.Get();

		UWidgetBlueprintFactory* Factory = NewObject<UWidgetBlueprintFactory>();
		Factory->BlueprintType = BPTYPE_Normal;
		Factory->ParentClass = UUserWidget::StaticClass();

		UObject* NewAsset = AssetTools.CreateAsset(AssetName.ToString(), PackagePath, UWidgetBlueprint::StaticClass(), Factory);
		UWidgetBlueprint* Blueprint = Cast<UWidgetBlueprint>(NewAsset);
		if (!Blueprint)
		{
			OutError = FString::Printf(TEXT("E_SAVE: AssetTools::CreateAsset returned null for %s"), *ObjectPath);
			return nullptr;
		}

#if UE_VERSION_OLDER_THAN(5, 7, 0)
		// 4.27-5.6 have no bCanCallInitializedWithoutPlayerContext (WidgetBlueprint.h).
#else
		// 5.7 requires this for UMG Widget Preview (WidgetBlueprint.h bCanCallInitializedWithoutPlayerContext).
		Blueprint->bCanCallInitializedWithoutPlayerContext = true;
#endif
		return Blueprint;
	}

	UWidgetTree* GetWidgetTree(UWidgetBlueprint* Blueprint)
	{
		// 5.0+: WidgetTree lives on UBaseWidgetBlueprint (Editor/UnrealEd/Public/BaseWidgetBlueprint.h:17), inherited here.
		return Blueprint ? Blueprint->WidgetTree : nullptr;
	}

	UWidget* ConstructWidget(UWidgetTree* Tree, UClass* WidgetClass, FName WidgetName)
	{
		if (!Tree || !WidgetClass)
		{
			return nullptr;
		}
		// WidgetTree.h:102 — ConstructWidget<T>(TSubclassOf<T>, FName); T only affects the returned cast.
		return Tree->ConstructWidget<UWidget>(WidgetClass, WidgetName);
	}

	void SetRootWidget(UWidgetBlueprint* Blueprint, UWidget* Widget)
	{
		if (UWidgetTree* Tree = GetWidgetTree(Blueprint))
		{
			Tree->Modify();
			Tree->RootWidget = Widget;
		}
	}

	UPanelSlot* AddChild(UWidget* Parent, UWidget* Child)
	{
		UPanelWidget* Panel = Cast<UPanelWidget>(Parent);
		if (!Panel || !Child)
		{
			return nullptr;
		}
		return Panel->AddChild(Child);
	}

	void ApplyCanvasSlot(UCanvasPanelSlot* Slot, const FAnchors& InAnchors, const FMargin& InOffsets, const FVector2D& InAlignment, bool bAutoSize, int32 ZOrder)
	{
		if (!Slot)
		{
			return;
		}

		FAnchorData Layout;
		Layout.Anchors = InAnchors;
		Layout.Offsets = InOffsets;
		Layout.Alignment = InAlignment;

		// CanvasPanelSlot.h:96 — one-shot write of anchors/offsets/alignment
		// (4.27 lacked SetLayout, hence this wrapper from day one).
		Slot->SetLayout(Layout);

		// CanvasPanelSlot.h:144 / :152 — these are deliberately separate calls:
		// auto-size zeroes offsets at layout time, and ZOrder is not part of FAnchorData.
		Slot->SetAutoSize(bAutoSize);
		Slot->SetZOrder(ZOrder);
	}

	namespace
	{
		/**
		 * Slot padding/alignment setters are spelled identically on every UMG slot class but live
		 * on unrelated types, so C++ cannot express "all slots that support it" as one interface.
		 * One template + one list per property keeps that knowledge in a single place: adding a
		 * container is one line, not one branch.
		 */
		template <typename TSlotClass>
		bool SetSlotPadding(UPanelSlot* Slot, const FMargin& InPadding)
		{
			if (TSlotClass* Typed = Cast<TSlotClass>(Slot))
			{
				Typed->SetPadding(InPadding);
				return true;
			}
			return false;
		}

		template <typename TSlotClass>
		bool SetSlotAlign(UPanelSlot* Slot, EHorizontalAlignment HAlign, EVerticalAlignment VAlign)
		{
			if (TSlotClass* Typed = Cast<TSlotClass>(Slot))
			{
				Typed->SetHorizontalAlignment(HAlign);
				Typed->SetVerticalAlignment(VAlign);
				return true;
			}
			return false;
		}
	}

	void ApplyPadding(UPanelSlot* Slot, const FMargin& InPadding)
	{
		if (!Slot)
		{
			return;
		}
		if (SetSlotPadding<UOverlaySlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UVerticalBoxSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UHorizontalBoxSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UButtonSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UBorderSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UGridSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UWrapBoxSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UScrollBoxSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<UWidgetSwitcherSlot>(Slot, InPadding)) return;
		if (SetSlotPadding<USizeBoxSlot>(Slot, InPadding)) return;
		SetSlotPadding<UScaleBoxSlot>(Slot, InPadding);
	}

	void ApplyBoxAlign(UPanelSlot* Slot, uint8 HAlignValue, uint8 VAlignValue)
	{
		if (!Slot)
		{
			return;
		}
		const EHorizontalAlignment HAlignType = static_cast<EHorizontalAlignment>(HAlignValue);
		const EVerticalAlignment VAlignType = static_cast<EVerticalAlignment>(VAlignValue);

		if (SetSlotAlign<UVerticalBoxSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UHorizontalBoxSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UOverlaySlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UBorderSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UGridSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UUniformGridSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UWrapBoxSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UScrollBoxSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<UWidgetSwitcherSlot>(Slot, HAlignType, VAlignType)) return;
		if (SetSlotAlign<USizeBoxSlot>(Slot, HAlignType, VAlignType)) return;
		SetSlotAlign<UScaleBoxSlot>(Slot, HAlignType, VAlignType);
	}

	void ApplyGridCell(UPanelSlot* Slot, int32 Row, int32 Column, int32 Layer, int32 RowSpan, int32 ColumnSpan)
	{
		UGridSlot* GridSlot = Cast<UGridSlot>(Slot);
		if (!GridSlot)
		{
			return;
		}
		GridSlot->SetRow(Row);
		GridSlot->SetColumn(Column);
		GridSlot->SetLayer(Layer);
		GridSlot->SetRowSpan(RowSpan);
		GridSlot->SetColumnSpan(ColumnSpan);
	}

	void ApplyUniformGridCell(UPanelSlot* Slot, int32 Row, int32 Column)
	{
		UUniformGridSlot* UniformSlot = Cast<UUniformGridSlot>(Slot);
		if (!UniformSlot)
		{
			return;
		}
		UniformSlot->SetRow(Row);
		UniformSlot->SetColumn(Column);
	}

	void ApplyWrapFill(UPanelSlot* Slot, bool bFillEmptySpace, float FillSpanWhenLessThan)
	{
		UWrapBoxSlot* WrapSlot = Cast<UWrapBoxSlot>(Slot);
		if (!WrapSlot)
		{
			return;
		}
		WrapSlot->SetFillEmptySpace(bFillEmptySpace);
		WrapSlot->SetFillSpanWhenLessThan(FillSpanWhenLessThan);
	}

	void ApplyBoxSize(UPanelSlot* Slot, int32 SizeRule, float FillWeight)
	{
		FSlateChildSize Size;
		Size.SizeRule = (SizeRule == 1) ? ESlateSizeRule::Fill : ESlateSizeRule::Automatic;
		Size.Value = FillWeight;

		if (UVerticalBoxSlot* VBoxSlot = Cast<UVerticalBoxSlot>(Slot))
		{
			VBoxSlot->SetSize(Size);
		}
		else if (UHorizontalBoxSlot* HBoxSlot = Cast<UHorizontalBoxSlot>(Slot))
		{
			HBoxSlot->SetSize(Size);
		}
	}

	void MarkWidgetVariable(UWidgetBlueprint* Blueprint, UWidget* Widget)
	{
		if (!Blueprint || !Widget)
		{
			return;
		}

		Widget->Modify();
		Widget->bIsVariable = true;

		// Deliberately do NOT call OnVariableAdded() here. Its only effect is to insert one entry
		// into UWidgetBlueprint::WidgetVariableNameToGuidMap, which makes the map non-empty. The
		// widget compiler then takes the "validate" branch of ValidateAndFixUpVariableGuids() and
		// ensureAlways-fails for every *other* widget in the tree ("Widget [X] was added but did
		// not get a GUID"), which is fatal in a commandlet (-unattended).
		// Leaving the map empty makes the compiler take the populate branch and fill deterministic
		// GUIDs for the whole tree itself (WidgetBlueprintCompiler.cpp:769-785). The variable
		// description itself comes from bIsVariable, not from the map.
	}

	bool CompileBlueprint(UWidgetBlueprint* Blueprint, FString& OutError)
	{
		if (!Blueprint)
		{
			OutError = TEXT("E_INTERNAL: null blueprint");
			return false;
		}

		// Required or the hierarchy view stays stale and saves lose children
		// (forums.unrealengine.com/t/361258 — widget tree edits need both Modify() and this).
		Blueprint->Modify();
		FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(Blueprint);

		FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::None);

		if (Blueprint->Status == BS_Error)
		{
			OutError = FString::Printf(TEXT("E_BP_COMPILE: %s failed to compile"), *Blueprint->GetName());
			return false;
		}
		return true;
	}

	bool SaveAsset(UObject* Asset, FString& OutError)
	{
		if (!Asset)
		{
			OutError = TEXT("E_SAVE: null asset");
			return false;
		}
		// EditorScriptingUtilities (UEditorAssetLibrary) instead of UPackage::SavePackage:
		// SavePackage's signature changed in 5.0, this wrapper is stable across generations.
		if (!UEditorAssetLibrary::SaveLoadedAsset(Asset, false))
		{
			OutError = FString::Printf(TEXT("E_SAVE: SaveLoadedAsset failed for %s"), *Asset->GetPathName());
			return false;
		}
		return true;
	}

	bool SavePackageToFile(UPackage* Package, UObject* Asset, const FString& FileName)
	{
		if (!Package || !Asset)
		{
			return false;
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// Package.h:637 — the 4.27 signature is the 9-argument one; FSavePackageArgs arrived with 5.0.
		// TopLevelFlags / SaveFlags mirror what the 5.x path passes below.
		return UPackage::SavePackage(Package, Asset, RF_Public | RF_Standalone, *FileName,
			GError, nullptr, /*bForceByteSwapping*/ false, /*bWarnOfLongFilename*/ false, SAVE_NoError);
#else
		FSavePackageArgs SaveArgs;
		SaveArgs.TopLevelFlags = RF_Public | RF_Standalone;
		SaveArgs.SaveFlags = SAVE_NoError;
		return UPackage::SavePackage(Package, Asset, *FileName, SaveArgs);
#endif
	}

	FSlateBrush GetImageBrush(UImage* Image)	{
		if (!Image)
		{
			return FSlateBrush();
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// Image.h — UImage::Brush is a public UPROPERTY in 4.27; GetBrush() arrived with 5.0.
		return Image->Brush;
#else
		return Image->GetBrush();
#endif
	}

	void SetImageBrush(UImage* Image, const FSlateBrush& Brush)
	{
		if (Image)
		{
			// Image.h — virtual SetBrush exists in 4.27 and 5.x alike.
			Image->SetBrush(Brush);
		}
	}

	FSlateFontInfo GetTextFont(UTextBlock* Text)
	{
		if (!Text)
		{
			return FSlateFontInfo();
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// TextBlock.h — FSlateFontInfo Font is a public UPROPERTY in 4.27; GetFont() is 5.x.
		return Text->Font;
#else
		return Text->GetFont();
#endif
	}

	void ApplyUITextureSettings(UTexture2D* Texture)
	{
		if (!Texture)
		{
			return;
		}
		Texture->SRGB = true;
		Texture->NeverStream = true;
		Texture->MipGenSettings = TMGS_NoMipmaps;
		Texture->Filter = TF_Bilinear;
		Texture->AddressX = TA_Clamp;
		Texture->AddressY = TA_Clamp;
		// TC_EditorIcon is the enum entry the editor labels "User Interface 2D"; the on-disk name has
		// never been TC_UserInterface2D (not in 4.27 and not in 5.7 — verified in TextureDefines.h).
		// With TEXTUREGROUP_UI an uncompressed RGBA8 UI texture is what we want for pixel parity.
		Texture->CompressionSettings = TC_EditorIcon;
		Texture->LODGroup = TEXTUREGROUP_UI;
	}

	int32 GetTextureMipCount(UTexture2D* Texture)
	{
		if (!Texture)
		{
			return INDEX_NONE;
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// Texture2D.h:83 — PlatformData is a public member in 4.27 (GetPlatformData() is 5.x).
		return Texture->PlatformData ? Texture->PlatformData->Mips.Num() : INDEX_NONE;
#else
		return Texture->GetPlatformData() ? Texture->GetPlatformData()->Mips.Num() : INDEX_NONE;
#endif
	}

	bool TextureNeedsResourceRebuild(UTexture2D* Texture)
	{
		if (!Texture)
		{
			return false;
		}
#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// 4.27's GetSizeX() reads PlatformData->SizeX, so comparing it with itself (the 5.x
		// formulation) would always be false; compare against the real first mip instead.
		const FTexturePlatformData* PlatformData = Texture->PlatformData;
		return PlatformData && PlatformData->Mips.Num() > 0 && PlatformData->Mips[0].SizeX != PlatformData->SizeX;
#else
		return Texture->GetPlatformData() && Texture->GetSizeX() != Texture->GetPlatformData()->SizeX;
#endif
	}

	void RebuildTextureResource(UTexture2D* Texture)
	{
		if (!Texture)
		{
			return;
		}
		Texture->ReleaseResource();
		Texture->UpdateResource();
#if !UE_VERSION_OLDER_THAN(5, 0, 0)
		// UTexture::BlockOnAnyAsyncBuild arrived after 4.27 (Texture.h); 4.27's UpdateResource blocks.
		Texture->BlockOnAnyAsyncBuild();
#endif
	}

	void FinishAssetCompilation()
	{
#if !UE_VERSION_OLDER_THAN(5, 0, 0)
		FAssetCompilingManager::Get().FinishAllCompilation();
#endif
		// 4.27 builds texture platform data synchronously through FinishCachePlatformData(),
		// so there is nothing to drain here.
	}

	void EncodeLinearPixelsToPNG(const TArray<FColor>& InLinearPixels, int32 Width, int32 Height, TArray<uint8>& OutPng)
	{
		const int32 Count = InLinearPixels.Num();
		TArray<FLinearColor> LinearPixels;
		LinearPixels.Reserve(Count);
		for (const FColor& Pixel : InLinearPixels)
		{
			LinearPixels.Emplace(Pixel.R / 255.0f, Pixel.G / 255.0f, Pixel.B / 255.0f, Pixel.A / 255.0f);
		}

		TArray<FColor> SrgbPixels;
		SrgbPixels.SetNumUninitialized(Count);

#if UE_VERSION_OLDER_THAN(5, 0, 0)
		// 4.27 has no ConvertFLinearColorsToFColorSRGB (that arrived with 5.x colour management).
		// The input is already quantized to 8 bits, so a 256-entry transfer table is exact:
		// c' = c <= 0.0031308 ? 12.92*c : 1.055*c^(1/2.4) - 0.055
		static const TArray<uint8> LinearToSrgb = []
		{
			TArray<uint8> Table;
			Table.SetNumUninitialized(256);
			for (int32 Index = 0; Index < 256; ++Index)
			{
				const double Linear = Index / 255.0;
				const double Encoded = Linear <= 0.0031308 ? 12.92 * Linear : 1.055 * FMath::Pow(Linear, 1.0 / 2.4) - 0.055;
				Table[Index] = (uint8)FMath::Clamp(FMath::RoundToInt(Encoded * 255.0), 0, 255);
			}
			return Table;
		}();

		for (int32 Index = 0; Index < Count; ++Index)
		{
			const FColor& Pixel = InLinearPixels[Index];
			SrgbPixels[Index] = FColor(LinearToSrgb[Pixel.R], LinearToSrgb[Pixel.G], LinearToSrgb[Pixel.B], Pixel.A);
		}
		// 4.27's ImageUtils only offers CompressImageArray(TArray<FColor>, TArray<uint8>), which
		// swaps R/B on the way into the RGBA PNG.
		FImageUtils::CompressImageArray(Width, Height, SrgbPixels, OutPng);
#else
		ConvertFLinearColorsToFColorSRGB(LinearPixels.GetData(), SrgbPixels.GetData(), Count);

		// 5.x needs the 64-bit allocator and a TArrayView.
		TArray<uint8, FDefaultAllocator64> Png;
		FImageUtils::PNGCompressImageArray(Width, Height, TArrayView<const FColor>(SrgbPixels), Png);
		OutPng.Append(Png.GetData(), Png.Num());
#endif
	}
}
}



