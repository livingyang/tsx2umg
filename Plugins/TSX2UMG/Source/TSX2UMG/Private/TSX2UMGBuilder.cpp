// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGBuilder.h"
#include "TSX2UMGCompat.h"

#include "WidgetBlueprint.h"
#include "Styling/CoreStyle.h"
#include "Blueprint/WidgetTree.h"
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
#include "Components/SizeBox.h"
#include "Components/SizeBoxSlot.h"
#include "Components/Image.h"
#include "Components/TextBlock.h"
#include "Components/Button.h"
#include "Components/ButtonSlot.h"
#include "Components/Spacer.h"
#include "Components/Border.h"
#include "Components/BorderSlot.h"
#include "Components/GridPanel.h"
#include "Components/GridSlot.h"
#include "Components/UniformGridPanel.h"
#include "Components/UniformGridSlot.h"
#include "Components/WrapBox.h"
#include "Components/WrapBoxSlot.h"
#include "Components/ScrollBox.h"
#include "Components/ScrollBoxSlot.h"
#include "Components/WidgetSwitcher.h"
#include "Components/WidgetSwitcherSlot.h"
#include "Components/ScaleBox.h"
#include "Components/ScaleBoxSlot.h"
#include "Components/ProgressBar.h"
#include "Components/CheckBox.h"
#include "Components/Slider.h"
#include "Components/SpinBox.h"
#include "Components/RichTextBlock.h"
#include "Components/PanelSlot.h"
#include "Components/SlateWrapperTypes.h"
#include "Blueprint/UserWidget.h"
#include "Styling/CoreStyle.h"
#include "Engine/Font.h"

#include "Engine/Texture2D.h"
#include "Engine/FontFace.h"
#include "Misc/ScopeExit.h"

#include "Dom/JsonObject.h"
#include "Dom/JsonValue.h"
#include "Styling/SlateBrush.h"

namespace TSX2UMG
{
namespace
{
	constexpr int32 SlotAuto = 0;
	constexpr int32 SlotFill = 1;

	/** Set for the duration of FTSX2UMGBuilder::Build; see the comment there. */
	const TMap<FString, FString>* GAssetMap = nullptr;

	const FString* FindAssetPath(const FString& Name, const FString& NodePath, FString& OutError)
	{
		if (!GAssetMap)
		{
			OutError = TEXT("E_INTERNAL: asset map not initialized");
			return nullptr;
		}
		const FString* Path = GAssetMap->Find(Name);
		if (!Path)
		{
			OutError = FString::Printf(TEXT("E_ASSET_MISSING: %s references asset '%s' which is not in the assets manifest"), *NodePath, *Name);
			return nullptr;
		}
		return Path;
	}

	UTexture2D* ResolveTexture(const FString& Name, const FString& NodePath, FString& OutError)
	{
		const FString* Path = FindAssetPath(Name, NodePath, OutError);
		if (!Path)
		{
			return nullptr;
		}
		UTexture2D* Texture = LoadObject<UTexture2D>(nullptr, **Path);
		if (!Texture)
		{
			OutError = FString::Printf(TEXT("E_ASSET_MISSING: %s cannot load texture '%s' at %s"), *NodePath, *Name, **Path);
		}
		return Texture;
	}

	UFont* ResolveFont(const FString& Name, const FString& NodePath, FString& OutError)
	{
		const FString* Path = FindAssetPath(Name, NodePath, OutError);
		if (!Path)
		{
			return nullptr;
		}
		UFont* Font = LoadObject<UFont>(nullptr, **Path);
		if (!Font)
		{
			OutError = FString::Printf(TEXT("E_ASSET_MISSING: %s cannot load font '%s' at %s"), *NodePath, *Name, **Path);
		}
		return Font;
	}

	bool ReadNumberArray(const TSharedPtr<FJsonObject>& Obj, const TCHAR* Field, int32 ExpectedCount, TArray<double>& Out)
	{
		const TArray<TSharedPtr<FJsonValue>>* Array = nullptr;
		if (!Obj->TryGetArrayField(Field, Array) || !Array || Array->Num() != ExpectedCount)
		{
			return false;
		}
		Out.Reset();
		for (const TSharedPtr<FJsonValue>& Value : *Array)
		{
			Out.Add(Value->AsNumber());
		}
		return true;
	}

	FLinearColor ParseColor(const FString& InHex, bool& bOutOk)
	{
		bOutOk = false;
		FString Hex = InHex;
		Hex.RemoveFromStart(TEXT("#"));
		if (Hex.Len() != 6 && Hex.Len() != 8)
		{
			return FLinearColor::White;
		}

		FColor Color;
		if (Hex.Len() == 6)
		{
			Color = FColor(
				FParse::HexNumber(*Hex.Mid(0, 2)),
				FParse::HexNumber(*Hex.Mid(2, 2)),
				FParse::HexNumber(*Hex.Mid(4, 2)),
				255);
		}
		else
		{
			Color = FColor(
				FParse::HexNumber(*Hex.Mid(0, 2)),
				FParse::HexNumber(*Hex.Mid(2, 2)),
				FParse::HexNumber(*Hex.Mid(4, 2)),
				FParse::HexNumber(*Hex.Mid(6, 2)));
		}
		bOutOk = true;
		return FLinearColor(Color);
	}

	EHorizontalAlignment ParseHAlign(const FString& Value)
	{
		if (Value == TEXT("center")) { return HAlign_Center; }
		if (Value == TEXT("right") || Value == TEXT("end")) { return HAlign_Right; }
		return HAlign_Left;
	}

	EVerticalAlignment ParseVAlign(const FString& Value)
	{
		if (Value == TEXT("center")) { return VAlign_Center; }
		if (Value == TEXT("bottom") || Value == TEXT("end")) { return VAlign_Bottom; }
		return VAlign_Top;
	}

	UClass* ResolveWidgetClass(const FString& Type)
	{
		if (Type == TEXT("CanvasPanel")) { return UCanvasPanel::StaticClass(); }
		if (Type == TEXT("VerticalBox")) { return UVerticalBox::StaticClass(); }
		if (Type == TEXT("HorizontalBox")) { return UHorizontalBox::StaticClass(); }
		if (Type == TEXT("Overlay")) { return UOverlay::StaticClass(); }
		if (Type == TEXT("SizeBox")) { return USizeBox::StaticClass(); }
		if (Type == TEXT("ScaleBox")) { return UScaleBox::StaticClass(); }
		if (Type == TEXT("Border")) { return UBorder::StaticClass(); }
		if (Type == TEXT("GridPanel")) { return UGridPanel::StaticClass(); }
		if (Type == TEXT("UniformGridPanel")) { return UUniformGridPanel::StaticClass(); }
		if (Type == TEXT("WrapBox")) { return UWrapBox::StaticClass(); }
		if (Type == TEXT("ScrollBox")) { return UScrollBox::StaticClass(); }
		if (Type == TEXT("WidgetSwitcher")) { return UWidgetSwitcher::StaticClass(); }
		if (Type == TEXT("Image")) { return UImage::StaticClass(); }
		if (Type == TEXT("TextBlock")) { return UTextBlock::StaticClass(); }
		if (Type == TEXT("RichTextBlock")) { return URichTextBlock::StaticClass(); }
		if (Type == TEXT("ProgressBar")) { return UProgressBar::StaticClass(); }
		if (Type == TEXT("CheckBox")) { return UCheckBox::StaticClass(); }
		if (Type == TEXT("Slider")) { return USlider::StaticClass(); }
		if (Type == TEXT("SpinBox")) { return USpinBox::StaticClass(); }
		if (Type == TEXT("Button")) { return UButton::StaticClass(); }
		if (Type == TEXT("Spacer")) { return USpacer::StaticClass(); }
		return nullptr;
	}

