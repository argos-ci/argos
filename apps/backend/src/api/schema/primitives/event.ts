import {
  PROJECT_EVENT_DESCRIPTIONS,
  type ProjectEventName,
} from "@argos/schemas/project-event";
import { assertNever } from "@argos/util/assertNever";
import type { WithGraphModel } from "objection";
import { z } from "zod";

import type { TestChangeRate } from "@/audit-log/data";
import {
  getTestUrl,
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

const EventTestSchema = z
  .object({
    id: z.string().meta({
      description: "The test identifier, as returned in a diff's `test.id`.",
    }),
    name: z.string().meta({ description: "Name of the test." }),
    buildName: z.string().meta({
      description: "Name of the build the test belongs to.",
    }),
    url: z.url().meta({ description: "The URL of the test page in Argos." }),
  })
  .meta({ id: "EventTest", description: "The test the event is about." });

const TestChangeRateSchema = z
  .object({
    changes: z.int().min(0).meta({
      description:
        "Reference builds that captured a change on the test since its fix.",
    }),
    builds: z.int().min(0).meta({
      description: "Reference builds that captured the test since its fix.",
    }),
    previousChanges: z.int().min(0).meta({
      description:
        "Reference builds that captured a change on the test in the 30 days before it was resolved.",
    }),
    previousBuilds: z.int().min(0).meta({
      description:
        "Reference builds that captured the test in the 30 days before it was resolved.",
    }),
  })
  .meta({
    id: "TestChangeRate",
    description:
      "How often a test changed since its fix, and in the 30 days before it was resolved.",
  });

const TestRegressedEventDataSchema = z.object({
  project: EventProjectSchema,
  test: EventTestSchema,
  resolution: TestResolutionSchema,
  build: BuildSchema,
  changeRate: TestChangeRateSchema.nullable().meta({
    description:
      "Set when the test kept changing as often as before its fix. Null when the build captured one of its recurring changes.",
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
  | { name: "build.completed"; build: Build }
  | { name: "build.reviewed"; build: Build; buildReview: BuildReview }
  | {
      name: "deployment.created" | "deployment.ready";
      deployment: Deployment;
      project: WithGraphModel<Project, "account">;
    }
  | {
      name: "test.regressed";
      project: WithGraphModel<Project, "account">;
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
        serializeTestResolution(message.resolution),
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
 * The event as a project token may read it. A project token is a CI
 * credential: it reaches builds, deployments and tests, never the users who
 * review the builds or resolve the tests.
 */
export function omitEventUsers(
  event: z.infer<typeof EventSchema>,
): z.infer<typeof EventSchema> {
  switch (event.type) {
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
      return event;
  }
}
