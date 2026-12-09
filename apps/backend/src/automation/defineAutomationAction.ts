import type { AutomationActionRun } from "@/database/models/AutomationActionRun";

import type { AutomationMessage } from "./types/events";

type AutomationActionContext = {
  automationActionRun: AutomationActionRun;
};

type TestAutomationArgs<Data> = {
  payload: Data;
  message: AutomationMessage;
};

type ProcessAutomationArgs<Data> = {
  payload: Data;
  ctx: AutomationActionContext;
};

export type AutomationAction<Data> = {
  process: (args: ProcessAutomationArgs<Data>) => Promise<void>;
  /** Absent when a test would act for real, as a review request would. */
  test?: (args: TestAutomationArgs<Data>) => Promise<void>;
};

export function defineAutomationAction<TData>(
  automationAction: AutomationAction<TData>,
): AutomationAction<TData> {
  return automationAction;
}
