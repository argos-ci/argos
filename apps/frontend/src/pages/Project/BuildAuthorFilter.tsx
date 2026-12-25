import { parseAsString } from "nuqs";

import { DocumentType, graphql } from "@/gql";

import { SearchableFilter } from "./SearchableFilter";

const _AuthorFragment = graphql(`
  fragment BuildAuthorFilter_GithubAccount on GithubAccount {
    id
    login
    name
  }
`);

/** The GitHub login of the author, so a filtered list has a readable URL. */
export const BuildAuthorFilterParser = parseAsString;

/**
 * Picks one person who opened pull requests. Names only: a large repository has
 * hundreds of authors, and GitHub refuses every picture of the page once the
 * list has asked for theirs.
 */
export function BuildAuthorFilter(props: {
  authors: DocumentType<typeof _AuthorFragment>[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const { authors } = props;
  const authorsByLogin = new Map(
    authors.map((author) => [author.login, author]),
  );
  return (
    <SearchableFilter
      aria-label="Pull request author"
      items={authors.map((author) => author.login)}
      value={props.value}
      onChange={props.onChange}
      allLabel="All authors"
      searchPlaceholder="Find author…"
      emptyMessage="No authors found"
      getSearchText={(login) =>
        `${authorsByLogin.get(login)?.name ?? ""} ${login}`
      }
      // A link can name someone who opened nothing lately.
      getLabel={(login) => authorsByLogin.get(login)?.name || login}
    />
  );
}
