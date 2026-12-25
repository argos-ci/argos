import { parseAsString } from "nuqs";

import { AccountAvatar } from "@/containers/AccountAvatar";
import { DocumentType, graphql } from "@/gql";

import { SearchableFilter } from "./SearchableFilter";

const _AuthorFragment = graphql(`
  fragment BuildAuthorFilter_GithubAccount on GithubAccount {
    id
    login
    name
    avatar {
      ...AccountAvatarFragment
    }
  }
`);

/** The GitHub login of the author, so a filtered list has a readable URL. */
export const BuildAuthorFilterParser = parseAsString;

/** Picks one person who opened pull requests. */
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
      renderValue={(login) => {
        const author = authorsByLogin.get(login);
        // A link can name someone who opened nothing lately.
        if (!author) {
          return login;
        }
        return (
          <span className="flex min-w-0 items-center gap-2">
            <AccountAvatar avatar={author.avatar} className="size-4" />
            <span className="truncate">{author.name || login}</span>
          </span>
        );
      }}
    />
  );
}
