// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGShot.h"
#include "TSX2UMGCompat.h"

#include "Blueprint/UserWidget.h"
#include "Blueprint/WidgetTree.h"
#include "Components/ContentWidget.h"
#include "Components/Image.h"
#include "Components/PanelWidget.h"
#include "Engine/Texture2D.h"
#include "Editor.h"
#include "Engine/TextureRenderTarget2D.h"
#include "HAL/FileManager.h"
#include "Widgets/Layout/SConstraintCanvas.h"
#include "RenderingThread.h"
#include "ImageUtils.h"
#include "Misc/AutomationTest.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Slate/WidgetRenderer.h"
#include "UObject/Package.h"
#include "WidgetBlueprint.h"

#if WITH_AUTOMATION_TESTS && WITH_EDITOR

namespace TSX2UMG
{
	bool FTSX2UMGShot::Capture(
		const FString& WidgetAssetPath,
		const FString& OutPngPath,
		const FVector2D& DrawSize,
		FString& OutError)
	{
		UWidgetBlueprint* Blueprint = LoadObject<UWidgetBlueprint>(nullptr, *WidgetAssetPath);
		if (!Blueprint)
		{
			OutError = FString::Printf(TEXT("E_SHOT_ASSET: cannot load widget blueprint %s"), *WidgetAssetPath);
			return false;
		}

		UClass* WidgetClass = Blueprint->GeneratedClass;
		if (!WidgetClass)
		{
			OutError = FString::Printf(TEXT("E_SHOT_ASSET: %s has no generated class (not compiled)"), *WidgetAssetPath);
			return false;
		}

		UUserWidget* Widget = CreateWidget<UUserWidget>(GEditor->GetEditorWorldContext().World(), WidgetClass);
		if (!Widget)
		{
			OutError = TEXT("E_SHOT_WIDGET: CreateWidget failed");
			return false;
		}
		Widget->SetFlags(RF_Transient);
		Widget->SetDesiredSizeInViewport(DrawSize);

		// Keep the widget alive while the renderer walks its slate tree.
		TSharedRef<SWidget> SlateWidget = Widget->TakeWidget();

		// A UUserWidget's root has no viewport: without an owner that stretches it, the layout
		// collapses to 0x0 and the screenshot is empty. Wrapping it in a fill-anchored
		// SConstraintCanvas hands it the full draw size, which is what the editor's own
		// "render widget to texture" paths do.
		TSharedRef<SConstraintCanvas> ScreenshotRoot = SNew(SConstraintCanvas);
		ScreenshotRoot->AddSlot()
			.Offset(FMargin(0.0f))
			.Anchors(FAnchors(0.0f, 0.0f, 1.0f, 1.0f))
			.Alignment(FVector2D(0.0f, 0.0f))
			[
				SlateWidget
			];
		ScreenshotRoot->SlatePrepass(1.0f);

		/**
		 * -ShotVerbose:<log path>: dump the layout so a wrong screenshot can be diagnosed without
		 * opening the editor (sizes, brushes, fonts). Runs *after* DrawWidget: cached geometry is
		 * only filled in by the paint pass, so a dump taken before it reports 0x0 everywhere.
		 */
		auto DumpLayout = [Widget, WidgetClass]()
		{
			FString VerbosePath;
			FParse::Value(FCommandLine::Get(), TEXT("ShotVerbose="), VerbosePath);
			if (VerbosePath.IsEmpty())
			{
				return;
			}
			const FString FullLogPath = FPaths::IsRelative(VerbosePath) ? FPaths::Combine(FPaths::ProjectDir(), VerbosePath) : VerbosePath;
			TArray<UWidget*> AllWidgets;
			if (Widget->WidgetTree)
			{
				Widget->WidgetTree->GetAllWidgets(AllWidgets);
			}
			TArray<FString> Lines;
			Lines.Add(FString::Printf(TEXT("widgets=%d class=%s"), AllWidgets.Num(), *WidgetClass->GetName()));

			TFunction<void(UWidget*, int32)> DumpWidget = [&Lines, &DumpWidget](UWidget* InWidget, int32 Depth)
			{
				if (!InWidget)
				{
					return;
				}
				FString Detail;
				if (UImage* AsImage = Cast<UImage>(InWidget))
				{
					const FSlateBrush Brush = Compat::GetImageBrush(AsImage);
					const FLinearColor Tint = Brush.TintColor.GetSpecifiedColor();
					Detail = FString::Printf(TEXT(" brush=%s drawAs=%d tint=%s"),
						Brush.GetResourceObject() ? *GetNameSafe(Brush.GetResourceObject()) : TEXT("none"),
						static_cast<int32>(Brush.DrawAs),
						*Tint.ToString());
				}
				const FGeometry& Geo = (InWidget->GetCachedWidget().IsValid() ? InWidget->GetCachedWidget()->GetCachedGeometry() : FGeometry());
				if (UImage* AsImage = Cast<UImage>(InWidget))
				{
					if (UTexture2D* Tex = Cast<UTexture2D>(Compat::GetImageBrush(AsImage).GetResourceObject()))
					{
						const FSlateBrush Brush = Compat::GetImageBrush(AsImage);
						Detail += FString::Printf(TEXT(" texValid=%d hasRes=%d size=%dx%d fmt=%d mips=%d imgType=%d imgSize=%.0fx%.0f"),
							Tex->IsValidLowLevel() ? 1 : 0,
							Tex->GetResource() ? 1 : 0,
							Tex->GetSizeX(),
							Tex->GetSizeY(),
							static_cast<int32>(Tex->GetPixelFormat()),
							Compat::GetTextureMipCount(Tex),
							static_cast<int32>(Brush.GetImageType()),
							Brush.ImageSize.X,
							Brush.ImageSize.Y);
					}
				}
				FString Line;
				Line += FString::ChrN(Depth * 2, TEXT(' '));
				Line += FString::Printf(TEXT("%s (%s) size=%.0fx%.0f vis=%d"),
					*InWidget->GetName(),
					*InWidget->GetClass()->GetName(),
					Geo.GetLocalSize().X,
					Geo.GetLocalSize().Y,
					static_cast<int32>(InWidget->GetVisibility()));
				Line += Detail;
				Lines.Add(Line);

				if (UPanelWidget* Panel = Cast<UPanelWidget>(InWidget))
				{
					for (int32 Index = 0; Index < Panel->GetChildrenCount(); ++Index)
					{
						DumpWidget(Panel->GetChildAt(Index), Depth + 1);
					}
				}
				else if (UContentWidget* Content = Cast<UContentWidget>(InWidget))
				{
					DumpWidget(Content->GetContent(), Depth + 1);
				}
				else if (UUserWidget* AsUserWidget = Cast<UUserWidget>(InWidget))
				{
					// A <wbp ref> instance owns a separate WidgetTree: walk into it, otherwise a
					// mis-sized instance looks like a leaf and the cause stays invisible.
					if (AsUserWidget->WidgetTree)
					{
						DumpWidget(AsUserWidget->WidgetTree->RootWidget, Depth + 1);
					}
				}
			};
			if (Widget->WidgetTree)
			{
				DumpWidget(Widget->WidgetTree->RootWidget, 0);
			}
			IFileManager::Get().MakeDirectory(*FPaths::GetPath(FullLogPath), true);
			FFileHelper::SaveStringArrayToFile(Lines, *FullLogPath);
		};

		// Textures referenced by the widget are loaded lazily; make sure their RHI resources
		// exist on the render thread before Slate tries to bind them (otherwise every box brush
		// falls back to Slate's "missing resource" placeholder).
		{
			TArray<UWidget*> AllWidgets;
			if (Widget->WidgetTree)
			{
				Widget->WidgetTree->GetAllWidgets(AllWidgets);
			}
			for (UWidget* Each : AllWidgets)
			{
				UImage* AsImage = Cast<UImage>(Each);
				if (!AsImage)
				{
					continue;
				}
				UTexture2D* Tex = Cast<UTexture2D>(Compat::GetImageBrush(AsImage).GetResourceObject());
				if (!Tex)
				{
					continue;
				}
				// The RHI resource can be created from placeholder platform data before the package
				// has finished loading the real mips, which leaves the texture at the default 32x32
				// and Slate sampling nothing. Rebuild it whenever the sizes disagree.
				if (Compat::TextureNeedsResourceRebuild(Tex))
				{
					Compat::RebuildTextureResource(Tex);
					UE_LOG(LogTemp, Display, TEXT("TSX2UMG: rebuilt resource %s -> %dx%d"),
						*Tex->GetName(), Tex->GetSizeX(), Tex->GetSizeY());
				}

				// Slate only samples a brush whose ImageType is FullColor; a brush that was authored
				// through a path that left it at NoResource falls back to the "missing resource"
				// draw. Reattach the resource before rendering so the shot reflects the texture.
				FSlateBrush Brush = Compat::GetImageBrush(AsImage);
				Brush.SetResourceObject(Tex);
				Brush.ImageType = ESlateBrushImageType::FullColor;
				if (Tex->GetSizeX() > 0 && Tex->GetSizeY() > 0)
				{
					Brush.ImageSize = FVector2D((float)Tex->GetSizeX(), (float)Tex->GetSizeY());
				}
				Compat::SetImageBrush(AsImage, Brush);
			}
		}
		FlushRenderingCommands();

		// The widget renderer draws into a linear target; encoding to sRGB at readback is what makes
		// the PNG match both the editor viewport and the web preview. Doing it here (instead of
		// FWidgetRenderer's bUseGammaCorrection) keeps the draw pass untouched: that flag over-encodes
		// already-sRGB values and lifts near-black pixels to grey.
		FWidgetRenderer Renderer(/*bUseGammaCorrection*/ false);
		// WidgetRenderer.h has SetIsPrepassNeeded in 4.27 and 5.x alike.
		Renderer.SetIsPrepassNeeded(false);
		UTextureRenderTarget2D* Target = Renderer.DrawWidget(ScreenshotRoot, DrawSize);
		if (!Target)
		{
			OutError = TEXT("E_SHOT_TARGET: DrawWidget returned no render target");
			return false;
		}
		Target->AddToRoot();

		// Geometry is only cached once the paint pass has run, so dump here, not before DrawWidget.
		DumpLayout();

		bool bSaved = false;
		{
			// The target holds the widget pass in linear space, quantized to 8 bits. The linear
			// -> sRGB transfer and the PNG encoding are generation-specific helpers, so both live
			// behind Compat (see EncodeLinearPixelsToPNG).
			TArray<FColor> RawPixels;
			FRenderTarget* RenderTarget = Target->GameThread_GetRenderTargetResource();
			if (RenderTarget && RenderTarget->ReadPixels(RawPixels))
			{
				const int32 Width = FMath::RoundToInt(DrawSize.X);
				const int32 Height = FMath::RoundToInt(DrawSize.Y);

				TArray<uint8> Png;
				Compat::EncodeLinearPixelsToPNG(RawPixels, Width, Height, Png);
				if (Png.Num() > 0)
				{
					TUniquePtr<FArchive> Ar(IFileManager::Get().CreateFileWriter(*OutPngPath));
					if (Ar)
					{
						Ar->Serialize(Png.GetData(), Png.Num());
						bSaved = true;
					}
				}
			}
		}

		Target->RemoveFromRoot();
		if (!bSaved)
		{
			OutError = FString::Printf(TEXT("E_SHOT_SAVE: failed to write PNG %s"), *OutPngPath);
			return false;
		}
		return true;
	}
}

