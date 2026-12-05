import { LibraryProvider } from "./library";
import { LibraryBreadCrumb } from "./library-breadcrumb";
import { LibraryContainer } from "./library-container";
import { LibraryCreateFolder } from "./library-create-folder";
import { LibraryDeleteFolder } from "./library-delete-folder";
import { LibraryFilters, LibrarySearch } from "./library-filters";
import { LibraryFolders } from "./library-folders";
import { LibraryMediaGrid } from "./library-media-grid";
import { LibraryPagination } from "./library-pagination";
import { LibrarySelection } from "./library-selection";
import { LibrarySelectionBar } from "./library-selection-bar";
import { LibraryTitle } from "./library-title";

/**
 * The library as compound parts sharing one `LibraryProvider`:
 * `<Library.Provider><Library.Container><Library.Folders /><Library.MediaGrid /></Library.Container></Library.Provider>`.
 */
export const Library = {
  Provider: LibraryProvider,
  BreadCrumb: LibraryBreadCrumb,
  Container: LibraryContainer,
  CreateFolder: LibraryCreateFolder,
  DeleteFolder: LibraryDeleteFolder,
  Folders: LibraryFolders,
  MediaGrid: LibraryMediaGrid,
  Pagination: LibraryPagination,
  Filters: LibraryFilters,
  Search: LibrarySearch,
  Selection: LibrarySelection,
  SelectionBar: LibrarySelectionBar,
  Title: LibraryTitle,
};

export { useLibrary } from "./library";
