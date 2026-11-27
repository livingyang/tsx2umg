// Copyright Epic Games, Inc. All Rights Reserved.
//
// The ONLY translation unit allowed to include EngineVersionComparison.h.
// Every #if below must carry: version range, reason, engine file reference.

#include "TSX2UMGCompat.h"

#include "Misc/EngineVersionComparison.h"

#if UE_VERSION_OLDER_THAN(5, 0, 0)
	#error "TSX2UMG: G1 (4.27) is not adapted yet. Bake on 5.0+ first, then port WidgetTree/variable APIs here."
#elif UE_VERSION_OLDER_THAN(5, 7, 0)
	#error "TSX2UMG: G2 (5.0-5.6) is not adapted yet. See docs/web-to-umg-design.md §3.3 before enabling."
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

#include "AssetToolsModule.h"
#include "IAssetTools.h"
#include "Modules/ModuleManager.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "EditorAssetLibrary.h"
#include "Misc/PackageName.h"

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
#if UE_VERSION_OLDER_THAN(5, 7, 0)
		return false;
#else
		return true;
#endif
	}

	FString GetVersionTag()
	{
		return FString::Printf(TEXT("%d.%d (adapted)"), ENGINE_MAJOR_VERSION, ENGINE_MINOR_VERSION);
	}

	FText MakeLocalizableText(const FString& Namespace, const FString& Key, const FString& Source)
	{
		// Text.h:535 — AsLocalizable_Advanced(FTextKey Namespace, FTextKey Key, const TCHAR* String)
		// is the only supported way to build a localizable FText from runtime strings
		// (NSLOCTEXT itself requires literals). Gather is handled because the text ends up
		// on a UTextBlock property.
		if (Namespace.IsEmpty() || Key.IsEmpty())
		{
			return FText::FromString(Source);
		}
		return FText::AsLocalizable_Advanced(FTextKey(Namespace), FTextKey(Key), *Source);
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
		// unreachable (guarded by #error above)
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

	void ApplyPadding(UPanelSlot* Slot, const FMargin& InPadding)
	{
		if (UOverlaySlot* OverlaySlot = Cast<UOverlaySlot>(Slot))
		{
			OverlaySlot->SetPadding(InPadding);
		}
		else if (UVerticalBoxSlot* VBoxSlot = Cast<UVerticalBoxSlot>(Slot))
		{
			VBoxSlot->SetPadding(InPadding);
		}
		else if (UHorizontalBoxSlot* HBoxSlot = Cast<UHorizontalBoxSlot>(Slot))
		{
			HBoxSlot->SetPadding(InPadding);
		}
		else if (UButtonSlot* ButtonSlot = Cast<UButtonSlot>(Slot))
		{
			ButtonSlot->SetPadding(InPadding);
		}
	}

	void ApplyBoxAlign(UPanelSlot* Slot, uint8 HAlignValue, uint8 VAlignValue)
	{
		const EHorizontalAlignment HAlignType = static_cast<EHorizontalAlignment>(HAlignValue);
		const EVerticalAlignment VAlignType = static_cast<EVerticalAlignment>(VAlignValue);

		if (UVerticalBoxSlot* VBoxSlot = Cast<UVerticalBoxSlot>(Slot))
		{
			VBoxSlot->SetHorizontalAlignment(HAlignType);
			VBoxSlot->SetVerticalAlignment(VAlignType);
		}
		else if (UHorizontalBoxSlot* HBoxSlot = Cast<UHorizontalBoxSlot>(Slot))
		{
			HBoxSlot->SetHorizontalAlignment(HAlignType);
			HBoxSlot->SetVerticalAlignment(VAlignType);
		}
		else if (UOverlaySlot* OverlaySlot = Cast<UOverlaySlot>(Slot))
		{
			OverlaySlot->SetHorizontalAlignment(HAlignType);
			OverlaySlot->SetVerticalAlignment(VAlignType);
		}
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
}
}



