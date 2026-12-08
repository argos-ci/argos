import type {
  AutomationActionRunStatus,
  AutomationRunStatus,
} from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { EmptyStateDescription } from "@/ui/Layout";

import { ACTIONS } from "./editor/actions";
import {
  ActionRunStatus,
  getRunTitle,
  RunDetail,
  RunStatusIcon,
} from "./editor/runs";

type HistoryRun = {
  id: string;
  createdAt: string;
  event: string;
  status: AutomationRunStatus;
  /** Null for a run from before runs recorded their route. */
  visitedNodeIds: string[] | null;
  build: { number: number; branch: string | null } | null;
  actionRuns: {
    id: string;
    actionName: string;
    status: AutomationActionRunStatus;
    failureReason: string | null;
  }[];
};

/** A rule's recent runs, each opening on the canvas when it can. */
export function RunHistory(props: {
  runs: HistoryRun[];
  onShow: (runId: string) => void;
}) {
  const { runs, onShow } = props;

  if (runs.length === 0) {
    return (
      <EmptyStateDescription>This rule has not run yet.</EmptyStateDescription>
    );
  }

  return (
    <Card>
      <CardBody>
        <CardTitle>Recent runs</CardTitle>
        <CardParagraph>The 20 most recent runs of this rule.</CardParagraph>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 text-left">Run</th>
                <th className="py-2 text-left">Actions</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-b align-top last:border-0">
                  <td className="py-2 pr-6">
                    <div className="flex items-center gap-2 font-medium">
                      <RunStatusIcon status={run.status} className="size-4" />
                      {getRunTitle(run)}
                    </div>
                    <div className="text-low pl-6 text-xs whitespace-nowrap">
                      <RunDetail run={run} />
                    </div>
                  </td>
                  <td className="py-2 pr-6">
                    {run.actionRuns.length === 0 ? (
                      <span className="text-low">No action</span>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {run.actionRuns.map((actionRun) => (
                          <li key={actionRun.id}>
                            <div className="flex items-center gap-2">
                              {
                                ACTIONS.find(
                                  (action) =>
                                    action.type === actionRun.actionName,
                                )?.label
                              }
                              <span className="text-low flex items-center gap-1 text-xs">
                                <ActionRunStatus
                                  status={actionRun.status}
                                  iconClassName="size-3"
                                />
                              </span>
                            </div>
                            {actionRun.failureReason && (
                              <p className="text-danger-low max-w-md text-xs whitespace-pre-line">
                                {actionRun.failureReason}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {/* A run from before routes were recorded has none to show. */}
                    {run.visitedNodeIds && (
                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() => onShow(run.id)}
                      >
                        Show on canvas
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}
