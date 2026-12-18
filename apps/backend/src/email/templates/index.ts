import type { EmailTemplate } from "../template";
import * as account_deleted from "./account_deleted";
import * as account_deletion_request from "./account_deletion_request";
import * as automation_email from "./automation_email";
import * as automation_email_confirmation from "./automation_email_confirmation";
import * as automation_summary_email from "./automation_summary_email";
import * as email_verification from "./email_verification";
import * as monthly_report from "./monthly_report";
import * as pricing_change from "./pricing_change";
import * as signin_attempt from "./signin_attempt";
import * as signin_verification from "./signin_verification";
import * as signup_signin_verification from "./signup_signin_verification";
import * as signup_verification from "./signup_verification";
import * as team_invite from "./team_invite";

export const emailTemplates = [
  account_deleted.handler,
  account_deletion_request.handler,
  automation_email.handler,
  automation_email_confirmation.handler,
  automation_summary_email.handler,
  email_verification.handler,
  signin_attempt.handler,
  signin_verification.handler,
  signup_signin_verification.handler,
  signup_verification.handler,
  team_invite.handler,
  monthly_report.handler,
  pricing_change.handler,
] satisfies EmailTemplate[];

type AnyTemplate = (typeof emailTemplates)[number];
export type EmailTemplateType = AnyTemplate["type"];
type EmailTemplateData<TType extends EmailTemplateType> = Extract<
  AnyTemplate,
  { type: TType }
>["schema"]["_output"];

export type EmailTemplateProps<
  Type extends EmailTemplateType = EmailTemplateType,
> = {
  [E in EmailTemplateType]: { template: E; data: EmailTemplateData<E> };
}[Type];
