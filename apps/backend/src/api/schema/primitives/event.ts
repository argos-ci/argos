import {
  PROJECT_EVENT_DESCRIPTIONS,
  type ProjectEventName,
} from "@argos/schemas/project-event";
import { assertNever } from "@argos/util/assertNever";
import type { WithGraphModel } from "objection";
import { z } from "zod";

import { TestChangeRateSchema, type TestChangeRate } from "@/audit-log/data";
import type { ActivitySummary } from "@/automation/types/summary";
import {
  getTestUrl,
  type AutomationRule,
  type Build,
  type BuildReview,
  type Deployment,
  type Project,
  type ProjectEvent,
  type Test,
  type TestResolution,
} from "@/database/models";
import { formatTestId } from "@/util/test-id";

import { BuildSchema, serializeBuild } from "./build";
import { BuildReviewSchema, serializeBuildReview } from "./buildReview";
import { DeploymentSchema, serializeDeployment } from "./deployment";
import { AccountSchema } from "./project";
import { TestDetailsSchema } from "./test";
import {
  serializeTestResolution,
  TestResolutionSchema,
} from "./test-resolution";

const EventProjectSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    account: AccountSchema,
    url: z.url().meta({ description: "The URL of the project in Argos." }),
  })
  .meta({
    id: "EventProject",
    description: "The project the event happened in.",
  });

const BuildEventDataSchema = z.object({
  project: EventProjectSchema,
  build: BuildSchema,
});

const BuildReviewedEventDataSchema = z.object({
  project: EventProjectSchema,
  build: BuildSchema,
  review: BuildReviewSchema,
});

const DeploymentEventDataSchema = z.object({
  project: EventProjectSchema,
  deployment: DeploymentSchema,
});

const EventTestSchema = TestDetailsSchema.pick({
  id: true,
  name: true,
  buildName: true,
  url: true,
}).meta({
  id: "EventTest",
  description: "The snapshot test the event is about.",
});

const TestRegressedEventDataSchema = z.object({
  project: EventProjectSchema,
  test: EventTestSchema,
  resolution: TestResolutionSchema,
  build: BuildSchema,
  changeRate: TestChangeRateSchema.nullable().meta({
    description:
      "Set when the snapshot test kept changing as often as before its fix. Null when the build captured one of its recurring changes.",
  }),
});

const ActivitySummarizedEventDataSchema = z.object({
  project: EventProjectSchema,
  automationRule: z
    .object({ id: z.string(), name: z.string() })
    .meta({ description: "The automation rule whose schedule ran." }),
  summary: z.object({
    from: z.iso.datetime().meta({
      description: "Start of the period: the schedule's previous run.",
    }),
    to: z.iso.datetime().meta({
      description: "End of the period: when the schedule ran.",
    }),
    builds: z.number().int().meta({
      description: "Builds created in the period.",
    }),
    approvedBuilds: z.number().int().meta({
      description:
        "Builds approved in the period, approvals Argos made itself left out.",
    }),
    rejectedBuilds: z.number().int().meta({
      description: "Builds rejected in the period.",
    }),
    regressedTests: z.number().int().meta({
      description: "Snapshot tests that regressed in the period.",
    }),
  }),
});

function createEventSchema<
  TName extends ProjectEventName,
  TData extends z.ZodObject,
>(name: TName, data: TData, id: string) {
  return z
    .object({
      id: z.string().meta({
        description:
          "Unique identifier of the event, the same on every delivery of it. Use it to ignore an event you already processed.",
      }),
      type: z.literal(name),
      timestamp: z.iso.datetime().meta({
        description: "When the event happened.",
      }),
      data,
    })
    .meta({ id, description: PROJECT_EVENT_DESCRIPTIONS[name] });
}

/**
 * Every event type and the shape of its body. Webhooks, the events feed and
 * the MCP events extension all describe events from here.
 */
export const EVENT_SCHEMAS = {
  "activity.summarized": createEventSchema(
    "activity.summarized",
    ActivitySummarizedEventDataSchema,
    "ActivitySummarizedEvent",
  ),
  "build.completed": createEventSchema(
    "build.completed",
    BuildEventDataSchema,
    "BuildCompletedEvent",
  ),
  "build.reviewed": createEventSchema(
    "build.reviewed",
    BuildReviewedEventDataSchema,
    "BuildReviewedEvent",
  ),
  "deployment.created": createEventSchema(
    "deployment.created",
    DeploymentEventDataSchema,
    "DeploymentCreatedEvent",
  ),
  "deployment.ready": createEventSchema(
    "deployment.ready",
    DeploymentEventDataSchema,
    "DeploymentReadyEvent",
  ),
  "test.regressed": createEventSchema(
    "test.regressed",
    TestRegressedEventDataSchema,
    "TestRegressedEvent",
  ),
} satisfies { [N in ProjectEventName]: z.ZodObject };

