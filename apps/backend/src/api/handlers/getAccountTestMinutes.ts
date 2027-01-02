import { ProjectNameSchema } from "@argos/schemas/project";
import {
  FREE_BALANCED_RUN_COUNT,
  MIN_BILLABLE_GAIN,
} from "@argos/schemas/test-minutes";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import type { Account } from "@/database/models";
import { getRestrictedVisibleProjectIds } from "@/database/services/project";
import {
  getTestBalancingLimit,
  TEST_BALANCING_LIMITS,
} from "@/test-report/limit";
import {
  FREE_TEST_MINUTES_REASONS,
  getSuiteTestMinutes,
  type SuiteTestMinutes,
} from "@/test-report/suite-minutes";

import { getAccountForAuth } from "../auth/project";
import { AccountSlug } from "../schema/primitives/project";
import { SuiteNameSchema } from "../schema/primitives/test-run";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const SuiteTestMinutesSchema = z
  .object({
    project: z
      .object({ id: z.string(), name: ProjectNameSchema })
      .nullable()
      .meta({
        description:
          "The project of the suite. `null` on the entry that adds up deleted projects and those you can't see.",
      }),
    suite: SuiteNameSchema.nullable(),
    testMinutes: z.int().meta({
      description: "Test minutes that count toward the account's usage.",
    }),
    freeTestMinutes: z
      .array(
        z.object({
          reason: z.enum(FREE_TEST_MINUTES_REASONS).meta({
            description: `\`not_balanced\`: Argos did not split the tests between the shards. \`first_runs\`: the first ${FREE_BALANCED_RUN_COUNT} balanced runs of a suite are free. \`low_gain\`: balancing makes the suite less than ${MIN_BILLABLE_GAIN * 100}% faster.`,
          }),
          testMinutes: z.int(),
        }),
      )
      .meta({ description: "Test minutes that are free, by reason." }),
  })
  .meta({
    description: "The test minutes of a suite over the current period.",
    id: "SuiteTestMinutes",
  });

const AccountTestMinutesSchema = z
  .object({
    periodStartDate: z.iso.datetime().meta({
      description: "Start of the current billing period.",
    }),
    periodEndDate: z.iso.datetime().meta({
      description: "End of the current billing period.",
    }),
    testMinutes: z.int().meta({
      description:
        "Test minutes used since the start of the period, free ones left out.",
    }),
    includedTestMinutes: z.int().nullable().meta({
      description:
        "Test minutes included in the plan for a period. `null` when the plan states none.",
    }),
    additionalTestMinutesCost: z.number().meta({
      description:
        "Cost accrued so far this period for test minutes beyond the plan, in the subscription's currency. `0` on an account that isn't charged for them.",
    }),
    limitedBy: z.enum(TEST_BALANCING_LIMITS).nullable().meta({
      description:
        "The limit that stops Argos from balancing new commits: the team's spend limit, or the test minutes its plan includes. `null` when none is reached.",
    }),
    suites: z.array(SuiteTestMinutesSchema).meta({
      description:
        "The same period by suite, most test minutes first. Each suite leaves out its started minute, so they can add up to less than `testMinutes`.",
    }),
  })
  .meta({
    description: "The test minutes of an account over its current period.",
    id: "AccountTestMinutes",
  });

function serializeSuite({
  project,
  ...suite
}: SuiteTestMinutes): z.infer<typeof SuiteTestMinutesSchema> {
  return {
    project: project ? { id: project.id, name: project.name } : null,
    ...suite,
  };
}

async function serializeTestMinutes(input: {
  account: Account;
  visibleProjectIds: string[] | null;
}): Promise<z.infer<typeof AccountTestMinutesSchema>> {
  const manager = input.account.$getSubscriptionManager();
  const [period, testMinutes, includedTestMinutes, additional, limit, suites] =
    await Promise.all([
      manager.getCurrentPeriod(),
      manager.getCurrentPeriodTestMinutes(),
      manager.getIncludedTestMinutes(),
      manager.getAdditionalTestMinutes(),
      getTestBalancingLimit(input.account),
      getSuiteTestMinutes(input),
    ]);
  return {
    periodStartDate: period.startDate.toISOString(),
    periodEndDate: period.endDate.toISOString(),
    testMinutes,
    includedTestMinutes,
    additionalTestMinutesCost: additional.cost,
    limitedBy: limit,
    suites: suites.map(serializeSuite),
  };
}

export const getAccountTestMinutesOperation = {
  operationId: "getAccountTestMinutes",
  summary: "Get an account's test minutes",
  description:
    "Retrieve the test minutes an account used over its current billing period, against the ones its plan includes, and split by suite. Use it to see which suites count, why the others are free, and whether a limit stops Argos from balancing tests.",
  tags: ["Accounts"],
  security: patOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: z.object({
      accountSlug: AccountSlug.meta({
        description: "Slug of the account to retrieve test minutes for.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The test minutes of the current period",
      content: { "application/json": { schema: AccountTestMinutesSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getAccountTestMinutes: CreateAPIHandler = ({ get }) => {
  get("/accounts/{accountSlug}/test-minutes", async (req, res) => {
    const auth = await req.ctx.auth();
    const account = getAccountForAuth(auth, {
      slug: req.ctx.params.accountSlug,
    });
    const visibleProjectIds = await getRestrictedVisibleProjectIds({
      account,
      auth,
    });
    res.send(await serializeTestMinutes({ account, visibleProjectIds }));
  });
};
