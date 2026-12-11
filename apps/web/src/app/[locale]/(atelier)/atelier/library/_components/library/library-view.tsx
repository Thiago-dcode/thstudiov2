import type { GetAllUserMediaQueryParams } from "@repo/common-lib/types/media";
import { firstString } from "@repo/common-lib/utils/parse-params";
import { notFound, redirect } from "next/navigation";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userFoldersService from "@/modules/user-folders/user-folders.service";
import usersService from "@/modules/users/users.service";
import { AdminPageContainer } from "../../../../__components/admin-page.component";
import { Library } from ".";
import { folderMediaCounts } from "./folder-media-counts";
import { LibraryRateLimited } from "./library-rate-limited";
import { libraryApiParams, parseMediaListQuery } from "./media.params";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LibrarySearchParams = Record<string, string | string[] | undefined>;

/**
 * Shell shared by the root library page and a folder's page (`publicId` set). It reads the media
 * filters and page from the URL, loads the folder with them, and provides the result. `key` makes
 * opening another folder start clean: the provider and everything below it remount.
 */
export const LibraryView = async ({
  publicId,
  searchParams,
}: {
  publicId?: string;
  searchParams: LibrarySearchParams;
}) => {
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  // The API answers a malformed id with a 400; to the visitor it is simply a folder that doesn't exist.
  if (publicId !== undefined && !UUID_RE.test(publicId)) notFound();

  const query = parseMediaListQuery((key) => firstString(searchParams[key]));
  const requestedPage = Number.parseInt(
    firstString(searchParams.page) ?? "",
    10,
  );
  const params = libraryApiParams(query, requestedPage > 0 ? requestedPage : 1);

  const page = requestedPage > 0 ? requestedPage : 1;
  const hasActiveFilters = Boolean(
    query.search || query.shape || query.media_type,
  );
  const readFolder = (folderParams: GetAllUserMediaQueryParams) =>
    publicId
      ? userFoldersService.getByPublicId(userAuth.id, publicId, folderParams)
      : userFoldersService.getRoot(userAuth.id, folderParams);
  const [response, allFoldersResponse, processingResponse, unfilteredResponse] =
    await Promise.all([
      readFolder(params),
      // For the "move to" picker: the whole tree, read with the page so the dialog opens instantly.
      userFoldersService.getAll(userAuth.id),
      // First uploads still processing have no asset yet, so the list leaves them
      // out. On every folder (the grid keeps only this folder's), on the unfiltered first page.
      page === 1 && !hasActiveFilters
        ? usersService.getAllMedia(userAuth.id, {
            page: 1,
            per_page: 50,
            completed: false,
            failed: false,
            paginated: true,
          })
        : null,
      // Delete-on-open refreshes this page. Only this read includes unfinished media;
      // even the default list filters on completed uploads. Failure leaves the count unknown.
      readFolder({ page: 1, per_page: 1, paginated: true }).catch(() => null),
    ]);
  if (!response.data) {
    // Only a missing folder is a 404; a failed read (expired session, server error) must not pose as one.
    if (response.error?.status_code === 404) notFound();
    // Handled here: in production the error boundary never learns the status of a server error.
    if (response.error?.status_code === 429) return <LibraryRateLimited />;
    throw new Error(response.error?.message ?? "Could not load the library");
  }

  const folder = response.data;

  return (
    <Library.Provider
      key={folder.public_id}
      folder={folder}
      pagination={response.pagination ?? null}
      query={query}
      allFolders={allFoldersResponse.data ?? []}
      folderMediaCounts={folderMediaCounts(unfilteredResponse)}
      username={userAuth.username}
      processingMedia={processingResponse?.data ?? []}
    >
      <AdminPageContainer>
        {/* <AdminPageTitle title={folder.is_root ? t("library") : folder.name} /> */}
        <div className="flex justify-between items-start w-full">
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="flex items-center justify-start gap-2">
              <Library.BreadCrumb />
              <Library.CreateFolder />
            </div>
            <Library.Filters />
          </div>

          <Library.Search />
        </div>
        {/* Inside the keyed provider: opening another folder starts with nothing selected. */}
        {/* Keyed by what the page shows: a new page or filter must not keep unseen items selected. */}
        <Library.Selection
          key={`${folder.public_id}-${page}-${JSON.stringify(query)}`}
        >
          <Library.Container>
            <Library.Folders />
            <Library.MediaGrid />
            <Library.Pagination />
          </Library.Container>
          <Library.SelectionBar />
        </Library.Selection>
      </AdminPageContainer>
    </Library.Provider>
  );
};
