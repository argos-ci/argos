import {
  GithubAccount,
  GithubRepository,
  Project,
} from "../../apps/backend/src/database/models";
import { createUserAccount } from "../../apps/backend/src/database/seeds";

/** A person of the made-up team every image shows. */
export function createPerson(slug: string, name: string) {
  return createUserAccount({ email: `${slug}@acme.com`, name, slug });
}

/** Connects a project to a repository of the made-up GitHub organization. */
export async function connectRepository(project: Project) {
  const organization = await GithubAccount.query().insertAndFetch({
    githubId: 900_001,
    name: "Acme",
    login: "acme",
    email: null,
    type: "organization",
  });
  const repository = await GithubRepository.query().insertAndFetch({
    name: project.name,
    private: true,
    defaultBranch: "main",
    githubId: 910_001,
    githubAccountId: organization.id,
  });
  await Project.query()
    .findById(project.id)
    .patch({ githubRepositoryId: repository.id, deploymentEnabled: true });
  return { organization, repository };
}