/**
 * Automation entry point. Commandlet is too early for rendering, so screenshots are taken from a
 * fully initialized editor:
 *
 *   UnrealEditor-Cmd.exe <Project>.uproject -ExecCmds="Automation RunTests TSX2UMG.Shot;Quit" \
 *     -unattended -nosplash -ShotAsset=/Game/Generated/UI/WBP_MainMenu \
 *     -ShotOut=build/umg/shots/umg_mainmenu.png -ShotSize=1920x1080
 */
IMPLEMENT_SIMPLE_AUTOMATION_TEST(
	FTSX2UMGShotTest,
	"TSX2UMG.Shot",
	EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTSX2UMGShotTest::RunTest(const FString& Parameters)
{
	FString AssetPath;
	FString OutPath;
	FString SizeText = TEXT("1920x1080");
	FParse::Value(FCommandLine::Get(), TEXT("ShotAsset="), AssetPath);
	FParse::Value(FCommandLine::Get(), TEXT("ShotOut="), OutPath);
	FParse::Value(FCommandLine::Get(), TEXT("ShotSize="), SizeText);

	if (AssetPath.IsEmpty() || OutPath.IsEmpty())
	{
		AddError(TEXT("-ShotAsset=<package path> and -ShotOut=<png path> are required"));
		return false;
	}

	FVector2D DrawSize(1920.0, 1080.0);
	FString SizeX, SizeY;
	if (SizeText.Split(TEXT("x"), &SizeX, &SizeY))
	{
		DrawSize.X = FCString::Atof(*SizeX);
		DrawSize.Y = FCString::Atof(*SizeY);
	}

	const FString FullOutPath = FPaths::IsRelative(OutPath) ? FPaths::Combine(FPaths::ProjectDir(), OutPath) : OutPath;
	IFileManager::Get().MakeDirectory(*FPaths::GetPath(FullOutPath), true);

	FString Error;
	if (!TSX2UMG::FTSX2UMGShot::Capture(AssetPath, FullOutPath, DrawSize, Error))
	{
		AddError(Error);
		return false;
	}

	AddInfo(FString::Printf(TEXT("TSX2UMG: shot %s -> %s (%.0fx%.0f)"), *AssetPath, *FullOutPath, DrawSize.X, DrawSize.Y));
	return true;
}

#endif // WITH_AUTOMATION_TESTS && WITH_EDITOR




