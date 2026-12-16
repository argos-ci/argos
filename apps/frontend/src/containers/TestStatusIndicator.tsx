import { assertNever } from "@argos/util/assertNever";

import { TestStatus } from "@/gql/graphql";
import { Tooltip } from "@/ui/Tooltip";

export function TestStatusIndicator(props: { status: TestStatus }) {
  const { status } = props;
  switch (status) {
    case TestStatus.Ongoing:
      return (
        <Tooltip content="This snapshot is in the active list.">
          <span>Ongoing</span>
        </Tooltip>
      );
    case TestStatus.Removed:
      return (
        <Tooltip content="This snapshot is no longer in the active list.">
          <span>Removed</span>
        </Tooltip>
      );
    default:
      assertNever(status, "Unknown test status");
  }
}
