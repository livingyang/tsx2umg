// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGImporter.h"
#include "TSX2UMGCompat.h"

#include "AssetImportTask.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "Engine/Texture2D.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "EditorAssetLibrary.h"
#include "Engine/Font.h"
#include "Engine/FontFace.h"
#include "Fonts/CompositeFont.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Dom/JsonObject.h"
#include "UObject/Package.h"

namespace TSX2UMG
{
namespace
{
	enum class EAssetKind : uint8
	{
		Image,
		Font,
	};

	bool ParseKind(const FString& Type, EAssetKind& OutKind)
	{
		if (Type.Equals(TEXT("image"), ESearchCase::IgnoreCase))
		{
			OutKind = EAssetKind::Image;
			return true;
		}
		if (Type.Equals(TEXT("font"), ESearchCase::IgnoreCase))
		{
			OutKind = EAssetKind::Font;
			return true;
		}
		return false;
	}

	/** Directory holding the manifest, so "src" values can be manifest-relative. */
	FString ResolveSource(const FString& ManifestFullPath, const FString& Src)
	{
		if (FPaths::IsRelative(Src))
		{
			return FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::GetPath(ManifestFullPath), Src));
		}
		return Src;
	}

	/**
	 * Textures are decoded and assembled here instead of going through UAssetImportTask +
	 * UTextureFactory. In a commandlet the texture compression manager never runs, so the factory
	 * leaves the asset with empty (or bogus) platform data and Slate later draws its "missing
	 * resource" fallback: flat gray, half alpha. Building an uncompressed BGRA platform mip
	 * ourselves needs no compiler, no RHI and no editor UI, and it serializes into the package as
	 * real pixels that any later load can consume.
	 */
	bool ImportTexture(
		const FString& SourceFile,
		const FString& DestinationPath,
		const FString& DestinationName,
		bool& bOutReimported,
		FString& OutError)
	{
		const FString ObjectPath = FString::Printf(TEXT("%s/%s"), *DestinationPath, *DestinationName);
		bOutReimported = UEditorAssetLibrary::DoesAssetExist(ObjectPath);

		TArray<uint8> FileData;
		if (!FFileHelper::LoadFileToArray(FileData, *SourceFile))
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: failed to read texture file %s"), *SourceFile);
			return false;
		}

		IImageWrapperModule& ImageModule = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
		TSharedPtr<IImageWrapper> Wrapper = ImageModule.CreateImageWrapper(
			ImageModule.DetectImageFormat(FileData.GetData(), FileData.Num()));
		if (!Wrapper.IsValid() || !Wrapper->SetCompressed(FileData.GetData(), FileData.Num()))
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: unsupported image format in %s"), *SourceFile);
			return false;
		}

		const int32 Width = Wrapper->GetWidth();
		const int32 Height = Wrapper->GetHeight();
		if (Width <= 0 || Height <= 0)
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: image %s has invalid size %dx%d"), *SourceFile, Width, Height);
			return false;
		}

		TArray64<uint8> Pixels;
		if (!Wrapper->GetRaw(ERGBFormat::BGRA, 8, Pixels) || Pixels.Num() < static_cast<int64>(Width) * Height * 4)
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: failed to decode %s to BGRA8"), *SourceFile);
			return false;
		}

		if (bOutReimported && !UEditorAssetLibrary::DeleteAsset(ObjectPath))
		{
			OutError = FString::Printf(TEXT("E_SAVE: failed to delete stale texture %s"), *ObjectPath);
			return false;
		}

		UPackage* Package = CreatePackage(*ObjectPath);
		UTexture2D* Texture = NewObject<UTexture2D>(Package, FName(*DestinationName), RF_Public | RF_Standalone);
		// Fill the source mips and let the texture pipeline derive the platform data on load.
		// Hand-building FTexturePlatformData here produced an asset whose reported SizeX disagreed
		// with its mip dimensions, and Slate then sampled nothing at all.
		Texture->Source.Init(Width, Height, 1, 1, TSF_BGRA8, Pixels.GetData());
		// UI import settings live in the compat layer: 4.27 has no TC_UserInterface2D. Either way
		// the commandlet saves source mips only, so the compressed format materialises at cook /
		// first platform-data derivation, not here.
		Compat::ApplyUITextureSettings(Texture);
		// No UpdateResource() here: a commandlet cannot build an RHI texture, and the RHI it
		// leaves behind would be resized garbage. Save the source mips only and let the first
		// load in an editor/game process derive the platform data and resource.

		Package->MarkPackageDirty();
		const FString PackageFileName = FPackageName::LongPackageNameToFilename(
			ObjectPath, FPackageName::GetAssetPackageExtension());
		if (!Compat::SavePackageToFile(Package, Texture, PackageFileName))
		{
			OutError = FString::Printf(TEXT("E_SAVE: failed to save texture %s"), *ObjectPath);
			return false;
		}

		UE_LOG(LogTemp, Display, TEXT("TSX2UMG: texture %s %dx%d bgra8 uncompressed mips=%d"),
			*DestinationName, Width, Height,
			Compat::GetTextureMipCount(Texture));
		return true;
	}

	/**
	 * Fonts are built directly rather than through UFontFileImportFactory: that factory calls
	 * GEditor->GetEditorSubsystem<UImportSubsystem>(), which is null in a commandlet.
	 *
	 * A UFontFace on its own only exposes the glyphs the face actually contains, so Latin text
	 * rendered through it degrades to the "BASIC LATIN" fallback box. What a TextBlock needs is a
	 * UFont with a runtime cache whose default typeface points at the face: that is the same asset
	 * the editor produces when you drag a .ttf into the content browser, minus the editor UI.
	 */
	bool ImportFont(
		const FString& SourceFile,
		const FString& DestinationPath,
		const FString& DestinationName,
		bool& bOutReimported,
		FString& OutError)
	{
		TArray<uint8> Data;
		if (!FFileHelper::LoadFileToArray(Data, *SourceFile))
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: failed to read font file %s"), *SourceFile);
			return false;
		}

		const FString FaceName = DestinationName + TEXT("_Face");
		const FString ObjectPath = FString::Printf(TEXT("%s/%s"), *DestinationPath, *DestinationName);
		const FString FaceObjectPath = FString::Printf(TEXT("%s/%s"), *DestinationPath, *FaceName);
		bOutReimported = UEditorAssetLibrary::DoesAssetExist(ObjectPath);

		// UFontFace::InitializeFromBulkData() asserts when the face already carries data, so a
		// re-run has to start from clean assets. Safe here: fonts live in the generated subtree and
		// the widget blueprint that references them is rebuilt right after import.
		for (const FString& Stale : { ObjectPath, FaceObjectPath })
		{
			if (UEditorAssetLibrary::DoesAssetExist(Stale) && !UEditorAssetLibrary::DeleteAsset(Stale))
			{
				OutError = FString::Printf(TEXT("E_SAVE: failed to delete stale font asset %s"), *Stale);
				return false;
			}
		}

		UFontFace* Face = nullptr;
		{
			UPackage* FacePackage = CreatePackage(*FaceObjectPath);
			Face = NewObject<UFontFace>(FacePackage, UFontFace::StaticClass(), *FaceName, RF_Public | RF_Standalone | RF_Transactional);
			Face->SourceFilename = SourceFile;
			Face->LoadingPolicy = EFontLoadingPolicy::Inline;
			Face->InitializeFromBulkData(SourceFile, EFontHinting::Default, Data.GetData(), Data.Num());
			Face->CacheSubFaces();
			FacePackage->MarkPackageDirty();
			FAssetRegistryModule::AssetCreated(Face);
			if (!UEditorAssetLibrary::SaveLoadedAsset(Face, false))
			{
				OutError = FString::Printf(TEXT("E_SAVE: failed to save font face %s"), *FaceObjectPath);
				return false;
			}
		}

		UPackage* Package = CreatePackage(*ObjectPath);
		UFont* Font = NewObject<UFont>(Package, UFont::StaticClass(), *DestinationName, RF_Public | RF_Standalone | RF_Transactional);
		Font->FontCacheType = EFontCacheType::Runtime;
		FTypefaceEntry Entry(FName(TEXT("Regular")));
		Entry.Font = FFontData(Face);
		Font->CompositeFont.DefaultTypeface.Fonts.Add(Entry);
		Package->MarkPackageDirty();
		FAssetRegistryModule::AssetCreated(Font);
		if (!UEditorAssetLibrary::SaveLoadedAsset(Font, false))
		{
			OutError = FString::Printf(TEXT("E_SAVE: failed to save font %s"), *ObjectPath);
			return false;
		}

		UE_LOG(LogTemp, Display, TEXT("TSX2UMG: font %s -> %s (face %s)"),
			*DestinationName, *ObjectPath, *FaceObjectPath);
		// A CJK face is 8-20 MB and the package stores it inline, uncompressed, so the font is
		// usually the biggest thing a bake produces. Subsetting is an offline step (pyftsubset,
		// fontkit, ...) and this pipeline has no Python and no third-party binary, so all the
		// importer can do is make the cost visible instead of surprising someone at packaging.
		const int64 FontBytes = Data.Num();
		if (FontBytes > 512 * 1024)
		{
			UE_LOG(LogTemp, Warning,
				TEXT("TSX2UMG: %s is %lld KB inline; subset it offline if the glyph set is known (no subsetter is bundled)"),
				*DestinationName, FontBytes / 1024);
		}
		return true;
	}

	bool ImportOne(
		const FString& SourceFile,
		const FString& DestinationPath,
		const FString& DestinationName,
		EAssetKind Kind,
		FImportResult& OutResult,
		FString& OutError)
	{
		if (!FPaths::FileExists(SourceFile))
		{
			OutError = FString::Printf(TEXT("E_ASSET_MISSING: source file not found: %s"), *SourceFile);
			return false;
		}

		bool bReimported = false;
		const bool bOk = (Kind == EAssetKind::Image)
			? ImportTexture(SourceFile, DestinationPath, DestinationName, bReimported, OutError)
			: ImportFont(SourceFile, DestinationPath, DestinationName, bReimported, OutError);
		if (!bOk)
		{
			return false;
		}

		OutResult.NameToObjectPath.Add(DestinationName, FString::Printf(TEXT("%s/%s"), *DestinationPath, *DestinationName));
		if (bReimported)
		{
			++OutResult.Reimported;
		}
		else
		{
			++OutResult.Added;
		}
		return true;
	}

	bool BuildAssets(const TArray<FString>& AssetObjectPaths)
	{
		// Imported textures compile asynchronously on some generations. In a commandlet
		// nobody ticks the compiler, so a texture may still lack platform data when the widget
		// blueprint is built and Slate samples a flat placeholder — that is why a page fully
		// covered by a texture came out as 0.5-alpha grey in channel B. Finish compilation here
		// (Compat is a no-op on generations that compile synchronously, e.g. 4.27).
		for (const FString& ObjectPath : AssetObjectPaths)
		{
			if (UTexture2D* Texture = Cast<UTexture2D>(UEditorAssetLibrary::LoadAsset(ObjectPath)))
			{
				Texture->FinishCachePlatformData();
				Texture->UpdateResource();
				// Save again: the first save happened before the platform data existed, so a later
				// process (channel B, the game) would reload a texture with no built resource.
				UEditorAssetLibrary::SaveLoadedAsset(Texture, false);
			}
		}
		Compat::FinishAssetCompilation();
		return true;
	}
}

	bool FTSX2UMGImporter::Import(
		const FString& ManifestPath,
		const FString& OutRoot,
		const FString& PageName,
		FImportResult& OutResult,
		FString& OutError)
	{
		if (ManifestPath.IsEmpty())
		{
			return true;
		}

		const FString ManifestFullPath = FPaths::IsRelative(ManifestPath)
			? FPaths::ConvertRelativePathToFull(FPaths::Combine(FPaths::ProjectDir(), ManifestPath))
			: ManifestPath;

		if (!FPaths::FileExists(ManifestFullPath))
		{
			OutError = FString::Printf(TEXT("E_ASSET_MISSING: assets manifest not found: %s"), *ManifestPath);
			return false;
		}

		FString Text;
		if (!FFileHelper::LoadFileToString(Text, *ManifestFullPath))
		{
			OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: failed to read %s"), *ManifestPath);
			return false;
		}

		TSharedPtr<FJsonObject> Root;
		TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(Text);
		if (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid())
		{
			OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: failed to parse %s"), *ManifestPath);
			return false;
		}

		FString Schema;
		if (!Root->TryGetStringField(TEXT("schema"), Schema) || Schema != TEXT("tsx2umg-assets/1"))
		{
			OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: expected schema 'tsx2umg-assets/1', got '%s'"), *Schema);
			return false;
		}

		const TArray<TSharedPtr<FJsonValue>>* Assets = nullptr;
		if (!Root->TryGetArrayField(TEXT("assets"), Assets) || !Assets)
		{
			// An empty manifest is legal: the page simply has no imported assets.
			return true;
		}

		const FString DestinationPath = FString::Printf(TEXT("%s/%s"), *OutRoot, *PageName);

		TSet<FString> SeenNames;
		for (const TSharedPtr<FJsonValue>& Value : *Assets)
		{
			const TSharedPtr<FJsonObject>* EntryPtr = nullptr;
			if (!Value.IsValid() || !Value->TryGetObject(EntryPtr) || !EntryPtr || !EntryPtr->IsValid())
			{
				OutError = TEXT("E_ASSET_MANIFEST: 'assets' entries must be objects");
				return false;
			}
			const TSharedPtr<FJsonObject>& Entry = *EntryPtr;

			FString Name, Type, Src;
			if (!Entry->TryGetStringField(TEXT("name"), Name) || Name.IsEmpty())
			{
				OutError = TEXT("E_ASSET_MANIFEST: asset entry missing 'name'");
				return false;
			}
			if (!Entry->TryGetStringField(TEXT("type"), Type))
			{
				OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: asset '%s' missing 'type'"), *Name);
				return false;
			}
			if (!Entry->TryGetStringField(TEXT("src"), Src) || Src.IsEmpty())
			{
				OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: asset '%s' missing 'src'"), *Name);
				return false;
			}

			EAssetKind Kind;
			if (!ParseKind(Type, Kind))
			{
				OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: asset '%s' has unsupported type '%s' (image|font)"), *Name, *Type);
				return false;
			}
			if (SeenNames.Contains(Name))
			{
				OutError = FString::Printf(TEXT("E_ASSET_MANIFEST: duplicate asset name '%s'"), *Name);
				return false;
			}
			SeenNames.Add(Name);

			const FString SourceFile = ResolveSource(ManifestFullPath, Src);
			if (!ImportOne(SourceFile, DestinationPath, Name, Kind, OutResult, OutError))
			{
				return false;
			}
		}

		TArray<FString> AssetObjectPaths;
		for (const TPair<FString, FString>& Pair : OutResult.NameToObjectPath)
		{
			AssetObjectPaths.Add(Pair.Value);
		}
		return BuildAssets(AssetObjectPaths);
	}
}