	/**
	 * A `<wbp ref>` instance is a class the pipeline generated earlier, not a UMG component: the
	 * CLI bakes the component page into /Game/Generated/UI/Components before this page runs (see
	 * docs/web-to-umg-design.md §4.6). Loading the *class* needs the `.WBP_X_C` object path; the
	 * bare asset path yields the UWidgetBlueprint object and fails the UClass cast.
	 */
	UClass* ResolveComponentClass(const FString& Ref, const FString& NodePath, FString& OutError)
	{
		const FString ClassPath = FString::Printf(TEXT("/Game/Generated/UI/Components/WBP_%s.WBP_%s_C"), *Ref, *Ref);
		UClass* WidgetClass = LoadObject<UClass>(nullptr, *ClassPath);
		if (!WidgetClass)
		{
			OutError = FString::Printf(
				TEXT("E_IR_REF: %s component '%s' is not baked (expected class %s); bake its page from examples/components/ first"),
				*NodePath, *Ref, *ClassPath);
			return nullptr;
		}
		if (!WidgetClass->IsChildOf(UUserWidget::StaticClass()))
		{
			OutError = FString::Printf(TEXT("E_IR_REF: %s %s is not a UserWidget class"), *NodePath, *ClassPath);
			return nullptr;
		}
		return WidgetClass;
	}

	bool IsContainerType(const FString& Type)
	{
		return Type == TEXT("CanvasPanel") || Type == TEXT("VerticalBox") || Type == TEXT("HorizontalBox")
			|| Type == TEXT("Overlay") || Type == TEXT("SizeBox") || Type == TEXT("ScaleBox")
			|| Type == TEXT("Border") || Type == TEXT("GridPanel") || Type == TEXT("UniformGridPanel")
			|| Type == TEXT("WrapBox") || Type == TEXT("ScrollBox") || Type == TEXT("WidgetSwitcher")
			|| Type == TEXT("Button") || Type == TEXT("CheckBox");
	}

	/** Slots of the content widgets hold exactly one child. 0 = no cap. */
	int32 ChildLimit(const FString& Type)
	{
		if (Type == TEXT("Button") || Type == TEXT("Border") || Type == TEXT("SizeBox")
			|| Type == TEXT("ScaleBox") || Type == TEXT("ScrollBox") || Type == TEXT("CheckBox"))
		{
			return 1;
		}
		return 0;
	}
}

bool FTSX2UMGBuilder::Build(UWidgetBlueprint* Blueprint, const TSharedPtr<FJsonObject>& Ir, const TMap<FString, FString>& AssetMap, FBuildStats& OutStats, FString& OutError)
{
	// Baking is strictly one page per process (UTSX2UMGCommandlet), so a file-scope lookup is
	// enough and keeps the recursive helpers' signatures small. Nothing here is thread-safe.
	GAssetMap = &AssetMap;
	ON_SCOPE_EXIT { GAssetMap = nullptr; };

	if (!Blueprint || !Ir.IsValid())
	{
		OutError = TEXT("E_INTERNAL: builder got null blueprint or IR");
		return false;
	}

	FString Schema;
	if (!Ir->TryGetStringField(TEXT("schema"), Schema) || Schema != TEXT("umg-ir/1"))
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: expected schema 'umg-ir/1', got '%s'"), *Schema);
		return false;
	}

	const TSharedPtr<FJsonObject>* RootObj = nullptr;
	if (!Ir->TryGetObjectField(TEXT("root"), RootObj) || !RootObj || !RootObj->IsValid())
	{
		OutError = TEXT("E_IR_SCHEMA: missing 'root'");
		return false;
	}

	UWidgetTree* Tree = Compat::GetWidgetTree(Blueprint);
	if (!Tree)
	{
		OutError = TEXT("E_INTERNAL: blueprint has no WidgetTree");
		return false;
	}
	Tree->Modify();

	UWidget* RootWidget = BuildNode(Tree, *RootObj, TEXT("root"), OutStats, OutError);
	if (!RootWidget)
	{
		return false;
	}

	Compat::SetRootWidget(Blueprint, RootWidget);

	// Second pass: variables can only be registered once the tree exists.
	for (const FContractEntry& Contract : OutStats.Contracts)
	{
		if (UWidget* Widget = Tree->FindWidget(FName(*Contract.WidgetName)))
		{
			Compat::MarkWidgetVariable(Blueprint, Widget);
		}
	}
	return true;
}

