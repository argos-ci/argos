import { DocumentType, graphql } from "@/gql";

/** What the viewer needs to draw one version of a media. */
const _ViewerVersionFragment = graphql(`
  fragment MediaShare_ViewerVersion on MediaVersion {
    id
    createdAt
    fileUrl
    posterUrl
    sizeBytes
    width
    height
    isVideo
  }
`);

export const MediaShareQuery = graphql(`
  query MediaShare_media(
    $shareToken: String!
    $accountSlug: String!
    $projectName: String!
  ) {
    mediaByShareToken(shareToken: $shareToken) {
      id
      name
      state
      description
      url
      markdown
      markdownPair
      visibility
      permissions
      pullRequest {
        id
        ...PullRequestButton_PullRequest
      }
      pullRequestMedias {
        id
        ...MediaPullRequestList_Media
      }
      latestVersion {
        id
        number
        createdAt
        fileUrl
        posterUrl
        sizeBytes
        width
        height
        isVideo
      }
      versions {
        id
        number
        createdAt
        fileUrl
        posterUrl
        sizeBytes
        width
        height
        isVideo
        # Per version, not per media: an older version has its own comparison,
        # and it names the two images to put on screen.
        diff {
          id
          status
          url
          width
          height
          beforeVersion {
            id
            ...MediaShare_ViewerVersion
          }
          afterVersion {
            id
            ...MediaShare_ViewerVersion
          }
        }
      }
      counterpart {
        id
        name
        state
        url
        shareToken
        latestVersion {
          id
          ...MediaShare_ViewerVersion
        }
      }
      project {
        id
        slug
        permissions
        repository {
          id
          url
        }
      }
      ...MediaComments_Media
      ...MediaCommentLayer_Media
    }
  }
`);

export type Media = NonNullable<
  DocumentType<typeof MediaShareQuery>["mediaByShareToken"]
>;

export type MediaShareVersion = Media["versions"][number];

export type ViewerVersion = DocumentType<typeof _ViewerVersionFragment>;
