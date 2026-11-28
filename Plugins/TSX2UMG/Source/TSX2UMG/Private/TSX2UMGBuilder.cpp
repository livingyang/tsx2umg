// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGBuilder.h"
#include "TSX2UMGCompat.h"

#include "WidgetBlueprint.h"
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
#include "Components/PanelSlot.h"
#include "Components/SlateWrapperTypes.h"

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

	UFontFace* ResolveFont(const FString& Name, const FString& NodePath, FString& OutError)
	{
		const FString* Path = FindAssetPath(Name, NodePath, OutError);
		if (!Path)
		{
			return nullptr;
		}
		UFontFace* Font = LoadObject<UFontFace>(nullptr, **Path);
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
		if (Type == TEXT("Image")) { return UImage::StaticClass(); }
		if (Type == TEXT("TextBlock")) { return UTextBlock::StaticClass(); }
		if (Type == TEXT("Button")) { return UButton::StaticClass(); }
		if (Type == TEXT("Spacer")) { return USpacer::StaticClass(); }
		return nullptr;
	}

	bool IsContainerType(const FString& Type)
	{
		return Type == TEXT("CanvasPanel") || Type == TEXT("VerticalBox") || Type == TEXT("HorizontalBox")
			|| Type == TEXT("Overlay") || Type == TEXT("SizeBox") || Type == TEXT("Button");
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

	UClass* WidgetClass = ResolveWidgetClass(Type);
	if (!WidgetClass)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s has unknown type '%s'"), *NodePath, *Type);
		return nullptr;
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

	// Children (containers only). Button accepts at most one child.
	const TArray<TSharedPtr<FJsonValue>>* Children = nullptr;
	const bool bHasChildren = Node->TryGetArrayField(TEXT("children"), Children) && Children;

	if (bHasChildren && !IsContainerType(Type))
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s type '%s' cannot have children"), *NodePath, *Type);
		return nullptr;
	}
	if (bHasChildren && Type == TEXT("Button") && Children->Num() > 1)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s Button accepts at most 1 child, got %d"), *NodePath, Children->Num());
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

		const FMargin SlotOffsets(
			static_cast<float>(Offsets[0]), static_cast<float>(Offsets[1]),
			static_cast<float>(Offsets[2]), static_cast<float>(Offsets[3]));

		const FVector2D SlotAlignment = bHasAlignment
			? FVector2D(Alignment[0], Alignment[1])
			: FVector2D::ZeroVector;

		Compat::ApplyCanvasSlot(CanvasSlot, SlotAnchors, SlotOffsets, SlotAlignment, bAutoSize, ZOrder);
		return true;
	}

	if (Cast<UVerticalBoxSlot>(Slot) || Cast<UHorizontalBoxSlot>(Slot) || Cast<UOverlaySlot>(Slot) || Cast<UButtonSlot>(Slot))
	{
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

		FString SizeValue;
		if (SlotObj->TryGetStringField(TEXT("size"), SizeValue))
		{
			double FillWeight = 1.0;
			SlotObj->TryGetNumberField(TEXT("fillWeight"), FillWeight);
			Compat::ApplyBoxSize(Slot, SizeValue == TEXT("fill") ? SlotFill : SlotAuto, static_cast<float>(FillWeight));
		}
		return true;
	}

	// SizeBox/其它 slot：M0 不做尺寸覆盖，交给 SizeBox 自身属性。
	return true;
}

bool FTSX2UMGBuilder::ApplyStyle(UWidget* Widget, const TSharedPtr<FJsonObject>& StyleObj, const FString& NodePath, FString& OutError)
{
	FString ColorValue;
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
			Button->SetBackgroundColor(Color);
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
	UButton* Button = Cast<UButton>(Widget);
	if (!Image && !Button)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s 'brush' is only valid on Image/Button"), *NodePath);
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
		if (Image)
		{
			// Build the brush explicitly instead of relying on SetBrushFromTexture: the helper
			// leaves ImageType at NoResource in some paths, and a brush with NoResource is drawn
			// through Slate's "missing resource" fallback (flat gray, half alpha) even though the
			// texture object and its RHI resource are perfectly fine.
			FSlateBrush Brush = Image->GetBrush();
			Brush.SetResourceObject(Texture);
			Brush.ImageType = ESlateBrushImageType::FullColor;
			Brush.DrawAs = ESlateBrushDrawType::Image;
			Brush.ImageSize = FVector2D(
				static_cast<float>(Texture->GetSizeX()),
				static_cast<float>(Texture->GetSizeY()));
			Image->SetBrush(Brush);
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
			FSlateBrush Brush = Image->GetBrush();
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
	if (!Text)
	{
		OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s 'text' is only valid on TextBlock"), *NodePath);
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

	if (!LocalizationKey.IsEmpty())
	{
		Text->SetText(Compat::MakeLocalizableText(Namespace, LocalizationKey, DefaultText));
	}
	else
	{
		Text->SetText(FText::FromString(DefaultText));
	}

	FSlateFontInfo Font = Text->GetFont();
	double Size = 0.0;
	if (TextObj->TryGetNumberField(TEXT("size"), Size) && Size > 0.0)
	{
		Font.Size = static_cast<int32>(Size);
	}

	FString FontName;
	if (TextObj->TryGetStringField(TEXT("font"), FontName) && !FontName.IsEmpty())
	{
		UFontFace* FontObject = ResolveFont(FontName, NodePath, OutError);
		if (!FontObject)
		{
			return false;
		}
		// Rebuild the info around the imported font, keeping the size we just resolved.
		Font = FSlateFontInfo(FontObject, static_cast<float>(Font.Size == 0 ? 24 : Font.Size));
		if (TextObj->TryGetStringField(TEXT("typeface"), FontName))
		{
			Font.TypefaceFontName = FName(FontName);
		}
	}

	FString Typeface;
	if (TextObj->TryGetStringField(TEXT("typeface"), Typeface) && !Typeface.IsEmpty())
	{
		Font.TypefaceFontName = FName(Typeface);
	}
	FString TextColor;
	if (TextObj->TryGetStringField(TEXT("color"), TextColor))
	{
		bool bOk = false;
		const FLinearColor Color = ParseColor(TextColor, bOk);
		if (!bOk)
		{
			OutError = FString::Printf(TEXT("E_IR_SCHEMA: %s bad text color '%s'"), *NodePath, *TextColor);
			return false;
		}
		Text->SetColorAndOpacity(FSlateColor(Color));
	}
	Text->SetFont(Font);

	FString Justify;
	if (TextObj->TryGetStringField(TEXT("justify"), Justify))
	{
		ETextJustify::Type Justification = ETextJustify::Left;
		if (Justify == TEXT("center")) { Justification = ETextJustify::Center; }
		else if (Justify == TEXT("right")) { Justification = ETextJustify::Right; }
		Text->SetJustification(Justification);
	}
	return true;
}
}