UWidget* FTSX2UMGBuilder::BuildNode(UWidgetTree* Tree, const TSharedPtr<FJsonObject>& Node, const FString& NodePath, FBuildStats& Stats, FString& OutError)
{
	FString Type;
	if (!Node->TryGetStringField(TEXT("type"), Type))
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s missing 'type'"), *NodePath);
		return nullptr;
	}

	UClass* WidgetClass = nullptr;
	if (Type == TEXT("UserWidgetRef"))
	{
		FString Ref;
		if (!Node->TryGetStringField(TEXT("ref"), Ref) || Ref.IsEmpty())
		{
			OutError = FString::Printf(TEXT("E_IR_REF: %s UserWidgetRef missing 'ref'"), *NodePath);
			return nullptr;
		}
		WidgetClass = ResolveComponentClass(Ref, NodePath, OutError);
		if (!WidgetClass)
		{
			return nullptr;
		}
	}
	else
	{
		WidgetClass = ResolveWidgetClass(Type);
		if (!WidgetClass)
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s has unknown type '%s'"), *NodePath, *Type);
			return nullptr;
		}
	}

	FString Name;
	if (!Node->TryGetStringField(TEXT("name"), Name) || Name.IsEmpty())
	{
		OutError = FString::Printf(TEXT("E_IR_NAME: %s missing 'name'"), *NodePath);
		return nullptr;
	}

	const FName WidgetName(*Name);
	if (Tree->FindWidget(WidgetName))
	{
		OutError = FString::Printf(TEXT("E_IR_NAME: duplicate widget name '%s' at %s"), *Name, *NodePath);
		return nullptr;
	}

	UWidget* Widget = Compat::ConstructWidget(Tree, WidgetClass, WidgetName);
	if (!Widget)
	{
		OutError = FString::Printf(TEXT("E_INTERNAL: ConstructWidget failed for %s (%s)"), *Name, *Type);
		return nullptr;
	}
	Stats.Widgets++;

	// Skins that the author cannot reach from the IR (and that the web preview mirrors in
	// preview.ts) are applied before any authored prop, so `style.color` and `control.*` win.
	ApplyFlatSkin(Widget);

	const TSharedPtr<FJsonObject>* StyleObj = nullptr;
	if (Node->TryGetObjectField(TEXT("style"), StyleObj) && StyleObj && StyleObj->IsValid())
	{
		if (!ApplyStyle(Widget, *StyleObj, NodePath, OutError))
		{
			return nullptr;
		}
	}

	const TSharedPtr<FJsonObject>* BrushObj = nullptr;
	if (Node->TryGetObjectField(TEXT("brush"), BrushObj) && BrushObj && BrushObj->IsValid())
	{
		if (!ApplyBrush(Widget, *BrushObj, NodePath, OutError))
		{
			return nullptr;
		}
	}

	const TSharedPtr<FJsonObject>* TextObj = nullptr;
	if (Node->TryGetObjectField(TEXT("text"), TextObj) && TextObj && TextObj->IsValid())
	{
		if (!ApplyText(Widget, *TextObj, NodePath, OutError))
		{
			return nullptr;
		}
	}

	const TSharedPtr<FJsonObject>* ControlObj = nullptr;
	if (Node->TryGetObjectField(TEXT("control"), ControlObj) && ControlObj && ControlObj->IsValid())
	{
		if (!ApplyControl(Widget, Type, *ControlObj, NodePath, OutError))
		{
			return nullptr;
		}
	}

	// Children (containers only). Content widgets (Button/Border/SizeBox/ScaleBox/ScrollBox/
	// CheckBox) accept exactly one.
	const TArray<TSharedPtr<FJsonValue>>* Children = nullptr;
	const bool bHasChildren = Node->TryGetArrayField(TEXT("children"), Children) && Children;

	if (bHasChildren && !IsContainerType(Type))
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s type '%s' cannot have children"), *NodePath, *Type);
		return nullptr;
	}
	const int32 Limit = ChildLimit(Type);
	if (bHasChildren && Limit > 0 && Children->Num() > Limit)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s %s accepts at most %d child, got %d"), *NodePath, *Type, Limit, Children->Num());
		return nullptr;
	}

	if (bHasChildren)
	{
		for (int32 Index = 0; Index < Children->Num(); ++Index)
		{
			const FString ChildPath = FString::Printf(TEXT("%s/children[%d]"), *NodePath, Index);
			const TSharedPtr<FJsonObject>* ChildContainer = nullptr;
			if (!(*Children)[Index]->TryGetObject(ChildContainer) || !ChildContainer || !ChildContainer->IsValid())
			{
				OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s is not an object"), *ChildPath);
				return nullptr;
			}

			const TSharedPtr<FJsonObject>* ChildObj = nullptr;
			if (!(*ChildContainer)->TryGetObjectField(TEXT("widget"), ChildObj) || !ChildObj || !ChildObj->IsValid())
			{
				OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s missing 'widget'"), *ChildPath);
				return nullptr;
			}

			UWidget* ChildWidget = BuildNode(Tree, *ChildObj, ChildPath + TEXT("/widget"), Stats, OutError);
			if (!ChildWidget)
			{
				return nullptr;
			}

			UPanelSlot* Slot = Compat::AddChild(Widget, ChildWidget);
			if (!Slot)
			{
				OutError = FString::Printf(TEXT("E_INTERNAL: AddChild failed for %s under %s"), *ChildWidget->GetName(), *Name);
				return nullptr;
			}

			const TSharedPtr<FJsonObject>* SlotObj = nullptr;
			if ((*ChildContainer)->TryGetObjectField(TEXT("slot"), SlotObj) && SlotObj && SlotObj->IsValid())
			{
				if (!ApplySlot(ChildWidget, Slot, *SlotObj, ChildPath + TEXT("/slot"), OutError))
				{
					return nullptr;
				}
			}
		}
	}

	// Contract discovery: interactive widgets become variables and are reported to the host.
	// The actual bIsVariable/GUID registration happens after the root is set (see Build()).
	if (Type == TEXT("Button"))
	{
		Stats.Variables++;
		Stats.Contracts.Add(FContractEntry{ Name, TEXT("OnClicked") });
	}
	else if (Type == TEXT("CheckBox"))
	{
		Stats.Variables++;
		Stats.Contracts.Add(FContractEntry{ Name, TEXT("OnCheckStateChanged") });
	}
	else if (Type == TEXT("Slider") || Type == TEXT("SpinBox"))
	{
		Stats.Variables++;
		Stats.Contracts.Add(FContractEntry{ Name, TEXT("OnValueChanged") });
	}

	return Widget;
}

