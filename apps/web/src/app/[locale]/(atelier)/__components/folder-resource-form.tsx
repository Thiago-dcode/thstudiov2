import {
  MAX_COLLECTION_ITEMS,
  MAX_PORTFOLIO_ITEMS,
} from "@repo/common-lib/constants/limits";
import type { ReactNode } from "react";
import userFoldersService from "@/modules/user-folders/user-folders.service";
import {
  type FolderResource,
  parseFolderMediaSource,
} from "../atelier/library/_components/library/media.params";
import { PrepareFolderCreate } from "./prepare-folder-create";

export async function FolderResourceForm({
  resource,
  userId,
  params,
  canCreate,
  children,
}: {
  resource: FolderResource;
  userId: number;
  params: Record<string, string | string[] | undefined>;
  canCreate: boolean;
  children: ReactNode;
}) {
  const source = await parseFolderMediaSource(params);
  if (!source) return children;

  const limit =
    resource === "portfolio" ? MAX_PORTFOLIO_ITEMS : MAX_COLLECTION_ITEMS;
  const response = canCreate
    ? await userFoldersService
        .getFolderMedia(userId, source.publicId, { ...source.query, limit })
        .catch(() => null)
    : null;

  return (
    <PrepareFolderCreate
      key={JSON.stringify(source)}
      resource={resource}
      media={response?.data ?? null}
    >
      {children}
    </PrepareFolderCreate>
  );
}
