"use client";

import { useStaticSearch } from "fumadocs-core/search/client";
import { SearchDialog, SearchDialogClose, SearchDialogContent, SearchDialogHeader, SearchDialogIcon, SearchDialogInput, SearchDialogList, SearchDialogOverlay, type SharedProps } from "fumadocs-ui/components/dialog/search";

/**
 * Search over the docs with no server: the index is a file written when the site is built, fetched
 * the first time the dialog opens, and searched in the reader's browser.
 */
export default function DocsSearch(props: SharedProps) {
  const search = useStaticSearch({ from: "/docs/search.json" });
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}