bool FTSX2UMGBuilder::ApplySlot(UWidget* Child, UPanelSlot* Slot, const TSharedPtr<FJsonObject>& SlotObj, const FString& NodePath, FString& OutError)
{
	TArray<double> Anchors, Offsets, Alignment;

	if (UCanvasPanelSlot* CanvasSlot = Cast<UCanvasPanelSlot>(Slot))
	{
		const bool bHasAnchors = ReadNumberArray(SlotObj, TEXT("anchors"), 4, Anchors);
		const bool bHasOffsets = ReadNumberArray(SlotObj, TEXT("offsets"), 4, Offsets);
		const bool bHasAlignment = ReadNumberArray(SlotObj, TEXT("alignment"), 2, Alignment);

		if (!bHasAnchors || !bHasOffsets)
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s CanvasPanel slot needs 'anchors'[4] and 'offsets'[4]"), *NodePath);
			return false;
		}

		bool bAutoSize = false;
		SlotObj->TryGetBoolField(TEXT("autoSize"), bAutoSize);

		int32 ZOrder = 0;
		SlotObj->TryGetNumberField(TEXT("z"), ZOrder);

		const FAnchors SlotAnchors(
			static_cast<float>(Anchors[0]), static_cast<float>(Anchors[1]),
			static_cast<float>(Anchors[2]), static_cast<float>(Anchors[3]));

		// IR (and the web preview) spell canvas offsets as absolute edges: [left, top, right,
		// bottom] measured inside the canvas, so size = right-left / bottom-top.
		// UCanvasPanelSlot does NOT store that: per axis it stores Left/Top as the position and
		// Right/Bottom as the *size* when the axis is not stretched (UCanvasPanelSlot::SetSize
		// writes Offsets.Right = Size.X), and as margins from both anchors when it is stretched.
		// Writing absolute edges straight through makes every canvas child too big by its own
		// left/top offset - invisible as long as the content is content-sized, obvious the moment
		// a child is supposed to fill its slot.
		const bool bStretchX = Anchors[0] != Anchors[2];
		const bool bStretchY = Anchors[1] != Anchors[3];

		const FMargin SlotOffsets(
			static_cast<float>(Offsets[0]),
			static_cast<float>(Offsets[1]),
			static_cast<float>(bStretchX ? Offsets[2] : Offsets[2] - Offsets[0]),
			static_cast<float>(bStretchY ? Offsets[3] : Offsets[3] - Offsets[1]));

		const FVector2D SlotAlignment = bHasAlignment
			? FVector2D(Alignment[0], Alignment[1])
			: FVector2D::ZeroVector;

		Compat::ApplyCanvasSlot(CanvasSlot, SlotAnchors, SlotOffsets, SlotAlignment, bAutoSize, ZOrder);
		return true;
	}

	// Everything below is a slot of a panel/content widget. Which keys are legal depends on the
	// slot class, so the table mirrors check.ts SLOT_KEYS one to one: an author typo must fail
	// here with the same E_IR_SLOT the Node side already reported.
	const bool bBox = Cast<UVerticalBoxSlot>(Slot) != nullptr;
	const bool bHBox = Cast<UHorizontalBoxSlot>(Slot) != nullptr;
	const bool bAlignOnly = Cast<UOverlaySlot>(Slot) || Cast<UButtonSlot>(Slot) || Cast<UBorderSlot>(Slot)
		|| Cast<UScrollBoxSlot>(Slot) || Cast<UWidgetSwitcherSlot>(Slot) || Cast<USizeBoxSlot>(Slot)
		|| Cast<UScaleBoxSlot>(Slot);
	UGridSlot* GridSlot = Cast<UGridSlot>(Slot);
	UUniformGridSlot* UniformGridSlot = Cast<UUniformGridSlot>(Slot);
	UWrapBoxSlot* WrapBoxSlot = Cast<UWrapBoxSlot>(Slot);

	if (!bBox && !bHBox && !bAlignOnly && !GridSlot && !UniformGridSlot && !WrapBoxSlot)
	{
		// A neutral slot (a custom panel added later). Nothing to validate, nothing to write.
		return true;
	}

	TSet<FString> Allowed;
	if (bBox || bHBox)
	{
		Allowed = { TEXT("padding"), TEXT("hAlign"), TEXT("align"), TEXT("vAlign"), TEXT("size"), TEXT("fillWeight") };
	}
	else if (GridSlot)
	{
		Allowed = { TEXT("padding"), TEXT("hAlign"), TEXT("align"), TEXT("vAlign"), TEXT("row"), TEXT("column"), TEXT("layer"), TEXT("rowSpan"), TEXT("columnSpan") };
	}
	else if (UniformGridSlot)
	{
		Allowed = { TEXT("hAlign"), TEXT("align"), TEXT("vAlign"), TEXT("row"), TEXT("column") };
	}
	else if (WrapBoxSlot)
	{
		Allowed = { TEXT("padding"), TEXT("hAlign"), TEXT("align"), TEXT("vAlign"), TEXT("fill"), TEXT("fillSpanWhenLessThan") };
	}
	else
	{
		Allowed = { TEXT("padding"), TEXT("hAlign"), TEXT("align"), TEXT("vAlign") };
	}

	for (const TPair<FString, TSharedPtr<FJsonValue>>& Pair : SlotObj->Values)
	{
		if (!Allowed.Contains(Pair.Key))
		{
			OutError = FString::Printf(TEXT("E_IR_SLOT: %s '%s' is not a slot field of the parent"), *NodePath, *Pair.Key);
			return false;
		}
	}

	TArray<double> Padding;
	if (ReadNumberArray(SlotObj, TEXT("padding"), 4, Padding))
	{
		Compat::ApplyPadding(Slot, FMargin(Padding[0], Padding[1], Padding[2], Padding[3]));
	}

	FString HAlignValue, VAlignValue;
	if (SlotObj->TryGetStringField(TEXT("hAlign"), HAlignValue) || SlotObj->TryGetStringField(TEXT("align"), HAlignValue))
	{
		// 'align' applies to the cross axis of the parent box: VBox → horizontal.
		const uint8 H = static_cast<uint8>(ParseHAlign(HAlignValue));
		const uint8 V = SlotObj->TryGetStringField(TEXT("vAlign"), VAlignValue)
			? static_cast<uint8>(ParseVAlign(VAlignValue))
			: static_cast<uint8>(VAlign_Fill);
		Compat::ApplyBoxAlign(Slot, H, V);
	}

	if (bBox || bHBox)
	{
		FString SizeValue;
		if (SlotObj->TryGetStringField(TEXT("size"), SizeValue))
		{
			double FillWeight = 1.0;
			SlotObj->TryGetNumberField(TEXT("fillWeight"), FillWeight);
			Compat::ApplyBoxSize(Slot, SizeValue == TEXT("fill") ? SlotFill : SlotAuto, static_cast<float>(FillWeight));
		}
	}

	if (GridSlot)
	{
		int32 Row = 0, Column = 0, Layer = 0, RowSpan = 1, ColumnSpan = 1;
		SlotObj->TryGetNumberField(TEXT("row"), Row);
		SlotObj->TryGetNumberField(TEXT("column"), Column);
		SlotObj->TryGetNumberField(TEXT("layer"), Layer);
		SlotObj->TryGetNumberField(TEXT("rowSpan"), RowSpan);
		SlotObj->TryGetNumberField(TEXT("columnSpan"), ColumnSpan);
		Compat::ApplyGridCell(Slot, Row, Column, Layer, RowSpan, ColumnSpan);
	}

	if (UniformGridSlot)
	{
		int32 Row = 0, Column = 0;
		SlotObj->TryGetNumberField(TEXT("row"), Row);
		SlotObj->TryGetNumberField(TEXT("column"), Column);
		Compat::ApplyUniformGridCell(Slot, Row, Column);
	}

	if (WrapBoxSlot)
	{
		bool bFill = false;
		double FillSpanWhenLessThan = 0.0;
		SlotObj->TryGetBoolField(TEXT("fill"), bFill);
		SlotObj->TryGetNumberField(TEXT("fillSpanWhenLessThan"), FillSpanWhenLessThan);
		Compat::ApplyWrapFill(Slot, bFill, static_cast<float>(FillSpanWhenLessThan));
	}
	return true;
}

