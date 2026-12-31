import {
  checkCanForcePlan,
  checkHasSubscriptionStatus,
  checkIsTrialingSubscriptionStatus,
} from "@argos/schemas/subscription-status";
import {
  ExternalLinkIcon,
  GiftIcon,
  HourglassIcon,
  MailIcon,
  MoreVerticalIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/ui/Button";
import {
  Menu,
  MenuItem,
  MenuItemTooltip,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";

import { getAccountURL } from "../Account/AccountParams";
import type { ForcedPlan } from "./StaffForcedPlanDialog";
import type { StaffTeamAction } from "./StaffTeamActionDialog";
import { useCopyOwnerEmails } from "./useCopyOwnerEmails";

/** What staff can do with a team, from its row in the directory or its page. */
export function StaffTeamActionsMenu(props: {
  team: {
    slug: string;
    name?: string | null;
    subscriptionStatus?: string | null;
    hasForcedPlan: boolean;
    staff: { plan?: ForcedPlan | null };
  };
  owners: readonly { email: string | null }[];
  onAction: (action: StaffTeamAction) => void;
  triggerVariant: "ghost" | "secondary";
}) {
  const { team, owners, onAction, triggerVariant } = props;
  const isTrialing = checkIsTrialingSubscriptionStatus(team.subscriptionStatus);
  // The rule the start mutation enforces: a trial over a live subscription
  // would leave the team with two in Stripe.
  const hasSubscription = checkHasSubscriptionStatus(team.subscriptionStatus);
  const canForcePlan = checkCanForcePlan(team);
  // The plan staff read is the forced one when there is one.
  const forcedPlan = (team.hasForcedPlan && team.staff.plan) || null;
  const copyOwnerEmails = useCopyOwnerEmails(owners);
  const label = `${team.name || team.slug} actions`;

  return (
    <MenuRoot>
      <MenuTrigger>
        <Button
          variant={triggerVariant}
          size={triggerVariant === "ghost" ? "small" : undefined}
          iconOnly
          aria-label={label}
        >
          <MoreVerticalIcon />
        </Button>
      </MenuTrigger>
      <Menu aria-label={label}>
        <MenuItem
          icon={<MailIcon />}
          disabled={!copyOwnerEmails}
          suffix={
            copyOwnerEmails ? null : (
              <MenuItemTooltip content="No owner has an email on file" />
            )
          }
          onAction={copyOwnerEmails ?? undefined}
        >
          Copy owner emails
        </MenuItem>
        <MenuItem
          icon={<ExternalLinkIcon />}
          href={getAccountURL({ accountSlug: team.slug })}
        >
          Open team in Argos
        </MenuItem>
        <MenuSeparator />
        {isTrialing ? (
          <MenuItem
            icon={<HourglassIcon />}
            onAction={() => onAction({ type: "trial", mode: "extend" })}
          >
            Extend trial…
          </MenuItem>
        ) : (
          <MenuItem
            icon={<HourglassIcon />}
            disabled={hasSubscription}
            suffix={
              hasSubscription ? (
                <MenuItemTooltip content="The team already has a subscription" />
              ) : null
            }
            onAction={() => onAction({ type: "trial", mode: "start" })}
          >
            Start trial…
          </MenuItem>
        )}
        <MenuItem
          icon={<GiftIcon />}
          disabled={!canForcePlan}
          suffix={
            canForcePlan ? null : (
              <MenuItemTooltip content="The team already has a subscription" />
            )
          }
          onAction={() => onAction({ type: "forcePlan", forcedPlan })}
        >
          {forcedPlan ? "Change forced plan…" : "Force plan…"}
        </MenuItem>
        {forcedPlan ? (
          <MenuItem
            icon={<Trash2Icon />}
            variant="danger"
            onAction={() => onAction({ type: "removeForcedPlan", forcedPlan })}
          >
            Remove forced plan…
          </MenuItem>
        ) : null}
      </Menu>
    </MenuRoot>
  );
}
