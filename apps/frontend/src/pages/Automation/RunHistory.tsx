import { Button } from "@/ui/Button";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { EmptyStateDescription } from "@/ui/Layout";
import { List, ListHeaderRow, ListRow } from "@/ui/List";

import { getActionLabel } from "./editor/actions";
import { canShowRun, type ApiRun } from "./editor/run-view";
import {
  ActionRunStatus,
  getRunTitle,
  RunDetail,
  RunIcon,
  RunOutcomeLabel,
} from "./editor/runs";

/** A rule's recent runs, each opening on the canvas when it can. */
export function RunHistory(props: {
  runs: ApiRun[];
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
        <List>
          <ListHeaderRow>
            <div className="w-64 shrink-0">Run</div>
            <div className="min-w-48 flex-1">Actions</div>
            <div className="w-32 shrink-0" />
          </ListHeaderRow>
          {runs.map((run) => (
            <ListRow
              key={run.id}
              className="flex items-start gap-6 px-4 py-3 text-sm"
            >
              <div className="w-64 shrink-0">
                <div className="flex items-center gap-2 font-medium">
                  <RunIcon run={run} className="size-4" />
                  <span className="truncate">{getRunTitle(run)}</span>
                </div>
                <div className="text-low truncate pl-6 text-xs">
                  <RunDetail run={run} />
                </div>
              </div>
              <div className="min-w-48 flex-1">
                {run.actionRuns.length === 0 ? (
                  <span className="text-low flex items-center gap-1 text-xs">
                    <RunOutcomeLabel run={run} iconClassName="size-3" />
                  </span>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {run.actionRuns.map((actionRun) => (
                      <li key={actionRun.id}>
                        <div className="flex items-center gap-2">
                          {getActionLabel(actionRun.actionName)}
                          <span className="text-low flex items-center gap-1 text-xs">
                            <ActionRunStatus
                              status={actionRun.status}
                              iconClassName="size-3"
                            />
                          </span>
                        </div>
                        {actionRun.failureReason && (
                          <p className="text-danger-low text-xs whitespace-pre-line">
                            {actionRun.failureReason}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex w-32 shrink-0 justify-end">
                {canShowRun(run) && (
                  <Button
                    variant="secondary"
                    size="small"
                    onClick={() => onShow(run.id)}
                  >
                    Show on canvas
                  </Button>
                )}
              </div>
            </ListRow>
          ))}
        </List>
      </CardBody>
    </Card>
  );
}