namespace TSX2UMGSkin
{
/** The engine's white brush copied and tinted; `Size` is the image size when it matters (marks). */
FSlateBrush Flat(const FLinearColor& Color, const FVector2D& Size = FVector2D::ZeroVector)
{
	const FSlateBrush* White = FCoreStyle::Get().GetBrush(TEXT("WhiteBrush"));
	FSlateBrush Brush = White ? *White : FSlateBrush();
	Brush.DrawAs = ESlateBrushDrawType::Image;
	Brush.TintColor = FSlateColor(Color);
	if (Size.X > 0.0f || Size.Y > 0.0f)
	{
		Brush.ImageSize = Size;
	}
	return Brush;
}

// The tint has to be a linear colour (FLinearColor(FColor) is the sRGB -> linear conversion), so
// author-facing hex goes through ParseColor instead of pasted float triples.
FLinearColor Hex(const TCHAR* InHex)
{
	bool bOk = false;
	const FLinearColor Color = ParseColor(InHex, bOk);
	check(bOk);
	return Color;
}

// Palette. The web preview carries the same hex literals in preview.ts (CheckBox/Slider/SpinBox
// cases); change both or the acceptance pages report a tint difference.
const FLinearColor CheckBoxOff = Hex(TEXT("#3A3A44"));
const FLinearColor CheckBoxOn = Hex(TEXT("#6FB3FF"));
const FLinearColor SliderTrack = Hex(TEXT("#3A3A44"));
const FLinearColor SliderThumb = Hex(TEXT("#F2F2F5"));
const FLinearColor SpinBoxFill = Hex(TEXT("#2A2A33"));
}

void FTSX2UMGBuilder::ApplyFlatSkin(UWidget* Widget)
{
	// CheckBox / Slider / SpinBox keep per-generation engine skins: 4.27 draws a small square
	// check box and a square slider handle out of a bitmap skin, 5.x draws different ones, and none
	// of it is reachable from the IR or reproducible in the web preview without shipping icon art.
	// Both channels are pinned to one flat spec instead: a checkbox that only changes colour when
	// checked (no tick glyph), a slider with a track and a square thumb (UMG has no "filled" segment,
	// so the preview must not draw one), and a spin box with a flat background that keeps the engine
	// arrows. See preview.ts `applyFlatSkins` for the same numbers.
	if (UCheckBox* Check = Cast<UCheckBox>(Widget))
	{
		FCheckBoxStyle Style;
		Style.CheckBoxType = ESlateCheckBoxType::CheckBox;
		Style.UncheckedImage = TSX2UMGSkin::Flat(TSX2UMGSkin::CheckBoxOff, FVector2D(22.0f, 22.0f));
		Style.UncheckedHoveredImage = TSX2UMGSkin::Flat(FMath::Lerp(TSX2UMGSkin::CheckBoxOff, FLinearColor::White, 0.12f), FVector2D(22.0f, 22.0f));
		Style.UncheckedPressedImage = Style.UncheckedHoveredImage;
		Style.CheckedImage = TSX2UMGSkin::Flat(TSX2UMGSkin::CheckBoxOn, FVector2D(22.0f, 22.0f));
		Style.CheckedHoveredImage = TSX2UMGSkin::Flat(FMath::Lerp(TSX2UMGSkin::CheckBoxOn, FLinearColor::White, 0.12f), FVector2D(22.0f, 22.0f));
		Style.CheckedPressedImage = Style.CheckedHoveredImage;
		Style.UndeterminedImage = Style.UncheckedImage;
		Style.UndeterminedHoveredImage = Style.UncheckedHoveredImage;
		Style.UndeterminedPressedImage = Style.UncheckedPressedImage;
		// 10px between the box and the label is the gap the preview draws.
		Style.Padding = FMargin(0.0f, 0.0f, 10.0f, 0.0f);
		Style.ForegroundColor = FSlateColor(FLinearColor::White);
		Check->WidgetStyle = Style;
	}
	else if (USlider* Slider = Cast<USlider>(Widget))
	{
		FSliderStyle Style;
		Style.NormalBarImage = TSX2UMGSkin::Flat(TSX2UMGSkin::SliderTrack, FVector2D(0.0f, 6.0f));
		Style.HoveredBarImage = Style.NormalBarImage;
		Style.DisabledBarImage = TSX2UMGSkin::Flat(FLinearColor(TSX2UMGSkin::SliderTrack.R, TSX2UMGSkin::SliderTrack.G, TSX2UMGSkin::SliderTrack.B, 0.4f), FVector2D(0.0f, 6.0f));
		Style.NormalThumbImage = TSX2UMGSkin::Flat(TSX2UMGSkin::SliderThumb, FVector2D(18.0f, 18.0f));
		Style.HoveredThumbImage = Style.NormalThumbImage;
		Style.DisabledThumbImage = TSX2UMGSkin::Flat(FLinearColor(0.6f, 0.6f, 0.62f), FVector2D(18.0f, 18.0f));
		Style.BarThickness = 6.0f;
		Slider->WidgetStyle = Style;
	}
	else if (USpinBox* Spin = Cast<USpinBox>(Widget))
	{
		// Only the background is replaced: the arrow images stay the engine's, and the preview draws
		// the same triangle glyphs. The editable text box inside keeps its own engine style, which is
		// why the fill is kept close to the engine default (a light fill regressed here: the inner
		// SEditableTextBox paints its own background on top).
		FSpinBoxStyle Style = Spin->WidgetStyle;
		Style.BackgroundBrush = TSX2UMGSkin::Flat(TSX2UMGSkin::SpinBoxFill);
		Style.HoveredBackgroundBrush = Style.BackgroundBrush;
		Style.ForegroundColor = FSlateColor(FLinearColor::White);
		Spin->WidgetStyle = Style;
	}
}