export const EventSchema = z
  .discriminatedUnion("type", [
    EVENT_SCHEMAS["activity.summarized"],
    EVENT_SCHEMAS["build.completed"],
    EVENT_SCHEMAS["build.reviewed"],
    EVENT_SCHEMAS["deployment.created"],
    EVENT_SCHEMAS["deployment.ready"],
    EVENT_SCHEMAS["test.regressed"],
  ])
  .meta({
    id: "Event",
    description: "Something that happened in a project.",
  });

export type EventMessage =
  | {
      name: "activity.summarized";
      project: WithGraphModel<Project, "account">;
      automationRule: AutomationRule;
      summary: ActivitySummary;
    }
  | { name: "build.completed"; build: Build }
  | { name: "build.reviewed"; build: Build; buildReview: BuildReview }
  | {
      name: "deployment.created" | "deployment.ready";
      deployment: Deployment;
      project: WithGraphModel<Project, "account">;
    }
  | {
      name: "test.regressed";
      test: Test;
      /** The resolution as it is once regressed. */
      resolution: TestResolution;
      build: Build;
      changeRate: TestChangeRate | null;
    };

async function serializeEventProject(
  project: WithGraphModel<Project, "account">,
): Promise<z.infer<typeof EventProjectSchema>> {
  const url = await project.getUrl();
  return {
    id: project.id,
    name: project.name,
    account: { id: project.account.id, slug: project.account.slug },
    url,
  };
}

type EventData = z.infer<(typeof EVENT_SCHEMAS)[ProjectEventName]>["data"];

/**
 * The `data` of an event, as it is when the event happens.
 */
export async function serializeEventData(
  message: EventMessage,
  project: WithGraphModel<Project, "account">,
): Promise<EventData> {
  const projectData = await serializeEventProject(project);
  switch (message.name) {
    case "activity.summarized": {
      const { automationRule } = message;
      const { timeZone: _timeZone, ...summary } = message.summary;
      return {
        project: projectData,
        automationRule: { id: automationRule.id, name: automationRule.name },
        summary,
      } satisfies z.infer<typeof ActivitySummarizedEventDataSchema>;
    }
    case "build.completed":
      return {
        project: projectData,
        build: await serializeBuild(message.build),
      } satisfies z.infer<typeof BuildEventDataSchema>;
    case "build.reviewed": {
      const [build, review] = await Promise.all([
        serializeBuild(message.build),
        serializeBuildReview(message.buildReview),
      ]);
      return {
        project: projectData,
        build,
        review,
      } satisfies z.infer<typeof BuildReviewedEventDataSchema>;
    }
    case "deployment.created":
    case "deployment.ready":
      return {
        project: projectData,
        deployment: serializeDeployment(message.deployment),
      } satisfies z.infer<typeof DeploymentEventDataSchema>;
    case "test.regressed": {
      const { test } = message;
      const [resolution, build] = await Promise.all([
        serializeTestResolution(message.resolution, message.build),
        serializeBuild(message.build),
      ]);
      return {
        project: projectData,
        test: {
          id: formatTestId({ projectName: project.name, testId: test.id }),
          name: test.name,
          buildName: test.buildName,
          url: getTestUrl({
            accountSlug: project.account.slug,
            projectName: project.name,
            testId: test.id,
          }),
        },
        resolution,
        build,
        changeRate: message.changeRate,
      } satisfies z.infer<typeof TestRegressedEventDataSchema>;
    }
    default:
      return assertNever(message);
  }
}

/**
 * A stored event in its public shape: the body of a webhook request, and an
 * item of the events feed.
 */
export function serializeEvent(
  event: ProjectEvent,
): z.infer<typeof EventSchema> {
  // `data` was written by `serializeEventData` for this `name`. Parsing it
  // back would reject the events stored before a field was added to their
  // schema, for as long as they are kept.
  return {
    id: event.id,
    type: event.name,
    timestamp: new Date(event.createdAt).toISOString(),
    data: event.data,
  } as z.infer<typeof EventSchema>;
}

/**
 * The event as a project token reads it from the feed: a project token is a CI
 * credential, and the events it reads name no user.
 */
export function omitEventUsers(
  event: z.infer<typeof EventSchema>,
): z.infer<typeof EventSchema> {
  switch (event.type) {
    case "activity.summarized":
    case "build.completed":
    case "deployment.created":
    case "deployment.ready":
      return event;
    case "build.reviewed":
      return {
        ...event,
        data: {
          ...event.data,
          review: { ...event.data.review, user: null, dismissedBy: null },
        },
      };
    case "test.regressed":
      return {
        ...event,
        data: {
          ...event.data,
          resolution: { ...event.data.resolution, resolvedBy: null },
        },
      };
    default:
      return assertNever(event);
  }
}
