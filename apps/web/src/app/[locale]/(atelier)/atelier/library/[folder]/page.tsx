import {
  type LibrarySearchParams,
  LibraryView,
} from "../_components/library/library-view";

/** One of the user's folders, by its public id. */
export default async function LibraryFolderPage({
  params,
  searchParams,
}: {
  params: Promise<{ folder: string }>;
  searchParams: Promise<LibrarySearchParams>;
}) {
  const { folder } = await params;
  return <LibraryView publicId={folder} searchParams={await searchParams} />;
}
