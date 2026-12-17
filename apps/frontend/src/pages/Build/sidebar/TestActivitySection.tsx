import { SnapshotCreatedItem } from "@/containers/Test/SnapshotCreatedItem";
import { graphql, type DocumentType } from "@/gql";
import { Activity } from "@/ui/Activity";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";

import { ChangeTrailItem } from "./ActivityRows";

const _TestFragment = graphql(`
  fragment TestActivitySection_Test on Test {
    id
    createdAt
  }
`);

const _TestChangeFragment = graphql(`
  fragment TestActivitySection_TestChange on TestChange {
    id
    trails {
      ...Test_AuditTrail
    }
  }
`);

export function TestActivitySection(props: {
  test: DocumentType<typeof _TestFragment>;
  change: DocumentType<typeof _TestChangeFragment> | null;
}) {
  const { test, change } = props;
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Activity</PanelTitle>
      </PanelHeader>
      <div className="px-3">
        <Activity>
          <SnapshotCreatedItem date={test.createdAt} />
          {change?.trails.map((trail) => (
            <ChangeTrailItem key={trail.id} {...trail} />
          ))}
        </Activity>
      </div>
    </Panel>
  );
}