bool FTSX2UMGBuilder::ApplyStyle(UWidget* Widget, const TSharedPtr<FJsonObject>& StyleObj, const FString& NodePath, FString& OutError)
{	FString ColorValue;
	if (StyleObj->TryGetStringField(TEXT("color"), ColorValue))
	{
		bool bOk = false;
		const FLinearColor Color = ParseColor(ColorValue, bOk);
		if (!bOk)
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s bad color '%s'"), *NodePath, *ColorValue);
			return false;
		}
		if (UImage* Image = Cast<UImage>(Widget))
		{
			Image->SetColorAndOpacity(Color);
		}
		else if (UTextBlock* Text = Cast<UTextBlock>(Widget))
		{
			Text->SetColorAndOpacity(FSlateColor(Color));
		}
		else if (UButton* Button = Cast<UButton>(Widget))
		{
			// SetBackgroundColor is a *multiplier* over the engine's default button brush, and that
			// brush is a light gradient image: every button baked ~0.75x darker than the design
			// colour (measured 34,83,173 vs #2D6CDF = 45,108,223). Replace the style with flat
			// colour brushes so `color` is the colour; hover/pressed stay derived from it instead
			// of from a per-generation engine skin.
			const FSlateBrush* WhiteBrush = FCoreStyle::Get().GetBrush(TEXT("WhiteBrush"));
			if (!WhiteBrush)
			{
				Button->SetBackgroundColor(Color);
				return true;
			}
			const auto FlatBrush = [WhiteBrush](const FLinearColor& InColor)
			{
				FSlateBrush Brush = *WhiteBrush;
				Brush.DrawAs = ESlateBrushDrawType::Box;
				Brush.TintColor = FSlateColor(InColor);
				return Brush;
			};

			FButtonStyle Style;
			Style.Normal = FlatBrush(Color);
			Style.Hovered = FlatBrush(FMath::Lerp(Color, FLinearColor::White, 0.12f));
			Style.Pressed = FlatBrush(FMath::Lerp(Color, FLinearColor::Black, 0.15f));
			Style.Disabled = FlatBrush(FLinearColor(Color.R, Color.G, Color.B, Color.A * 0.4f));
			Style.NormalPadding = FMargin(0.0f);
			Style.PressedPadding = FMargin(0.0f);
			Button->SetStyle(Style);
		}
		else if (UBorder* Border = Cast<UBorder>(Widget))
		{
			Border->SetBrushColor(Color);
		}
		else if (UProgressBar* Progress = Cast<UProgressBar>(Widget))
		{
			Progress->SetFillColorAndOpacity(Color);
		}
		else if (USlider* Slider = Cast<USlider>(Widget))
		{
			Slider->SetSliderBarColor(Color);
		}
		else if (URichTextBlock* RichText = Cast<URichTextBlock>(Widget))
		{
			RichText->SetDefaultColorAndOpacity(FSlateColor(Color));
		}
	}

	double Opacity = 1.0;
	if (StyleObj->TryGetNumberField(TEXT("opacity"), Opacity))
	{
		Widget->SetRenderOpacity(static_cast<float>(FMath::Clamp(Opacity, 0.0, 1.0)));
	}

	bool bVisible = true;
	if (StyleObj->TryGetBoolField(TEXT("visible"), bVisible))
	{
		Widget->SetVisibility(bVisible ? ESlateVisibility::Visible : ESlateVisibility::Collapsed);
	}
	return true;
}

bool FTSX2UMGBuilder::ApplyBrush(UWidget* Widget, const TSharedPtr<FJsonObject>& BrushObj, const FString& NodePath, FString& OutError)
{
	UImage* Image = Cast<UImage>(Widget);
	UBorder* Border = Cast<UBorder>(Widget);
	UButton* Button = Cast<UButton>(Widget);
	if (!Image && !Border && !Button)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s 'brush' is only valid on Image/Border/Button"), *NodePath);
		return false;
	}

	FString ImageName;
	if (BrushObj->TryGetStringField(TEXT("image"), ImageName) && !ImageName.IsEmpty())
	{
		UTexture2D* Texture = ResolveTexture(ImageName, NodePath, OutError);
		if (!Texture)
		{
			return false;
		}
		// Build the brush explicitly instead of relying on SetBrushFromTexture: the helper
		// leaves ImageType at NoResource in some paths, and a brush with NoResource is drawn
		// through Slate's "missing resource" fallback (flat gray, half alpha) even though the
		// texture object and its RHI resource are perfectly fine. A Border gets a fresh brush
		// (it has no getter across all supported generations); the Image keeps its own brush so
		// the nine-slice margins set below survive.
		FSlateBrush Brush = Image ? Compat::GetImageBrush(Image) : FSlateBrush();
		Brush.SetResourceObject(Texture);
		Brush.ImageType = ESlateBrushImageType::FullColor;
		Brush.DrawAs = ESlateBrushDrawType::Image;
		Brush.ImageSize = FVector2D(
			static_cast<float>(Texture->GetSizeX()),
			static_cast<float>(Texture->GetSizeY()));

		if (Image)
		{
			Image->SetBrush(Brush);
		}
		else if (Border)
		{
			Border->SetBrush(Brush);
		}
		else
		{
			// UButton has no texture brush of its own; keep the tint-only fallback and be explicit.
			UE_LOG(LogTemp, Warning, TEXT("TSX2UMG: %s Button does not support 'brush.image' in M1, ignored"), *NodePath);
		}
	}

	FString DrawAsValue;
	if (BrushObj->TryGetStringField(TEXT("drawAs"), DrawAsValue))
	{
		ESlateBrushDrawType::Type DrawAs = ESlateBrushDrawType::Image;
		if (DrawAsValue == TEXT("box")) { DrawAs = ESlateBrushDrawType::Box; }
		else if (DrawAsValue == TEXT("border")) { DrawAs = ESlateBrushDrawType::Border; }

		if (Image)
		{
			FSlateBrush Brush = Compat::GetImageBrush(Image);
			Brush.DrawAs = DrawAs;
			TArray<double> SliceMargin;
			if (ReadNumberArray(BrushObj, TEXT("margin"), 4, SliceMargin))
			{
				Brush.Margin = FMargin(SliceMargin[0], SliceMargin[1], SliceMargin[2], SliceMargin[3]);
			}
			Image->SetBrush(Brush);
		}
	}
	return true;
}

