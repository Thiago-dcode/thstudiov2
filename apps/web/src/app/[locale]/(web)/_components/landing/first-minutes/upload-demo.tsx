import { MAX_MEDIA_UPLOAD_FILES } from "@repo/common-lib/constants/limits";
import { getTranslations } from "next-intl/server";
import { buildMediaItem } from "../hero/random-grid";
import {
  type UploadDemoCopy,
  UploadDemoDialog,
  type UploadDemoFile,
} from "./upload-demo-dialog";

/**
 * The files "in" the mock: the hero's CDN photos, fixed (not shuffled) so the server HTML and the
 * hydrated client always match. Camera-style names, as a real upload would have.
 */
const FILES: UploadDemoFile[] = (
  [
    ["PORTRAIT", 3, "DSC_0412.jpg"],
    ["LANDSCAPE", 2, "DSC_0418.jpg"],
    ["PORTRAIT", 7, "DSC_0431.jpg"],
    ["LANDSCAPE", 5, "DSC_0437.jpg"],
    ["PORTRAIT", 11, "DSC_0450.jpg"],
    ["LANDSCAPE", 9, "DSC_0466.jpg"],
    ["PORTRAIT", 14, "DSC_0472.jpg"],
    ["LANDSCAPE", 12, "DSC_0489.jpg"],
  ] as const
).map(([shape, index, name]) => ({
  url: buildMediaItem(shape, index).url,
  name,
}));

/**
 * Step 1's interactive stand-in for a screenshot: the atelier "Create New Media" dialog, drawn
 * with the real dialog's own strings, where every part explains itself on hover, focus or tap.
 * Nothing in it uploads, compresses or generates anything.
 */
export async function UploadDemo({ label }: { label: string }) {
  const [t, tMedia, tUpload, tFolder] = await Promise.all([
    getTranslations("landing.firstMinutes"),
    getTranslations("atelier.media"),
    getTranslations("atelier.media.upload"),
    getTranslations("atelier.library.createFolder"),
  ]);
  const count = FILES.length;

  const copy: UploadDemoCopy = {
    label,
    hotspots: t.raw("uploadDemo.hotspots") as UploadDemoCopy["hotspots"],
    ui: {
      title: tUpload("createNewMedia"),
      subtitle: tUpload("uploadUpToImages", { max: MAX_MEDIA_UPLOAD_FILES }),
      filesCount: tUpload("filesCount", { count, max: MAX_MEDIA_UPLOAD_FILES }),
      gridHint: tUpload("gridHint"),
      settingsTitle: tUpload("settingsTitle"),
      folder: tUpload("globalFolderLabel"),
      exampleFolder: t("uploadDemo.exampleFolder"),
      newFolder: tFolder("open"),
      compression: tUpload("globalCompression"),
      compressionLevel: tMedia("compressionLevel.HIGH"),
      location: tUpload("globalLocationLabel"),
      locationPlaceholder: tUpload("locationPlaceholder"),
      categories: tUpload("globalCategoriesLabel"),
      exampleCategory: t("uploadDemo.exampleCategory"),
      ai: tUpload("aiSeoGeneration"),
      aiHint: tUpload("aiSeoHint"),
      upload: tUpload("uploadButton", { count }),
      close: tUpload("close"),
    },
  };

  return <UploadDemoDialog copy={copy} files={FILES} />;
}
