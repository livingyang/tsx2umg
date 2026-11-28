// Copyright Epic Games, Inc. All Rights Reserved.

#include "TSX2UMGImporter.h"

#include "AssetCompilingManager.h"
#include "AssetImportTask.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "AssetToolsModule.h"
#include "EditorAssetLibrary.h"
#include "Engine/FontFace.h"
#include "Factories/TextureFactory.h"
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
	 * Textures go through the regular asset import pipeline: AssetImportTask + UTextureFactory,
	 * fully automated, which is safe inside a commandlet (no dialogs, no Slate UI).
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

		UAssetImportTask* Task = NewObject<UAssetImportTask>();
		Task->AddToRoot();
		Task->Filename = SourceFile;
		Task->DestinationPath = DestinationPath;
		Task->DestinationName = DestinationName;
		Task->bAutomated = true;
		Task->bReplaceExisting = true;
		Task->bSave = true;

		UTextureFactory* Factory = NewObject<UTextureFactory>();
		Factory->AddToRoot();
		Factory->CompressionSettings = TC_Default;
		Factory->MipGenSettings = TMGS_NoMipmaps;
		Factory->bCreateMaterial = false;
		Factory->bDeferCompression = false;
		Task->Factory = Factory;

		TArray<UAssetImportTask*> Tasks;
		Tasks.Add(Task);
		FAssetToolsModule& AssetTools = FModuleManager::LoadModuleChecked<FAssetToolsModule>("AssetTools");
		AssetTools.Get().ImportAssetTasks(Tasks);

		Factory->RemoveFromRoot();
		Task->RemoveFromRoot();

		if (!UEditorAssetLibrary::DoesAssetExist(ObjectPath))
		{
			OutError = FString::Printf(TEXT("E_ASSET_IMPORT: texture import produced no asset for %s"), *SourceFile);
			return false;
		}
		return true;
	}

	/**
	 * Fonts are built directly rather than through UFontFileImportFactory: that factory calls
	 * GEditor->GetEditorSubsystem<UImportSubsystem>(), which is null in a commandlet. Creating a
	 * UFontFace and filling it via InitializeFromBulkData() is the same work minus the editor UI.
	 */
	bool ImportFontFace(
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

		const FString ObjectPath = FString::Printf(TEXT("%s/%s"), *DestinationPath, *DestinationName);
		bOutReimported = UEditorAssetLibrary::DoesAssetExist(ObjectPath);

		// UFontFace::InitializeFromBulkData() asserts when the face already carries data, so a
		// re-run has to start from a clean asset. Safe here: the font lives in the generated
		// subtree and the widget blueprint that references it is rebuilt right after import.
		if (bOutReimported)
		{
			if (!UEditorAssetLibrary::DeleteAsset(ObjectPath))
			{
				OutError = FString::Printf(TEXT("E_SAVE: failed to delete stale font face %s"), *ObjectPath);
				return false;
			}
		}

		UPackage* Package = CreatePackage(*ObjectPath);
		UFontFace* Face = NewObject<UFontFace>(Package, UFontFace::StaticClass(), *DestinationName, RF_Public | RF_Standalone | RF_Transactional);
		Face->SourceFilename = SourceFile;
		Face->LoadingPolicy = EFontLoadingPolicy::Inline;
		Face->InitializeFromBulkData(SourceFile, EFontHinting::Default, Data.GetData(), Data.Num());
		Face->CacheSubFaces();
		Package->MarkPackageDirty();

		FAssetRegistryModule::AssetCreated(Face);
		if (!UEditorAssetLibrary::SaveLoadedAsset(Face, false))
		{
			OutError = FString::Printf(TEXT("E_SAVE: failed to save font face %s"), *ObjectPath);
			return false;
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
			: ImportFontFace(SourceFile, DestinationPath, DestinationName, bReimported, OutError);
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
		// Imported textures compile asynchronously through FAssetCompilingManager. In a commandlet
		// nobody ticks it, so a texture may still lack platform data when the widget blueprint is
		// built and Slate samples a flat placeholder — that is why a page fully covered by a texture
		// came out as 0.5-alpha grey in channel B. Finish compilation here so callers only ever see
		// built assets.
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
		FAssetCompilingManager::Get().FinishAllCompilation();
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
