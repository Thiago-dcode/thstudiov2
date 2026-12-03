import {
  type LibrarySearchParams,
  LibraryView,
} from "./_components/library/library-view";

/** The user's root folder. */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<LibrarySearchParams>;
}) {
  return <LibraryView searchParams={await searchParams} />;
}
