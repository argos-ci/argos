import type { NotificationHandler } from "../workflow-types";
import * as account_inactivity from "./account_inactivity";
import * as automation_email from "./automation_email";
import * as automation_summary_email from "./automation_summary_email";
import * as bill_increase from "./bill_increase";
import * as comment_added from "./comment_added";
import * as comment_mention from "./comment_mention";
import * as comment_reaction from "./comment_reaction";
import * as comment_replied from "./comment_replied";
import * as email_added from "./email_added";
import * as email_removed from "./email_removed";
import * as github_ip_allow_list from "./github_ip_allow_list";
import * as gitlab_status_forbidden from "./gitlab_status_forbidden";
import * as invalid_gitlab_token from "./invalid_gitlab_token";
import * as marketplace_purchase_ignored from "./marketplace_purchase_ignored";
import * as overage_alert from "./overage_alert";
import * as plan_limit from "./plan_limit";
import * as project_deleted from "./project_deleted";
import * as project_token_expiration from "./project_token_expiration";
import * as project_token_exposed from "./project_token_exposed";
import * as review_dismissed from "./review_dismissed";
import * as review_requested from "./review_requested";
import * as review_submitted from "./review_submitted";
import * as saml_certificate_expiration from "./saml_certificate_expiration";
import * as slack_automation_action_unavailable from "./slack_automation_action_unavailable";
import * as spend_limit from "./spend_limit";
import * as test_minutes_limit from "./test_minutes_limit";
import * as test_regressed from "./test_regressed";
import * as trial_ended from "./trial_ended";
import * as user_access_token_exposed from "./user_access_token_exposed";
import * as welcome from "./welcome";

export const notificationHandlers = [
  account_inactivity.handler,
  automation_email.handler,
  automation_summary_email.handler,
  bill_increase.handler,
  comment_added.handler,
  comment_replied.handler,
  comment_reaction.handler,
  comment_mention.handler,
  email_added.handler,
  email_removed.handler,
  github_ip_allow_list.handler,
  gitlab_status_forbidden.handler,
  invalid_gitlab_token.handler,
  marketplace_purchase_ignored.handler,
  overage_alert.handler,
  plan_limit.handler,
  project_deleted.handler,
  project_token_expiration.handler,
  project_token_exposed.handler,
  review_dismissed.handler,
  review_requested.handler,
  review_submitted.handler,
  saml_certificate_expiration.handler,
  spend_limit.handler,
  test_minutes_limit.handler,
  test_regressed.handler,
  trial_ended.handler,
  user_access_token_exposed.handler,
  welcome.handler,
  slack_automation_action_unavailable.handler,
] satisfies NotificationHandler[];

type AnyNotificationHandler = (typeof notificationHandlers)[number];
export type NotificationWorkflowType = AnyNotificationHandler["type"];
type NotificationWorkflowData<TType extends NotificationWorkflowType> = Extract<
  AnyNotificationHandler,
  { type: TType }
>["schema"]["_output"];

export type NotificationWorkflowProps<
  Type extends NotificationWorkflowType = NotificationWorkflowType,
> = {
  [E in NotificationWorkflowType]: {
    type: E;
    data: NotificationWorkflowData<E>;
  };
}[Type];