bool FTSX2UMGBuilder::ApplyText(UWidget* Widget, const TSharedPtr<FJsonObject>& TextObj, const FString& NodePath, FString& OutError)
{
	UTextBlock* Text = Cast<UTextBlock>(Widget);
	URichTextBlock* RichText = Cast<URichTextBlock>(Widget);
	if (!Text && !RichText)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s 'text' is only valid on TextBlock/RichTextBlock"), *NodePath);
		return false;
	}

	FString LocalizationKey, DefaultText, Namespace = TEXT("UMGGen");
	TextObj->TryGetStringField(TEXT("key"), LocalizationKey);
	TextObj->TryGetStringField(TEXT("default"), DefaultText);
	TextObj->TryGetStringField(TEXT("namespace"), Namespace);

	if (DefaultText.IsEmpty() && LocalizationKey.IsEmpty())
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s text needs 'key' or 'default'"), *NodePath);
		return false;
	}

	const FText Value = LocalizationKey.IsEmpty()
		? FText::FromString(DefaultText)
		: Compat::MakeLocalizableText(Namespace, LocalizationKey, DefaultText);

	// Rich text keeps its own style block (a URichTextBlock has no UTextBlock::Font); take the
	// current default style and override only what the IR states.
	FSlateFontInfo Font = Text ? Compat::GetTextFont(Text) : RichText->GetDefaultTextStyle().Font;

	// FSlateFontInfo::Size is in *points* for a composite font, and Slate renders at 96 dpi, so a
	// point measures 96/72 = 4/3 px. The IR (and the web preview) speak design pixels, hence the
	// conversion: without it every UMG string came out exactly 1.33x too large, which is the
	// "font metric" delta the first comparison rounds kept reporting.
	constexpr double PointsPerPixel = 0.75;
	double Size = 0.0;
	if (TextObj->TryGetNumberField(TEXT("size"), Size) && Size > 0.0)
	{
		Font.Size = FMath::Max(1, FMath::RoundToInt(Size * PointsPerPixel));
	}

	FString FontName;
	if (TextObj->TryGetStringField(TEXT("font"), FontName) && !FontName.IsEmpty())
	{
		UFont* FontObject = ResolveFont(FontName, NodePath, OutError);
		if (!FontObject)
		{
			return false;
		}
		// Rebuild the info around the imported UFont, keeping the size resolved above (already in
		// points; passing px here would re-introduce the 4/3 error).
		Font = FSlateFontInfo(static_cast<const UObject*>(FontObject), static_cast<float>(Font.Size == 0 ? 18 : Font.Size), FName(TEXT("Regular")));
	}

	FString Typeface;
	if (TextObj->TryGetStringField(TEXT("typeface"), Typeface) && !Typeface.IsEmpty())
	{
		Font.TypefaceFontName = FName(Typeface);
	}

	FLinearColor Color = FLinearColor::White;
	bool bHasColor = false;
	FString TextColor;
	if (TextObj->TryGetStringField(TEXT("color"), TextColor))
	{
		bool bOk = false;
		Color = ParseColor(TextColor, bOk);
		if (!bOk)
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s bad text color '%s'"), *NodePath, *TextColor);
			return false;
		}
		bHasColor = true;
	}

	ETextJustify::Type Justification = ETextJustify::Left;
	FString Justify;
	if (TextObj->TryGetStringField(TEXT("justify"), Justify))
	{
		if (Justify == TEXT("center")) { Justification = ETextJustify::Center; }
		else if (Justify == TEXT("right")) { Justification = ETextJustify::Right; }
	}

	if (Text)
	{
		Text->SetText(Value);
		Text->SetFont(Font);
		if (bHasColor)
		{
			Text->SetColorAndOpacity(FSlateColor(Color));
		}
		Text->SetJustification(Justification);
	}
	else
	{
		RichText->SetText(Value);
		// A URichTextBlock resolves every run through its default text style. The widget default
		// style carries no usable font face, so plain text comes out as one "missing glyph" box
		// per character. When the IR names no imported font, fall back to the same Roboto face a
		// TextBlock uses; then rich text looks exactly like a TextBlock for unstyled content.
		if (FontName.IsEmpty())
		{
			Font = FCoreStyle::GetDefaultFontStyle(FName(TEXT("Regular")), Font.Size > 0 ? Font.Size : 18);
		}
		RichText->SetDefaultFont(Font);
		if (bHasColor)
		{
			RichText->SetDefaultColorAndOpacity(FSlateColor(Color));
		}
		RichText->SetJustification(Justification);
	}
	return true;
}

/**
 * Widget-level scalars. The allowed key set mirrors JSX CONTROL_SPECS: a key that table does not
 * declare for this type is an author bug and must fail loudly instead of being silently dropped.
 */
bool FTSX2UMGBuilder::ApplyControl(UWidget* Widget, const FString& Type, const TSharedPtr<FJsonObject>& ControlObj, const FString& NodePath, FString& OutError)
{
	TSet<FString> Allowed;
	if (Type == TEXT("Border"))
	{
		Allowed = { TEXT("padding"), TEXT("hAlign"), TEXT("vAlign") };
	}
	else if (Type == TEXT("UniformGridPanel"))
	{
		Allowed = { TEXT("slotPadding"), TEXT("minSlotWidth"), TEXT("minSlotHeight") };
	}
	else if (Type == TEXT("WrapBox"))
	{
		Allowed = { TEXT("innerPadding") };
	}
	else if (Type == TEXT("WidgetSwitcher"))
	{
		Allowed = { TEXT("index") };
	}
	else if (Type == TEXT("ScrollBox"))
	{
		Allowed = { TEXT("orientation") };
	}
	else if (Type == TEXT("ScaleBox"))
	{
		Allowed = { TEXT("stretch"), TEXT("userScale") };
	}
	else if (Type == TEXT("ProgressBar"))
	{
		Allowed = { TEXT("percent"), TEXT("fillColor") };
	}
	else if (Type == TEXT("CheckBox"))
	{
		Allowed = { TEXT("checked") };
	}
	else if (Type == TEXT("Slider"))
	{
		Allowed = { TEXT("value"), TEXT("min"), TEXT("max") };
	}
	else if (Type == TEXT("SpinBox"))
	{
		Allowed = { TEXT("value"), TEXT("min"), TEXT("max"), TEXT("fractionalDigits") };
	}
	else if (Type == TEXT("SizeBox"))
	{
		Allowed = { TEXT("widthOverride"), TEXT("heightOverride"), TEXT("minWidthOverride"), TEXT("minHeightOverride") };
	}
	else
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s type '%s' does not accept a 'control' block"), *NodePath, *Type);
		return false;
	}

	for (const TPair<FString, TSharedPtr<FJsonValue>>& Pair : ControlObj->Values)
	{
		if (!Allowed.Contains(Pair.Key))
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s '%s' is not a %s control property"), *NodePath, *Pair.Key, *Type);
			return false;
		}
	}

	if (UBorder* Border = Cast<UBorder>(Widget))
	{
		TArray<double> Padding;
		double Uniform = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("padding"), Uniform))
		{
			Border->SetPadding(FMargin(Uniform));
		}
		else if (ReadNumberArray(ControlObj, TEXT("padding"), 4, Padding))
		{
			Border->SetPadding(FMargin(Padding[0], Padding[1], Padding[2], Padding[3]));
		}
		FString HAlignValue, VAlignValue;
		if (ControlObj->TryGetStringField(TEXT("hAlign"), HAlignValue))
		{
			Border->SetHorizontalAlignment(ParseHAlign(HAlignValue));
		}
		if (ControlObj->TryGetStringField(TEXT("vAlign"), VAlignValue))
		{
			Border->SetVerticalAlignment(ParseVAlign(VAlignValue));
		}
	}
	else if (UUniformGridPanel* UniformGrid = Cast<UUniformGridPanel>(Widget))
	{
		double SlotPadding = 0.0, MinWidth = 0.0, MinHeight = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("slotPadding"), SlotPadding)) { UniformGrid->SetSlotPadding(FMargin(SlotPadding)); }
		if (ControlObj->TryGetNumberField(TEXT("minSlotWidth"), MinWidth)) { UniformGrid->SetMinDesiredSlotWidth(static_cast<float>(MinWidth)); }
		if (ControlObj->TryGetNumberField(TEXT("minSlotHeight"), MinHeight)) { UniformGrid->SetMinDesiredSlotHeight(static_cast<float>(MinHeight)); }
	}
	else if (UWrapBox* Wrap = Cast<UWrapBox>(Widget))
	{
		TArray<double> InnerPadding;
		if (ReadNumberArray(ControlObj, TEXT("innerPadding"), 2, InnerPadding))
		{
			Wrap->SetInnerSlotPadding(FVector2D(InnerPadding[0], InnerPadding[1]));
		}
	}
	else if (UWidgetSwitcher* Switcher = Cast<UWidgetSwitcher>(Widget))
	{
		double Index = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("index"), Index))
		{
			Switcher->SetActiveWidgetIndex(static_cast<int32>(Index));
		}
	}
	else if (UScrollBox* Scroll = Cast<UScrollBox>(Widget))
	{
		FString Orientation;
		if (ControlObj->TryGetStringField(TEXT("orientation"), Orientation))
		{
			Scroll->SetOrientation(Orientation == TEXT("horizontal") ? Orient_Horizontal : Orient_Vertical);
		}
	}
	else if (UScaleBox* Scale = Cast<UScaleBox>(Widget))
	{
		FString StretchValue;
		if (ControlObj->TryGetStringField(TEXT("stretch"), StretchValue))
		{
			EStretch::Type Stretch = EStretch::ScaleToFit;
			if (StretchValue == TEXT("none")) { Stretch = EStretch::None; }
			else if (StretchValue == TEXT("fill")) { Stretch = EStretch::Fill; }
			else if (StretchValue == TEXT("scaleToFitX")) { Stretch = EStretch::ScaleToFitX; }
			else if (StretchValue == TEXT("scaleToFitY")) { Stretch = EStretch::ScaleToFitY; }
			else if (StretchValue == TEXT("scaleToFill")) { Stretch = EStretch::ScaleToFill; }
			else if (StretchValue == TEXT("userSpecified")) { Stretch = EStretch::UserSpecified; }
			Scale->SetStretch(Stretch);
		}
		double UserScale = 1.0;
		if (ControlObj->TryGetNumberField(TEXT("userScale"), UserScale))
		{
			Scale->SetUserSpecifiedScale(static_cast<float>(UserScale));
		}
	}
	else if (UProgressBar* Progress = Cast<UProgressBar>(Widget))
	{
		// The engine's default FProgressBarStyle differs between generations (4.27 draws a
		// light-grey track and multiplies the fill by its own gradient image), which would make
		// the bake drift away from the design preview. Replace both images with flat brushes so
		// `fillColor` means exactly what it says and the track colour is a design value:
		// flat white brushes tinted per image, keeping the marquee image for its desired height.
		{
			const FSlateBrush* WhiteBrush = FCoreStyle::Get().GetBrush(TEXT("WhiteBrush"));
			if (WhiteBrush)
			{
				FProgressBarStyle Style = Progress->WidgetStyle;

				Style.BackgroundImage = *WhiteBrush;
				Style.BackgroundImage.DrawAs = ESlateBrushDrawType::Box;
				Style.BackgroundImage.TintColor = FSlateColor(FLinearColor::FromSRGBColor(FColor(0x2A, 0x2A, 0x33, 0xFF)));

				Style.FillImage = *WhiteBrush;
				Style.FillImage.DrawAs = ESlateBrushDrawType::Box;
				Style.FillImage.TintColor = FSlateColor(FLinearColor::White);

				FString TrackColor;
				if (ControlObj->TryGetStringField(TEXT("trackColor"), TrackColor))
				{
					bool bOkColor = false;
					const FLinearColor Color = ParseColor(TrackColor, bOkColor);
					if (!bOkColor)
					{
						OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s bad trackColor '%s'"), *NodePath, *TrackColor);
						return false;
					}
					Style.BackgroundImage.TintColor = FSlateColor(Color);
				}
				Progress->WidgetStyle = Style;
			}
			else
			{
				UE_LOG(LogTemp, Warning, TEXT("TSX2UMG: %s FCoreStyle has no WhiteBrush, progress bar keeps the engine skin"), *NodePath);
			}
		}

		double Percent = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("percent"), Percent))
		{
			Progress->SetPercent(static_cast<float>(FMath::Clamp(Percent, 0.0, 1.0)));
		}
		FString FillColor;
		if (ControlObj->TryGetStringField(TEXT("fillColor"), FillColor))
		{
			bool bOk = false;
			const FLinearColor Color = ParseColor(FillColor, bOk);
			if (!bOk)
			{
				OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s bad fillColor '%s'"), *NodePath, *FillColor);
				return false;
			}
			Progress->SetFillColorAndOpacity(Color);
		}
	}
	else if (UCheckBox* Check = Cast<UCheckBox>(Widget))
	{
		bool bChecked = false;
		if (ControlObj->TryGetBoolField(TEXT("checked"), bChecked))
		{
			Check->SetIsChecked(bChecked);
		}
	}
	else if (USlider* Slider = Cast<USlider>(Widget))
	{
		double Value = 0.0, Min = 0.0, Max = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("min"), Min)) { Slider->SetMinValue(static_cast<float>(Min)); }
		if (ControlObj->TryGetNumberField(TEXT("max"), Max)) { Slider->SetMaxValue(static_cast<float>(Max)); }
		if (ControlObj->TryGetNumberField(TEXT("value"), Value)) { Slider->SetValue(static_cast<float>(Value)); }
	}
	else if (USpinBox* Spin = Cast<USpinBox>(Widget))
	{
		double Value = 0.0, Min = 0.0, Max = 0.0, Digits = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("min"), Min)) { Spin->SetMinValue(static_cast<float>(Min)); }
		if (ControlObj->TryGetNumberField(TEXT("max"), Max)) { Spin->SetMaxValue(static_cast<float>(Max)); }
		if (ControlObj->TryGetNumberField(TEXT("fractionalDigits"), Digits))
		{
			// USpinBox defaults to MinFractionalDigits == 1, which is why an integer value renders
			// as "12.0". Setting both bounds is what makes "12" possible.
			const int32 Fixed = FMath::Clamp(static_cast<int32>(Digits), 0, 10);
			Spin->SetMinFractionalDigits(Fixed);
			Spin->SetMaxFractionalDigits(Fixed);
		}
		if (ControlObj->TryGetNumberField(TEXT("value"), Value)) { Spin->SetValue(static_cast<float>(Value)); }
	}
	else if (USizeBox* SizeBox = Cast<USizeBox>(Widget))
	{
		// Slate honours an override only when its bOverride_ flag is set; the setters do both.
		double Override = 0.0;
		if (ControlObj->TryGetNumberField(TEXT("widthOverride"), Override)) { SizeBox->SetWidthOverride(static_cast<float>(Override)); }
		if (ControlObj->TryGetNumberField(TEXT("heightOverride"), Override)) { SizeBox->SetHeightOverride(static_cast<float>(Override)); }
		if (ControlObj->TryGetNumberField(TEXT("minWidthOverride"), Override)) { SizeBox->SetMinDesiredWidth(static_cast<float>(Override)); }
		if (ControlObj->TryGetNumberField(TEXT("minHeightOverride"), Override)) { SizeBox->SetMinDesiredHeight(static_cast<float>(Override)); }
	}
	return true;
}
}






