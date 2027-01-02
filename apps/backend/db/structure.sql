--
-- PostgreSQL database dump
--

\restrict b65l7cHHupUc7KJbG7TbhpeuefLABxq32wbonMf3YdrXCB2QKkS46uxabCBsROa

-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: btree_gin; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA public;


--
-- Name: EXTENSION btree_gin; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION btree_gin IS 'support for indexing common datatypes in GIN';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: build_notifications_type; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.build_notifications_type AS ENUM (
    'diff-rejected',
    'diff-accepted',
    'diff-detected',
    'no-diff-detected',
    'progress',
    'queued',
    'aborted'
);


ALTER TYPE public.build_notifications_type OWNER TO postgres;

--
-- Name: job_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.job_status AS ENUM (
    'pending',
    'progress',
    'complete',
    'error',
    'aborted'
);


ALTER TYPE public.job_status OWNER TO postgres;

--
-- Name: service_type; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.service_type AS ENUM (
    'github'
);


ALTER TYPE public.service_type OWNER TO postgres;

--
-- Name: synchronization_type; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.synchronization_type AS ENUM (
    'user',
    'installation'
);


ALTER TYPE public.synchronization_type OWNER TO postgres;

--
-- Name: test_case_outcome; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.test_case_outcome AS ENUM (
    'passed',
    'failed',
    'flaky',
    'skipped'
);


ALTER TYPE public.test_case_outcome OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.accounts (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint,
    "forcedPlanId" bigint,
    "stripeCustomerId" character varying(255),
    "teamId" bigint,
    "githubAccountId" bigint,
    name character varying(255),
    slug character varying(255) NOT NULL,
    "gitlabAccessToken" text,
    "gitlabBaseUrl" character varying(255),
    "slackInstallationId" bigint,
    "githubLightInstallationId" bigint,
    "meteredSpendLimitByPeriod" integer,
    "blockWhenSpendLimitIsReached" boolean DEFAULT false NOT NULL,
    "originInstallationId" bigint,
    "lastOverageAlertThreshold" integer,
    "lastMonthlyReportAt" timestamp with time zone,
    "lastPlanLimitAlertLevel" text,
    "lastPlanLimitAlertAt" timestamp with time zone,
    "avatarKey" text,
    "inactivityWarnedAt" timestamp with time zone,
    "deletedAt" timestamp with time zone,
    "lastBillIncreaseAlertAt" timestamp with time zone,
    "lastTestMinutesAlertLevel" text,
    "lastTestMinutesAlertAt" timestamp with time zone,
    CONSTRAINT "accounts_lastPlanLimitAlertLevel_check" CHECK (("lastPlanLimitAlertLevel" = ANY (ARRAY['warning'::text, 'rejected'::text]))),
    CONSTRAINT "accounts_lastTestMinutesAlertLevel_check" CHECK (("lastTestMinutesAlertLevel" = ANY (ARRAY['warning'::text, 'reached'::text]))),
    CONSTRAINT accounts_only_one_owner CHECK ((num_nonnulls("userId", "teamId") = 1))
);


ALTER TABLE public.accounts OWNER TO postgres;

--
-- Name: accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.accounts_id_seq OWNER TO postgres;

--
-- Name: accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.accounts_id_seq OWNED BY public.accounts.id;


--
-- Name: audit_trails; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.audit_trails (
    id bigint NOT NULL,
    date timestamp with time zone NOT NULL,
    "projectId" bigint,
    "testId" bigint,
    "userId" bigint,
    action character varying(255) NOT NULL,
    fingerprint character varying(80),
    data jsonb,
    "buildId" bigint,
    "accountId" bigint NOT NULL,
    "authType" character varying(32),
    source character varying(32),
    agent character varying(255)
);


ALTER TABLE public.audit_trails OWNER TO postgres;

--
-- Name: COLUMN audit_trails."projectId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails."projectId" IS 'Project related to the action, for an action on a project';


--
-- Name: COLUMN audit_trails."testId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails."testId" IS 'Test related to the action, for an action on a test';


--
-- Name: COLUMN audit_trails."userId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails."userId" IS 'User who performed the action, unless Argos did';


--
-- Name: COLUMN audit_trails.action; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails.action IS 'Action performed, e.g., ''files.ignored'', ''project.deleted''';


--
-- Name: COLUMN audit_trails.data; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails.data IS 'What the action needs to be read back';


--
-- Name: COLUMN audit_trails."accountId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails."accountId" IS 'Account the action happened in';


--
-- Name: COLUMN audit_trails."authType"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails."authType" IS 'How the user signed in (session, pat, oauth), or scim for the Identity Provider. Null when Argos acted';


--
-- Name: COLUMN audit_trails.source; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails.source IS 'Client the request came through (cli, mcp), null for the web app or a direct API call';


--
-- Name: COLUMN audit_trails.agent; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.audit_trails.agent IS 'Coding agent that acted on the user''s behalf, an id from src/agent/registry.ts';


--
-- Name: audit_trails_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.audit_trails_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.audit_trails_id_seq OWNER TO postgres;

--
-- Name: audit_trails_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.audit_trails_id_seq OWNED BY public.audit_trails.id;


--
-- Name: automation_action_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.automation_action_runs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "jobStatus" character varying(255) NOT NULL,
    conclusion character varying(255),
    "failureReason" text,
    "automationRunId" bigint NOT NULL,
    action character varying(255) NOT NULL,
    "actionPayload" jsonb NOT NULL,
    "processedAt" timestamp with time zone,
    "completedAt" timestamp with time zone,
    "stepId" text,
    CONSTRAINT automation_action_runs_conclusion_requires_completed_status CHECK (((conclusion IS NULL) OR (("jobStatus")::text = 'complete'::text)))
);


ALTER TABLE public.automation_action_runs OWNER TO postgres;

--
-- Name: automation_action_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.automation_action_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.automation_action_runs_id_seq OWNER TO postgres;

--
-- Name: automation_action_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.automation_action_runs_id_seq OWNED BY public.automation_action_runs.id;


--
-- Name: automation_email_subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.automation_email_subscriptions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    email character varying(255) NOT NULL,
    secret text NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "subscribedAt" timestamp with time zone,
    "unsubscribedAt" timestamp with time zone,
    "confirmationSentAt" timestamp with time zone
);


ALTER TABLE public.automation_email_subscriptions OWNER TO postgres;

--
-- Name: automation_email_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.automation_email_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.automation_email_subscriptions_id_seq OWNER TO postgres;

--
-- Name: automation_email_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.automation_email_subscriptions_id_seq OWNED BY public.automation_email_subscriptions.id;


--
-- Name: automation_rules; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.automation_rules (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    active boolean DEFAULT true NOT NULL,
    name character varying(255) NOT NULL,
    "projectId" bigint NOT NULL,
    graph jsonb NOT NULL,
    "nextScheduledAt" timestamp with time zone,
    "deletedAt" timestamp with time zone,
    CONSTRAINT automation_rules_deleted_inactive_check CHECK ((("deletedAt" IS NULL) OR (active = false)))
);


ALTER TABLE public.automation_rules OWNER TO postgres;

--
-- Name: automation_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.automation_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.automation_rules_id_seq OWNER TO postgres;

--
-- Name: automation_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.automation_rules_id_seq OWNED BY public.automation_rules.id;


--
-- Name: automation_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.automation_runs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "automationRuleId" bigint NOT NULL,
    event character varying(255) NOT NULL,
    "buildId" bigint,
    "buildReviewId" bigint,
    "visitedNodeIds" jsonb,
    "projectEventId" bigint,
    "testResolutionId" bigint,
    "waitStepId" character varying(64),
    "waitUntil" timestamp with time zone,
    "cancelReason" text,
    summary jsonb,
    CONSTRAINT "automation_runs_cancelReason_check" CHECK (("cancelReason" = ANY (ARRAY['replaced'::text, 'ruleDeactivated'::text, 'stepRemoved'::text, 'sourceGone'::text])))
);


ALTER TABLE public.automation_runs OWNER TO postgres;

--
-- Name: automation_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.automation_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.automation_runs_id_seq OWNER TO postgres;

--
-- Name: automation_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.automation_runs_id_seq OWNED BY public.automation_runs.id;


--
-- Name: billable_test_run_usage; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.billable_test_run_usage (
    "testRunId" bigint NOT NULL,
    "projectId" bigint NOT NULL,
    suite character varying(255),
    "ranAt" timestamp with time zone NOT NULL,
    "testDurationMs" bigint NOT NULL,
    "countedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.billable_test_run_usage OWNER TO postgres;

--
-- Name: build_merge_queue_gh_pull_requests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_merge_queue_gh_pull_requests (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "buildId" bigint NOT NULL,
    "githubPullRequestId" bigint NOT NULL
);


ALTER TABLE public.build_merge_queue_gh_pull_requests OWNER TO postgres;

--
-- Name: build_merge_queue_gh_pull_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.build_merge_queue_gh_pull_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.build_merge_queue_gh_pull_requests_id_seq OWNER TO postgres;

--
-- Name: build_merge_queue_gh_pull_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.build_merge_queue_gh_pull_requests_id_seq OWNED BY public.build_merge_queue_gh_pull_requests.id;


--
-- Name: build_notification_subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_notification_subscriptions (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "buildId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    "subscribedAt" timestamp with time zone,
    "unsubscribedAt" timestamp with time zone
);


ALTER TABLE public.build_notification_subscriptions OWNER TO postgres;

--
-- Name: build_notifications; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_notifications (
    id bigint NOT NULL,
    type public.build_notifications_type NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "buildId" bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);


ALTER TABLE public.build_notifications OWNER TO postgres;

--
-- Name: build_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.build_notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.build_notifications_id_seq OWNER TO postgres;

--
-- Name: build_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.build_notifications_id_seq OWNED BY public.build_notifications.id;


--
-- Name: build_requested_reviewers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_requested_reviewers (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "buildId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    "requestedById" bigint
);


ALTER TABLE public.build_requested_reviewers OWNER TO postgres;

--
-- Name: build_reviews; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_reviews (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint,
    "buildId" bigint NOT NULL,
    state text NOT NULL,
    "dismissedAt" timestamp with time zone,
    "dismissedById" bigint,
    automatic boolean DEFAULT false NOT NULL,
    agent character varying(255),
    CONSTRAINT build_reviews_dismissed_together CHECK ((("dismissedAt" IS NULL) = ("dismissedById" IS NULL))),
    CONSTRAINT build_reviews_state_check CHECK ((state = ANY (ARRAY['approved'::text, 'rejected'::text, 'commented'::text, 'pending'::text])))
);


ALTER TABLE public.build_reviews OWNER TO postgres;

--
-- Name: build_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.build_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.build_reviews_id_seq OWNER TO postgres;

--
-- Name: build_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.build_reviews_id_seq OWNED BY public.build_reviews.id;


--
-- Name: build_shards; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.build_shards (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "buildId" bigint NOT NULL,
    index integer,
    nonce character varying(255),
    metadata jsonb
);


ALTER TABLE public.build_shards OWNER TO postgres;

--
-- Name: build_shards_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.build_shards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.build_shards_id_seq OWNER TO postgres;

--
-- Name: build_shards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.build_shards_id_seq OWNED BY public.build_shards.id;


--
-- Name: builds; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.builds (
    id bigint NOT NULL,
    "baseScreenshotBucketId" bigint,
    "compareScreenshotBucketId" bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    number integer NOT NULL,
    "jobStatus" public.job_status,
    "externalId" character varying(255),
    "batchCount" integer,
    name character varying(255) DEFAULT 'default'::character varying NOT NULL,
    type text,
    "totalBatch" integer,
    "prNumber" integer,
    "projectId" bigint NOT NULL,
    "baseCommit" character varying(255),
    "baseBranch" character varying(255),
    "githubPullRequestId" bigint,
    "prHeadCommit" character varying(255),
    mode text DEFAULT 'ci'::text NOT NULL,
    "ciProvider" character varying(255),
    "argosSdk" character varying(255),
    "runId" character varying(255),
    "runAttempt" integer,
    partial boolean DEFAULT false NOT NULL,
    metadata jsonb,
    "baseBranchResolvedFrom" text,
    "parentCommits" jsonb,
    conclusion text,
    stats jsonb,
    "finalizedAt" timestamp with time zone,
    "concludedAt" timestamp with time zone,
    "mergeQueue" boolean DEFAULT false NOT NULL,
    subset boolean DEFAULT false NOT NULL,
    "originPullRequestId" bigint,
    "authSource" text,
    "abortReason" text,
    CONSTRAINT "builds_abortReason_check" CHECK (("abortReason" = ANY (ARRAY['no-plan'::text, 'out-of-capacity'::text, 'spend-limit'::text]))),
    CONSTRAINT "builds_authSource_check" CHECK (("authSource" = ANY (ARRAY['project-token'::text, 'github-actions-oidc'::text, 'github-actions-tokenless'::text]))),
    CONSTRAINT "builds_baseBranchResolvedFrom_check" CHECK (("baseBranchResolvedFrom" = ANY (ARRAY['user'::text, 'pull-request'::text, 'project'::text]))),
    CONSTRAINT builds_conclusion_check CHECK ((conclusion = ANY (ARRAY['no-changes'::text, 'changes-detected'::text]))),
    CONSTRAINT builds_mode_check CHECK ((mode = ANY (ARRAY['ci'::text, 'monitoring'::text]))),
    CONSTRAINT builds_type_check CHECK ((type = ANY (ARRAY['reference'::text, 'check'::text, 'orphan'::text, 'skipped'::text])))
);


ALTER TABLE public.builds OWNER TO postgres;

--
-- Name: builds_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.builds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.builds_id_seq OWNER TO postgres;

--
-- Name: builds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.builds_id_seq OWNED BY public.builds.id;


--
-- Name: change_explanation_diffs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.change_explanation_diffs (
    "changeExplanationId" bigint NOT NULL,
    "screenshotDiffId" bigint NOT NULL
);


ALTER TABLE public.change_explanation_diffs OWNER TO postgres;

--
-- Name: change_explanations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.change_explanations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "buildId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    agent character varying(255),
    verdict text NOT NULL,
    reason text NOT NULL,
    CONSTRAINT change_explanations_verdict_check CHECK ((verdict = ANY (ARRAY['expected'::text, 'unexpected'::text, 'unsure'::text])))
);


ALTER TABLE public.change_explanations OWNER TO postgres;

--
-- Name: change_explanations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.change_explanations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.change_explanations_id_seq OWNER TO postgres;

--
-- Name: change_explanations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.change_explanations_id_seq OWNED BY public.change_explanations.id;


--
-- Name: closed_accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.closed_accounts (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "accountId" bigint NOT NULL,
    "userId" bigint,
    "ownerIds" jsonb,
    reason text NOT NULL,
    name character varying(255),
    emails jsonb NOT NULL,
    logins jsonb,
    CONSTRAINT closed_accounts_reason_check CHECK ((reason = ANY (ARRAY['requested'::text, 'inactive'::text]))),
    CONSTRAINT closed_accounts_user_or_team CHECK ((num_nonnulls("userId", "ownerIds") = 1))
);


ALTER TABLE public.closed_accounts OWNER TO postgres;

--
-- Name: closed_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.closed_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.closed_accounts_id_seq OWNER TO postgres;

--
-- Name: closed_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.closed_accounts_id_seq OWNED BY public.closed_accounts.id;


--
-- Name: comment_mentions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.comment_mentions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "commentId" bigint NOT NULL,
    type character varying(255) NOT NULL,
    "mentionedUserId" bigint,
    "mentionedBuildId" bigint,
    "mentionedTestId" bigint,
    "mentionedScreenshotDiffId" bigint,
    CONSTRAINT comment_mentions_single_target CHECK ((((((
CASE
    WHEN ("mentionedUserId" IS NOT NULL) THEN 1
    ELSE 0
END +
CASE
    WHEN ("mentionedBuildId" IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN ("mentionedTestId" IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN ("mentionedScreenshotDiffId" IS NOT NULL) THEN 1
    ELSE 0
END) = 1) AND (((type)::text = 'user'::text) = ("mentionedUserId" IS NOT NULL)) AND (((type)::text = 'build'::text) = ("mentionedBuildId" IS NOT NULL)) AND (((type)::text = 'test'::text) = ("mentionedTestId" IS NOT NULL)) AND (((type)::text = 'screenshotDiff'::text) = ("mentionedScreenshotDiffId" IS NOT NULL))))
);


ALTER TABLE public.comment_mentions OWNER TO postgres;

--
-- Name: comment_mentions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.comment_mentions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.comment_mentions_id_seq OWNER TO postgres;

--
-- Name: comment_mentions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.comment_mentions_id_seq OWNED BY public.comment_mentions.id;


--
-- Name: comment_notifications_subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.comment_notifications_subscriptions (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "commentId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    "subscribedAt" timestamp with time zone,
    "unsubscribedAt" timestamp with time zone
);


ALTER TABLE public.comment_notifications_subscriptions OWNER TO postgres;

--
-- Name: comment_reactions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.comment_reactions (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "commentId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    emoji character varying(255) NOT NULL
);


ALTER TABLE public.comment_reactions OWNER TO postgres;

--
-- Name: comments; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.comments (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userId" bigint NOT NULL,
    "buildId" bigint,
    "buildReviewId" bigint,
    "threadId" bigint,
    content jsonb NOT NULL,
    "editedAt" timestamp with time zone,
    "deletedAt" timestamp with time zone,
    "resolvedAt" timestamp with time zone,
    "screenshotDiffId" bigint,
    anchor jsonb,
    "testId" bigint,
    "mediaId" bigint,
    "mediaVersionId" bigint,
    agent character varying(255),
    CONSTRAINT comments_anchor_requires_target CHECK (((anchor IS NULL) OR ("screenshotDiffId" IS NOT NULL) OR ("mediaId" IS NOT NULL))),
    CONSTRAINT comments_media_target_scope CHECK ((("mediaId" IS NULL) OR (("buildReviewId" IS NULL) AND ("screenshotDiffId" IS NULL)))),
    CONSTRAINT comments_media_version_requires_media CHECK ((("mediaVersionId" IS NULL) OR ("mediaId" IS NOT NULL))),
    CONSTRAINT comments_target_xor CHECK ((num_nonnulls("buildId", "testId", "mediaId") = 1)),
    CONSTRAINT comments_test_target_scope CHECK ((("testId" IS NULL) OR (("buildReviewId" IS NULL) AND ("screenshotDiffId" IS NULL))))
);


ALTER TABLE public.comments OWNER TO postgres;

--
-- Name: comments_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.comments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.comments_id_seq OWNER TO postgres;

--
-- Name: comments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.comments_id_seq OWNED BY public.comments.id;


--
-- Name: commits; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.commits (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    sha character varying(64) NOT NULL,
    title character varying(255),
    "authorName" character varying(255),
    source text NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "authorEmail" character varying(255),
    CONSTRAINT commits_source_check CHECK ((source = ANY (ARRAY['cli'::text, 'github'::text, 'gitlab'::text])))
);


ALTER TABLE public.commits OWNER TO postgres;

--
-- Name: commits_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.commits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.commits_id_seq OWNER TO postgres;

--
-- Name: commits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.commits_id_seq OWNED BY public.commits.id;


--
-- Name: deployment_aliases; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.deployment_aliases (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "deploymentId" bigint NOT NULL,
    alias character varying(255) NOT NULL,
    type character varying(255) NOT NULL
);


ALTER TABLE public.deployment_aliases OWNER TO postgres;

--
-- Name: deployment_aliases_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.deployment_aliases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.deployment_aliases_id_seq OWNER TO postgres;

--
-- Name: deployment_aliases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.deployment_aliases_id_seq OWNED BY public.deployment_aliases.id;


--
-- Name: deployment_notifications; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.deployment_notifications (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "deploymentId" bigint NOT NULL,
    type text NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    CONSTRAINT deployment_notifications_type_check CHECK ((type = ANY (ARRAY['progress'::text, 'success'::text])))
);


ALTER TABLE public.deployment_notifications OWNER TO postgres;

--
-- Name: deployment_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.deployment_notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.deployment_notifications_id_seq OWNER TO postgres;

--
-- Name: deployment_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.deployment_notifications_id_seq OWNED BY public.deployment_notifications.id;


--
-- Name: deployments; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.deployments (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    environment text NOT NULL,
    branch character varying(255) NOT NULL,
    "commitSha" character varying(255) NOT NULL,
    slug character varying(255),
    "githubPullRequestId" bigint,
    "prHeadCommit" character varying(255),
    "authSource" text,
    "githubDeploymentId" bigint,
    "externalUrl" text,
    "storybookManifest" boolean DEFAULT false NOT NULL,
    CONSTRAINT "deployments_authSource_check" CHECK (("authSource" = ANY (ARRAY['project-token'::text, 'github-actions-oidc'::text, 'github-actions-tokenless'::text]))),
    CONSTRAINT deployments_environment_check CHECK ((environment = ANY (ARRAY['preview'::text, 'production'::text]))),
    CONSTRAINT "deployments_slug_externalUrl_check" CHECK (((slug IS NULL) <> ("externalUrl" IS NULL))),
    CONSTRAINT deployments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'error'::text])))
);


ALTER TABLE public.deployments OWNER TO postgres;

--
-- Name: deployments_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.deployments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.deployments_id_seq OWNER TO postgres;

--
-- Name: deployments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.deployments_id_seq OWNED BY public.deployments.id;


--
-- Name: discord_webhooks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.discord_webhooks (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "accountId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    url text NOT NULL,
    "connectedAt" timestamp with time zone NOT NULL
);


ALTER TABLE public.discord_webhooks OWNER TO postgres;

--
-- Name: discord_webhooks_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.discord_webhooks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.discord_webhooks_id_seq OWNER TO postgres;

--
-- Name: discord_webhooks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.discord_webhooks_id_seq OWNED BY public.discord_webhooks.id;


--
-- Name: files; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.files (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    key character varying(255) NOT NULL,
    width integer,
    height integer,
    type text NOT NULL,
    "contentType" character varying(255),
    fingerprint character varying(80),
    CONSTRAINT files_type_check CHECK ((type = ANY (ARRAY['screenshot'::text, 'screenshotDiff'::text, 'playwrightTrace'::text])))
);


ALTER TABLE public.files OWNER TO postgres;

--
-- Name: files_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.files_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.files_id_seq OWNER TO postgres;

--
-- Name: files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.files_id_seq OWNED BY public.files.id;


--
-- Name: github_account_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_account_members (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "githubAccountId" bigint NOT NULL,
    "githubMemberId" bigint NOT NULL
);


ALTER TABLE public.github_account_members OWNER TO postgres;

--
-- Name: github_account_members_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_account_members_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_account_members_id_seq OWNER TO postgres;

--
-- Name: github_account_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_account_members_id_seq OWNED BY public.github_account_members.id;


--
-- Name: github_accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_accounts (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255),
    email character varying(255),
    login character varying(255) NOT NULL,
    "githubId" integer NOT NULL,
    type text NOT NULL,
    "accessToken" text,
    scope character varying(255),
    "lastLoggedAt" timestamp with time zone,
    emails jsonb,
    CONSTRAINT github_accounts_type_check CHECK ((type = ANY (ARRAY['user'::text, 'organization'::text, 'bot'::text])))
);


ALTER TABLE public.github_accounts OWNER TO postgres;

--
-- Name: github_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_accounts_id_seq OWNER TO postgres;

--
-- Name: github_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_accounts_id_seq OWNED BY public.github_accounts.id;


--
-- Name: github_installations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_installations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "githubId" integer NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    "githubToken" text,
    "githubTokenExpiresAt" timestamp with time zone,
    app text DEFAULT 'main'::text NOT NULL,
    proxy boolean DEFAULT false NOT NULL,
    "ipAllowListBlockedAt" timestamp with time zone,
    CONSTRAINT github_installations_app_check CHECK ((app = ANY (ARRAY['main'::text, 'light'::text])))
);


ALTER TABLE public.github_installations OWNER TO postgres;

--
-- Name: github_installations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_installations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_installations_id_seq OWNER TO postgres;

--
-- Name: github_installations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_installations_id_seq OWNED BY public.github_installations.id;


--
-- Name: github_pull_requests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_pull_requests (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "commentDeleted" boolean DEFAULT false NOT NULL,
    "commentId" bigint,
    "githubRepositoryId" bigint NOT NULL,
    number integer NOT NULL,
    "jobStatus" character varying(255) NOT NULL,
    title character varying(255),
    "baseRef" character varying(255),
    "baseSha" character varying(255),
    state text,
    date timestamp with time zone,
    "closedAt" timestamp with time zone,
    "mergedAt" timestamp with time zone,
    "creatorId" bigint,
    merged boolean,
    draft boolean,
    "mediaCommentId" character varying(255),
    "mediaCommentDeleted" boolean DEFAULT false NOT NULL,
    "headRef" character varying(255),
    "headFromFork" boolean,
    CONSTRAINT github_pull_requests_state_check CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))
);


ALTER TABLE public.github_pull_requests OWNER TO postgres;

--
-- Name: github_pull_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_pull_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_pull_requests_id_seq OWNER TO postgres;

--
-- Name: github_pull_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_pull_requests_id_seq OWNED BY public.github_pull_requests.id;


--
-- Name: github_repositories; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_repositories (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    private boolean NOT NULL,
    "defaultBranch" character varying(255) NOT NULL,
    "githubId" integer NOT NULL,
    "githubAccountId" bigint NOT NULL
);


ALTER TABLE public.github_repositories OWNER TO postgres;

--
-- Name: github_repositories_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_repositories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_repositories_id_seq OWNER TO postgres;

--
-- Name: github_repositories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_repositories_id_seq OWNED BY public.github_repositories.id;


--
-- Name: github_repository_installations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_repository_installations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "githubRepositoryId" bigint NOT NULL,
    "githubInstallationId" bigint NOT NULL
);


ALTER TABLE public.github_repository_installations OWNER TO postgres;

--
-- Name: github_repository_installations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_repository_installations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_repository_installations_id_seq OWNER TO postgres;

--
-- Name: github_repository_installations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_repository_installations_id_seq OWNED BY public.github_repository_installations.id;


--
-- Name: github_synchronizations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.github_synchronizations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "githubInstallationId" bigint NOT NULL
);


ALTER TABLE public.github_synchronizations OWNER TO postgres;

--
-- Name: github_synchronizations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.github_synchronizations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.github_synchronizations_id_seq OWNER TO postgres;

--
-- Name: github_synchronizations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.github_synchronizations_id_seq OWNED BY public.github_synchronizations.id;


--
-- Name: gitlab_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.gitlab_projects (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    path character varying(255) NOT NULL,
    "pathWithNamespace" character varying(255) NOT NULL,
    visibility text NOT NULL,
    "defaultBranch" character varying(255) NOT NULL,
    "gitlabId" integer NOT NULL,
    "baseUrl" character varying(255) NOT NULL,
    "webUrl" text,
    CONSTRAINT gitlab_projects_visibility_check CHECK ((visibility = ANY (ARRAY['public'::text, 'internal'::text, 'private'::text])))
);


ALTER TABLE public.gitlab_projects OWNER TO postgres;

--
-- Name: gitlab_projects_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.gitlab_projects_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.gitlab_projects_id_seq OWNER TO postgres;

--
-- Name: gitlab_projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.gitlab_projects_id_seq OWNED BY public.gitlab_projects.id;


--
-- Name: gitlab_users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.gitlab_users (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    username character varying(255) NOT NULL,
    "gitlabId" integer NOT NULL,
    "accessToken" text NOT NULL,
    "accessTokenExpiresAt" timestamp with time zone NOT NULL,
    "refreshToken" text NOT NULL,
    "lastLoggedAt" timestamp with time zone,
    "baseUrl" character varying(255) NOT NULL
);


ALTER TABLE public.gitlab_users OWNER TO postgres;

--
-- Name: gitlab_users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.gitlab_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.gitlab_users_id_seq OWNER TO postgres;

--
-- Name: gitlab_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.gitlab_users_id_seq OWNED BY public.gitlab_users.id;


--
-- Name: google_users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.google_users (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "googleId" character varying(255) NOT NULL,
    name character varying(255),
    "primaryEmail" character varying(255),
    emails jsonb,
    "lastLoggedAt" timestamp with time zone,
    "hostedDomain" character varying(255)
);


ALTER TABLE public.google_users OWNER TO postgres;

--
-- Name: google_users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.google_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.google_users_id_seq OWNER TO postgres;

--
-- Name: google_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.google_users_id_seq OWNED BY public.google_users.id;


--
-- Name: ignored_changes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.ignored_changes (
    "projectId" bigint NOT NULL,
    "testId" bigint NOT NULL,
    fingerprint character varying(80) NOT NULL
);


ALTER TABLE public.ignored_changes OWNER TO postgres;

--
-- Name: COLUMN ignored_changes."projectId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.ignored_changes."projectId" IS 'Project to which the file is ignored in. Files are global, so we need to scope by project';


--
-- Name: COLUMN ignored_changes."testId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.ignored_changes."testId" IS 'Test to which the file is ignored in. Files are global, so we need to scope by test';


--
-- Name: COLUMN ignored_changes.fingerprint; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.ignored_changes.fingerprint IS 'Fingerprint of the change to ignore';


--
-- Name: knex_migrations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.knex_migrations (
    id integer NOT NULL,
    name character varying(255),
    batch integer,
    migration_time timestamp with time zone
);


ALTER TABLE public.knex_migrations OWNER TO postgres;

--
-- Name: knex_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.knex_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.knex_migrations_id_seq OWNER TO postgres;

--
-- Name: knex_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.knex_migrations_id_seq OWNED BY public.knex_migrations.id;


--
-- Name: knex_migrations_lock; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.knex_migrations_lock (
    index integer NOT NULL,
    is_locked integer
);


ALTER TABLE public.knex_migrations_lock OWNER TO postgres;

--
-- Name: knex_migrations_lock_index_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.knex_migrations_lock_index_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.knex_migrations_lock_index_seq OWNER TO postgres;

--
-- Name: knex_migrations_lock_index_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.knex_migrations_lock_index_seq OWNED BY public.knex_migrations_lock.index;


--
-- Name: media; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.media (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    "githubPullRequestId" bigint,
    "buildId" bigint,
    "screenshotDiffId" bigint,
    "createdByUserId" bigint,
    name character varying(255) NOT NULL,
    state character varying(255),
    description text,
    visibility character varying(255) DEFAULT 'team'::character varying NOT NULL,
    "shareToken" character varying(255) NOT NULL,
    branch character varying(255),
    CONSTRAINT media_state_check CHECK (((state IS NULL) OR ((state)::text = ANY (ARRAY[('before'::character varying)::text, ('after'::character varying)::text]))))
);


ALTER TABLE public.media OWNER TO postgres;

--
-- Name: media_diffs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.media_diffs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "beforeMediaVersionId" bigint NOT NULL,
    "afterMediaVersionId" bigint NOT NULL,
    "jobStatus" public.job_status DEFAULT 'pending'::public.job_status,
    score numeric(10,5),
    key character varying(255),
    width integer,
    height integer
);


ALTER TABLE public.media_diffs OWNER TO postgres;

--
-- Name: media_diffs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.media_diffs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.media_diffs_id_seq OWNER TO postgres;

--
-- Name: media_diffs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.media_diffs_id_seq OWNED BY public.media_diffs.id;


--
-- Name: media_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.media_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.media_id_seq OWNER TO postgres;

--
-- Name: media_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.media_id_seq OWNED BY public.media.id;


--
-- Name: media_versions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.media_versions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "mediaId" bigint NOT NULL,
    number integer NOT NULL,
    "createdByUserId" bigint,
    key character varying(255) NOT NULL,
    "mimeType" character varying(255) NOT NULL,
    "sizeBytes" bigint NOT NULL,
    width integer,
    height integer,
    "expiresAt" timestamp with time zone,
    "uploadedAt" timestamp with time zone,
    "billedUnits" integer DEFAULT 0 NOT NULL,
    "posterReadyAt" timestamp with time zone
);


ALTER TABLE public.media_versions OWNER TO postgres;

--
-- Name: media_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.media_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.media_versions_id_seq OWNER TO postgres;

--
-- Name: media_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.media_versions_id_seq OWNED BY public.media_versions.id;


--
-- Name: ms_teams_webhooks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.ms_teams_webhooks (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "accountId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    url text NOT NULL,
    "connectedAt" timestamp with time zone NOT NULL
);


ALTER TABLE public.ms_teams_webhooks OWNER TO postgres;

--
-- Name: ms_teams_webhooks_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.ms_teams_webhooks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.ms_teams_webhooks_id_seq OWNER TO postgres;

--
-- Name: ms_teams_webhooks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.ms_teams_webhooks_id_seq OWNED BY public.ms_teams_webhooks.id;


--
-- Name: notification_messages; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.notification_messages (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "userId" bigint NOT NULL,
    "workflowId" bigint NOT NULL,
    channel character varying(255) NOT NULL,
    "sentAt" timestamp with time zone,
    "deliveredAt" timestamp with time zone,
    "linkClickedAt" timestamp with time zone,
    "externalId" character varying(255)
);


ALTER TABLE public.notification_messages OWNER TO postgres;

--
-- Name: notification_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.notification_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.notification_messages_id_seq OWNER TO postgres;

--
-- Name: notification_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.notification_messages_id_seq OWNED BY public.notification_messages.id;


--
-- Name: notification_workflow_recipients; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.notification_workflow_recipients (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint NOT NULL,
    "workflowId" bigint NOT NULL
);


ALTER TABLE public.notification_workflow_recipients OWNER TO postgres;

--
-- Name: notification_workflow_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.notification_workflow_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.notification_workflow_recipients_id_seq OWNER TO postgres;

--
-- Name: notification_workflow_recipients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.notification_workflow_recipients_id_seq OWNED BY public.notification_workflow_recipients.id;


--
-- Name: notification_workflows; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.notification_workflows (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    type character varying(255) NOT NULL,
    data jsonb NOT NULL
);


ALTER TABLE public.notification_workflows OWNER TO postgres;

--
-- Name: notification_workflows_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.notification_workflows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.notification_workflows_id_seq OWNER TO postgres;

--
-- Name: notification_workflows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.notification_workflows_id_seq OWNED BY public.notification_workflows.id;


--
-- Name: oauth_access_tokens; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.oauth_access_tokens (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "oauthGrantId" bigint NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    scopes jsonb NOT NULL,
    resource character varying(255),
    "expiresAt" timestamp with time zone NOT NULL,
    "lastUsedAt" timestamp with time zone,
    "revokedAt" timestamp with time zone
);


ALTER TABLE public.oauth_access_tokens OWNER TO postgres;

--
-- Name: oauth_access_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.oauth_access_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oauth_access_tokens_id_seq OWNER TO postgres;

--
-- Name: oauth_access_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.oauth_access_tokens_id_seq OWNED BY public.oauth_access_tokens.id;


--
-- Name: oauth_clients; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.oauth_clients (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "clientId" character varying(255) NOT NULL,
    "clientSecretHash" character varying(64),
    "clientName" character varying(255) NOT NULL,
    "clientUri" character varying(255),
    "logoUri" character varying(255),
    "redirectUris" jsonb NOT NULL,
    "grantTypes" jsonb NOT NULL,
    "responseTypes" jsonb NOT NULL,
    scope text,
    "tokenEndpointAuthMethod" character varying(255) DEFAULT 'none'::character varying NOT NULL,
    "softwareId" character varying(255),
    "isFirstParty" boolean DEFAULT false NOT NULL,
    "knownAppId" character varying(255),
    verified boolean DEFAULT false NOT NULL,
    "createdByUserId" bigint,
    "registrationAccessTokenHash" character varying(64),
    "metadataExpiresAt" timestamp with time zone
);


ALTER TABLE public.oauth_clients OWNER TO postgres;

--
-- Name: oauth_clients_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.oauth_clients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oauth_clients_id_seq OWNER TO postgres;

--
-- Name: oauth_clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.oauth_clients_id_seq OWNED BY public.oauth_clients.id;


--
-- Name: oauth_grant_accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.oauth_grant_accounts (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "oauthGrantId" bigint NOT NULL,
    "accountId" bigint NOT NULL,
    "authMethod" text,
    CONSTRAINT "oauth_grant_accounts_authMethod_check" CHECK (("authMethod" = ANY (ARRAY['email'::text, 'google'::text, 'github'::text, 'gitlab'::text, 'saml'::text, 'passkey'::text])))
);


ALTER TABLE public.oauth_grant_accounts OWNER TO postgres;

--
-- Name: oauth_grant_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.oauth_grant_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oauth_grant_accounts_id_seq OWNER TO postgres;

--
-- Name: oauth_grant_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.oauth_grant_accounts_id_seq OWNED BY public.oauth_grant_accounts.id;


--
-- Name: oauth_grants; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.oauth_grants (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userId" bigint NOT NULL,
    "oauthClientId" bigint NOT NULL,
    scopes jsonb NOT NULL,
    "lastUsedAt" timestamp with time zone,
    "revokedAt" timestamp with time zone
);


ALTER TABLE public.oauth_grants OWNER TO postgres;

--
-- Name: oauth_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.oauth_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oauth_grants_id_seq OWNER TO postgres;

--
-- Name: oauth_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.oauth_grants_id_seq OWNED BY public.oauth_grants.id;


--
-- Name: oauth_refresh_tokens; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.oauth_refresh_tokens (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "oauthGrantId" bigint NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    scopes jsonb NOT NULL,
    resource character varying(255),
    "expiresAt" timestamp with time zone NOT NULL,
    "revokedAt" timestamp with time zone,
    "replacedByTokenId" bigint
);


ALTER TABLE public.oauth_refresh_tokens OWNER TO postgres;

--
-- Name: oauth_refresh_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.oauth_refresh_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oauth_refresh_tokens_id_seq OWNER TO postgres;

--
-- Name: oauth_refresh_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.oauth_refresh_tokens_id_seq OWNED BY public.oauth_refresh_tokens.id;


--
-- Name: origin_installations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.origin_installations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "originId" character varying(255) NOT NULL,
    "targetSlug" character varying(255) NOT NULL,
    "targetId" character varying(255) NOT NULL,
    "repoSelectionMode" text DEFAULT 'all'::text NOT NULL,
    scopes jsonb DEFAULT '[]'::jsonb NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    token text,
    "tokenExpiresAt" timestamp with time zone,
    CONSTRAINT "origin_installations_repoSelectionMode_check" CHECK (("repoSelectionMode" = ANY (ARRAY['all'::text, 'selected'::text])))
);


ALTER TABLE public.origin_installations OWNER TO postgres;

--
-- Name: origin_installations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.origin_installations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.origin_installations_id_seq OWNER TO postgres;

--
-- Name: origin_installations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.origin_installations_id_seq OWNED BY public.origin_installations.id;


--
-- Name: origin_pull_requests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.origin_pull_requests (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "jobStatus" character varying(255) NOT NULL,
    "originRepositoryId" bigint NOT NULL,
    number integer NOT NULL,
    "originId" character varying(255),
    title character varying(255),
    "headRef" character varying(255),
    "baseRef" character varying(255),
    "baseSha" character varying(255),
    state text,
    date timestamp with time zone,
    "closedAt" timestamp with time zone,
    "mergedAt" timestamp with time zone,
    merged boolean,
    draft boolean,
    "commentId" character varying(255),
    "commentDeleted" boolean DEFAULT false NOT NULL,
    "mediaCommentId" character varying(255),
    "mediaCommentDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT origin_pull_requests_state_check CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))
);


ALTER TABLE public.origin_pull_requests OWNER TO postgres;

--
-- Name: origin_pull_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.origin_pull_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.origin_pull_requests_id_seq OWNER TO postgres;

--
-- Name: origin_pull_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.origin_pull_requests_id_seq OWNED BY public.origin_pull_requests.id;


--
-- Name: origin_repositories; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.origin_repositories (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "originId" character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    "ownerSlug" character varying(255) NOT NULL,
    "ownerId" character varying(255) NOT NULL,
    "defaultBranch" character varying(255) NOT NULL,
    "originInstallationId" bigint
);


ALTER TABLE public.origin_repositories OWNER TO postgres;

--
-- Name: origin_repositories_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.origin_repositories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.origin_repositories_id_seq OWNER TO postgres;

--
-- Name: origin_repositories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.origin_repositories_id_seq OWNED BY public.origin_repositories.id;


--
-- Name: plans; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.plans (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    "includedScreenshots" integer NOT NULL,
    "githubPlanId" integer,
    "stripeProductId" character varying(255),
    "usageBased" boolean NOT NULL,
    "githubSsoIncluded" boolean DEFAULT false NOT NULL,
    "fineGrainedAccessControlIncluded" boolean DEFAULT false NOT NULL,
    "interval" text DEFAULT 'month'::text NOT NULL,
    "samlIncluded" boolean DEFAULT false NOT NULL,
    "githubMonthlyPriceCents" integer,
    "customDomainsIncluded" boolean DEFAULT false NOT NULL,
    "staticIpIncluded" boolean DEFAULT false NOT NULL,
    "includedTestMinutes" integer,
    CONSTRAINT plans_interval_check CHECK (("interval" = ANY (ARRAY['month'::text, 'year'::text])))
);


ALTER TABLE public.plans OWNER TO postgres;

--
-- Name: plans_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.plans_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.plans_id_seq OWNER TO postgres;

--
-- Name: plans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.plans_id_seq OWNED BY public.plans.id;


--
-- Name: project_domains; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.project_domains (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    domain character varying(255) NOT NULL,
    environment text NOT NULL,
    branch character varying(255),
    "projectId" bigint NOT NULL,
    internal boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "cloudfrontTenantId" text,
    "routingEndpoint" text,
    "statusReason" text,
    "activatedAt" timestamp with time zone,
    "lastCheckedAt" timestamp with time zone,
    CONSTRAINT project_domains_environment_check CHECK ((environment = ANY (ARRAY['preview'::text, 'production'::text]))),
    CONSTRAINT project_domains_internal_status_check CHECK (((internal = false) OR ((status = 'active'::text) AND ("cloudfrontTenantId" IS NULL)))),
    CONSTRAINT project_domains_preview_branch_check CHECK ((((environment = 'preview'::text) AND (branch IS NOT NULL)) OR (environment = 'production'::text))),
    CONSTRAINT project_domains_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'failed'::text])))
);


ALTER TABLE public.project_domains OWNER TO postgres;

--
-- Name: project_domains_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.project_domains_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.project_domains_id_seq OWNER TO postgres;

--
-- Name: project_domains_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.project_domains_id_seq OWNED BY public.project_domains.id;


--
-- Name: project_events; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.project_events (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    data json NOT NULL
);


ALTER TABLE public.project_events OWNER TO postgres;

--
-- Name: project_events_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.project_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.project_events_id_seq OWNER TO postgres;

--
-- Name: project_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.project_events_id_seq OWNED BY public.project_events.id;


--
-- Name: project_token_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.project_token_projects (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectTokenId" bigint NOT NULL,
    "projectId" bigint NOT NULL
);


ALTER TABLE public.project_token_projects OWNER TO postgres;

--
-- Name: project_token_projects_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.project_token_projects_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.project_token_projects_id_seq OWNER TO postgres;

--
-- Name: project_token_projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.project_token_projects_id_seq OWNED BY public.project_token_projects.id;


--
-- Name: project_tokens; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.project_tokens (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "accountId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    token character varying(64) NOT NULL,
    permissions jsonb NOT NULL,
    "expireAt" timestamp with time zone,
    "lastUsedAt" timestamp with time zone,
    "createdById" bigint,
    "expiryWarnedAt" timestamp with time zone,
    "exposedAt" timestamp with time zone,
    "exposureUrl" text,
    CONSTRAINT project_tokens_exposure_check CHECK ((("exposedAt" IS NULL) = ("exposureUrl" IS NULL)))
);


ALTER TABLE public.project_tokens OWNER TO postgres;

--
-- Name: project_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.project_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.project_tokens_id_seq OWNER TO postgres;

--
-- Name: project_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.project_tokens_id_seq OWNED BY public.project_tokens.id;


--
-- Name: project_users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.project_users (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint NOT NULL,
    "projectId" bigint NOT NULL,
    "userLevel" text NOT NULL,
    CONSTRAINT "project_users_userLevel_check" CHECK (("userLevel" = ANY (ARRAY['admin'::text, 'reviewer'::text, 'viewer'::text])))
);


ALTER TABLE public.project_users OWNER TO postgres;

--
-- Name: project_users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.project_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.project_users_id_seq OWNER TO postgres;

--
-- Name: project_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.project_users_id_seq OWNED BY public.project_users.id;


--
-- Name: projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.projects (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    private boolean,
    "defaultBaseBranch" character varying(255),
    "accountId" bigint NOT NULL,
    "githubRepositoryId" bigint,
    "prCommentEnabled" boolean DEFAULT true NOT NULL,
    "gitlabProjectId" bigint,
    "summaryCheck" text DEFAULT 'auto'::text NOT NULL,
    "autoApprovedBranchGlob" character varying(255),
    "defaultUserLevel" text,
    "deploymentProdBranchGlob" character varying(255),
    "deploymentEnabled" boolean DEFAULT true NOT NULL,
    "deploymentAuth" text DEFAULT 'domain-private'::text NOT NULL,
    "githubActionsOidcEnabled" boolean DEFAULT false NOT NULL,
    "tokenlessAuthEnabled" boolean DEFAULT false NOT NULL,
    "autoIgnore" jsonb,
    "ignoreConfig" jsonb,
    "buildNumber" integer DEFAULT 0 NOT NULL,
    "originRepositoryId" bigint,
    "deletedAt" timestamp with time zone,
    "awaitingReviewStatus" text DEFAULT 'failure'::text NOT NULL,
    "autoApprovalEnabled" boolean DEFAULT true NOT NULL,
    "githubDeploymentEnabled" boolean DEFAULT true NOT NULL,
    "diffConfig" jsonb,
    "purgedAt" timestamp with time zone,
    CONSTRAINT "projects_awaitingReviewStatus_check" CHECK (("awaitingReviewStatus" = ANY (ARRAY['failure'::text, 'pending'::text]))),
    CONSTRAINT "projects_defaultUserLevel_check" CHECK (("defaultUserLevel" = ANY (ARRAY['admin'::text, 'reviewer'::text, 'viewer'::text]))),
    CONSTRAINT "projects_deploymentAuth_check" CHECK (("deploymentAuth" = ANY (ARRAY['public'::text, 'domain-private'::text, 'private'::text]))),
    CONSTRAINT "projects_summaryCheck_check" CHECK (("summaryCheck" = ANY (ARRAY['always'::text, 'auto'::text, 'never'::text])))
);


ALTER TABLE public.projects OWNER TO postgres;

--
-- Name: projects_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.projects_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.projects_id_seq OWNER TO postgres;

--
-- Name: projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.projects_id_seq OWNED BY public.projects.id;


--
-- Name: screenshot_buckets; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.screenshot_buckets (
    id bigint NOT NULL,
    name character varying(255),
    commit character varying(255),
    branch character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    complete boolean DEFAULT false NOT NULL,
    "projectId" bigint NOT NULL,
    "screenshotCount" integer,
    mode text DEFAULT 'ci'::text NOT NULL,
    valid boolean NOT NULL,
    "storybookScreenshotCount" integer,
    "completedAt" timestamp with time zone,
    "uploadedScreenshotCount" integer DEFAULT 0 NOT NULL,
    "uploadedStorybookScreenshotCount" integer DEFAULT 0 NOT NULL,
    "lastUploadAt" timestamp with time zone,
    CONSTRAINT chk_complete_true_screenshotcount_not_null CHECK (((complete = false) OR ("screenshotCount" IS NOT NULL))),
    CONSTRAINT chk_complete_true_storybookscreenshotcount_not_null CHECK (((complete = false) OR ("storybookScreenshotCount" IS NOT NULL))),
    CONSTRAINT screenshot_buckets_mode_check CHECK ((mode = ANY (ARRAY['ci'::text, 'monitoring'::text])))
)
WITH (autovacuum_vacuum_insert_scale_factor='0', autovacuum_vacuum_insert_threshold='20000');


ALTER TABLE public.screenshot_buckets OWNER TO postgres;

--
-- Name: COLUMN screenshot_buckets.name; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_buckets.name IS 'Name of the build, null once its project is purged';


--
-- Name: COLUMN screenshot_buckets.commit; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_buckets.commit IS 'Commit of the build, null once its project is purged';


--
-- Name: COLUMN screenshot_buckets.branch; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_buckets.branch IS 'Branch of the build, null once its project is purged';


--
-- Name: screenshot_buckets_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.screenshot_buckets_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.screenshot_buckets_id_seq OWNER TO postgres;

--
-- Name: screenshot_buckets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.screenshot_buckets_id_seq OWNED BY public.screenshot_buckets.id;


--
-- Name: screenshot_diff_reviews; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.screenshot_diff_reviews (
    "buildReviewId" bigint NOT NULL,
    "screenshotDiffId" bigint NOT NULL,
    state text NOT NULL,
    CONSTRAINT screenshot_diff_reviews_state_check CHECK ((state = ANY (ARRAY['approved'::text, 'rejected'::text])))
);


ALTER TABLE public.screenshot_diff_reviews OWNER TO postgres;

--
-- Name: COLUMN screenshot_diff_reviews."buildReviewId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_diff_reviews."buildReviewId" IS 'Build review to which the screenshot diff review is related';


--
-- Name: COLUMN screenshot_diff_reviews."screenshotDiffId"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_diff_reviews."screenshotDiffId" IS 'Screenshot diff to which the review is related';


--
-- Name: COLUMN screenshot_diff_reviews.state; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.screenshot_diff_reviews.state IS 'State of the screenshot diff review';


--
-- Name: screenshot_diffs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.screenshot_diffs (
    id bigint NOT NULL,
    "buildId" bigint NOT NULL,
    "baseScreenshotId" bigint,
    "compareScreenshotId" bigint,
    score numeric(10,5),
    "jobStatus" public.job_status,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "s3Id" character varying(255),
    "fileId" bigint,
    "testId" bigint,
    "group" character varying(255),
    ignored boolean DEFAULT false NOT NULL,
    fingerprint character varying(80),
    "layoutShift" jsonb,
    "diffConfig" jsonb,
    "alignedFileId" bigint,
    "wordChanges" jsonb
);


ALTER TABLE public.screenshot_diffs OWNER TO postgres;

--
-- Name: screenshot_diffs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.screenshot_diffs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.screenshot_diffs_id_seq OWNER TO postgres;

--
-- Name: screenshot_diffs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.screenshot_diffs_id_seq OWNED BY public.screenshot_diffs.id;


--
-- Name: screenshots; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.screenshots (
    id bigint NOT NULL,
    "screenshotBucketId" bigint NOT NULL,
    name character varying(1024) NOT NULL,
    "s3Id" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "fileId" bigint,
    "testId" bigint,
    metadata jsonb,
    "playwrightTraceFileId" bigint,
    "buildShardId" bigint,
    threshold real,
    "baseName" character varying(1024),
    "parentName" character varying(255),
    "baseNames" jsonb,
    "diffConfig" jsonb
);


ALTER TABLE public.screenshots OWNER TO postgres;

--
-- Name: screenshots_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.screenshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.screenshots_id_seq OWNER TO postgres;

--
-- Name: screenshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.screenshots_id_seq OWNED BY public.screenshots.id;


--
-- Name: slack_channels; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.slack_channels (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(255) NOT NULL,
    "slackId" character varying(255) NOT NULL,
    "slackInstallationId" bigint NOT NULL,
    archived boolean DEFAULT false NOT NULL
);


ALTER TABLE public.slack_channels OWNER TO postgres;

--
-- Name: slack_channels_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.slack_channels_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.slack_channels_id_seq OWNER TO postgres;

--
-- Name: slack_channels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.slack_channels_id_seq OWNED BY public.slack_channels.id;


--
-- Name: slack_installations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.slack_installations (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" character varying(255) NOT NULL,
    "teamName" character varying(255) NOT NULL,
    "teamDomain" character varying(255) NOT NULL,
    installation text NOT NULL,
    "connectedAt" timestamp with time zone NOT NULL
);


ALTER TABLE public.slack_installations OWNER TO postgres;

--
-- Name: slack_installations_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.slack_installations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.slack_installations_id_seq OWNER TO postgres;

--
-- Name: slack_installations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.slack_installations_id_seq OWNED BY public.slack_installations.id;


--
-- Name: staff_team_contacts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.staff_team_contacts (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" bigint NOT NULL,
    "userId" bigint NOT NULL
);


ALTER TABLE public.staff_team_contacts OWNER TO postgres;

--
-- Name: staff_team_contacts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.staff_team_contacts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.staff_team_contacts_id_seq OWNER TO postgres;

--
-- Name: staff_team_contacts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.staff_team_contacts_id_seq OWNED BY public.staff_team_contacts.id;


--
-- Name: stripe_invoice_syncs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.stripe_invoice_syncs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "sinceDate" timestamp with time zone NOT NULL,
    "completedAt" timestamp with time zone NOT NULL
);


ALTER TABLE public.stripe_invoice_syncs OWNER TO postgres;

--
-- Name: stripe_invoice_syncs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.stripe_invoice_syncs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.stripe_invoice_syncs_id_seq OWNER TO postgres;

--
-- Name: stripe_invoice_syncs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.stripe_invoice_syncs_id_seq OWNED BY public.stripe_invoice_syncs.id;


--
-- Name: stripe_invoices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.stripe_invoices (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "stripeInvoiceId" character varying(255) NOT NULL,
    "stripeCustomerId" character varying(255) NOT NULL,
    "stripeSubscriptionId" character varying(255),
    "stripeCreatedAt" timestamp with time zone NOT NULL,
    status character varying(255) NOT NULL,
    "billingReason" character varying(255),
    currency character varying(255) NOT NULL,
    total integer NOT NULL,
    "totalExcludingTax" integer,
    "totalTaxesAmount" integer,
    "creditedAmountExcludingTax" integer NOT NULL,
    "periodStart" timestamp with time zone,
    "periodEnd" timestamp with time zone,
    number character varying(255),
    "hostedInvoiceUrl" text,
    "invoicePdfUrl" text,
    "refundedAmount" integer DEFAULT 0 NOT NULL,
    lines jsonb,
    "finalizedAt" timestamp with time zone,
    "eurRate" double precision
);


ALTER TABLE public.stripe_invoices OWNER TO postgres;

--
-- Name: stripe_invoices_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.stripe_invoices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.stripe_invoices_id_seq OWNER TO postgres;

--
-- Name: stripe_invoices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.stripe_invoices_id_seq OWNED BY public.stripe_invoices.id;


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.subscriptions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "planId" integer NOT NULL,
    provider text NOT NULL,
    "stripeSubscriptionId" character varying(255),
    "accountId" bigint NOT NULL,
    "subscriberId" bigint,
    "startDate" timestamp with time zone NOT NULL,
    "endDate" timestamp with time zone,
    "trialEndDate" timestamp with time zone,
    "paymentMethodFilled" boolean NOT NULL,
    status character varying(255) NOT NULL,
    "includedScreenshots" integer,
    "additionalScreenshotPrice" real,
    currency character varying(255),
    "usageUpdatedAt" timestamp with time zone,
    "additionalStorybookScreenshotPrice" real,
    "flatPrice" real,
    "canceledAt" timestamp with time zone,
    "cancellationReason" character varying(255),
    "cancellationFeedback" character varying(255),
    "cancellationComment" text,
    "staffContactedAt" timestamp with time zone,
    "currentPeriodEndDate" timestamp with time zone,
    "includedTestMinutes" integer,
    "additionalTestMinutePrice" real,
    CONSTRAINT check_stripe_fields CHECK (((provider <> 'stripe'::text) OR (("stripeSubscriptionId" IS NOT NULL) AND ("subscriberId" IS NOT NULL)))),
    CONSTRAINT subscriptions_provider_check CHECK ((provider = ANY (ARRAY['stripe'::text, 'github'::text])))
);


ALTER TABLE public.subscriptions OWNER TO postgres;

--
-- Name: subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.subscriptions_id_seq OWNER TO postgres;

--
-- Name: subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.subscriptions_id_seq OWNED BY public.subscriptions.id;


--
-- Name: team_domains; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_domains (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" bigint NOT NULL,
    domain character varying(255) NOT NULL
);


ALTER TABLE public.team_domains OWNER TO postgres;

--
-- Name: team_domains_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_domains_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_domains_id_seq OWNER TO postgres;

--
-- Name: team_domains_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_domains_id_seq OWNED BY public.team_domains.id;


--
-- Name: team_invites; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_invites (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    secret text NOT NULL,
    "teamId" bigint NOT NULL,
    email character varying(255) NOT NULL,
    "userLevel" text NOT NULL,
    "invitedById" bigint NOT NULL,
    CONSTRAINT "team_invites_userLevel_check" CHECK (("userLevel" = ANY (ARRAY['owner'::text, 'billing'::text, 'member'::text, 'contributor'::text])))
);


ALTER TABLE public.team_invites OWNER TO postgres;

--
-- Name: team_outreach; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_outreach (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" bigint NOT NULL,
    "userId" bigint,
    "subscriptionId" bigint,
    type text NOT NULL,
    note text,
    CONSTRAINT team_outreach_cancellation_subscription CHECK (((type <> 'cancellation'::text) OR ("subscriptionId" IS NOT NULL))),
    CONSTRAINT team_outreach_enterprise_subscription CHECK (((type <> ALL (ARRAY['enterprise_offer'::text, 'enterprise_renewal'::text])) OR ("subscriptionId" IS NOT NULL))),
    CONSTRAINT team_outreach_type_check CHECK ((type = ANY (ARRAY['trial'::text, 'cancellation'::text, 'enterprise_offer'::text, 'enterprise_renewal'::text])))
);


ALTER TABLE public.team_outreach OWNER TO postgres;

--
-- Name: team_outreach_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_outreach_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_outreach_id_seq OWNER TO postgres;

--
-- Name: team_outreach_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_outreach_id_seq OWNED BY public.team_outreach.id;


--
-- Name: team_saml_configs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_saml_configs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "accountId" bigint NOT NULL,
    "idpEntityId" character varying(255) NOT NULL,
    "ssoUrl" character varying(255) NOT NULL,
    "signingCertificate" text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "expirationCheckAt" timestamp with time zone
);


ALTER TABLE public.team_saml_configs OWNER TO postgres;

--
-- Name: team_saml_configs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_saml_configs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_saml_configs_id_seq OWNER TO postgres;

--
-- Name: team_saml_configs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_saml_configs_id_seq OWNED BY public.team_saml_configs.id;


--
-- Name: team_scim_tokens; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_scim_tokens (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" bigint NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    "lastUsedAt" timestamp with time zone
);


ALTER TABLE public.team_scim_tokens OWNER TO postgres;

--
-- Name: team_scim_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_scim_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_scim_tokens_id_seq OWNER TO postgres;

--
-- Name: team_scim_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_scim_tokens_id_seq OWNED BY public.team_scim_tokens.id;


--
-- Name: team_scim_users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_scim_users (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "teamId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    "userName" character varying(255) NOT NULL,
    "externalId" character varying(255),
    email character varying(255),
    "displayName" character varying(255),
    "givenName" character varying(255),
    "familyName" character varying(255),
    active boolean DEFAULT true NOT NULL,
    role text,
    "userCreated" boolean DEFAULT false NOT NULL,
    CONSTRAINT team_scim_users_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'billing'::text, 'member'::text, 'contributor'::text])))
);


ALTER TABLE public.team_scim_users OWNER TO postgres;

--
-- Name: team_scim_users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_scim_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_scim_users_id_seq OWNER TO postgres;

--
-- Name: team_scim_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_scim_users_id_seq OWNED BY public.team_scim_users.id;


--
-- Name: team_users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_users (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint NOT NULL,
    "teamId" bigint NOT NULL,
    "userLevel" text NOT NULL,
    "ssoSubject" character varying(255),
    "ssoVerifiedAt" timestamp with time zone,
    "monthlyReportOptedOutAt" timestamp with time zone,
    CONSTRAINT "team_users_userLevel_check" CHECK (("userLevel" = ANY (ARRAY['owner'::text, 'billing'::text, 'member'::text, 'contributor'::text])))
);


ALTER TABLE public.team_users OWNER TO postgres;

--
-- Name: team_users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.team_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_users_id_seq OWNER TO postgres;

--
-- Name: team_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.team_users_id_seq OWNED BY public.team_users.id;


--
-- Name: teams; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.teams (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "inviteSecret" character varying(255),
    "ssoGithubAccountId" bigint,
    "defaultUserLevel" text NOT NULL,
    "samlPurchased" boolean DEFAULT false NOT NULL,
    "staticIpEnabled" boolean DEFAULT false NOT NULL,
    "enforcedAuthMethod" text,
    CONSTRAINT "teams_defaultUserLevel_check" CHECK (("defaultUserLevel" = ANY (ARRAY['member'::text, 'contributor'::text]))),
    CONSTRAINT "teams_enforcedAuthMethod_check" CHECK (("enforcedAuthMethod" = ANY (ARRAY['google'::text, 'github'::text, 'saml'::text])))
);


ALTER TABLE public.teams OWNER TO postgres;

--
-- Name: teams_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.teams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.teams_id_seq OWNER TO postgres;

--
-- Name: teams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.teams_id_seq OWNED BY public.teams.id;


--
-- Name: test_case_daily_stats; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_case_daily_stats (
    "testCaseId" bigint NOT NULL,
    date date NOT NULL,
    passed integer NOT NULL,
    failed integer NOT NULL,
    flaky integer NOT NULL,
    skipped integer NOT NULL,
    "durationSumMs" bigint NOT NULL,
    "durationCount" integer NOT NULL,
    "durationMaxMs" integer NOT NULL
)
PARTITION BY RANGE (date);


ALTER TABLE public.test_case_daily_stats OWNER TO postgres;

--
-- Name: test_case_executions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_case_executions (
    "createdAt" timestamp with time zone NOT NULL,
    "testRunShardId" bigint NOT NULL,
    "testCaseId" bigint NOT NULL,
    "repeatIndex" smallint NOT NULL,
    outcome public.test_case_outcome NOT NULL,
    attempts smallint NOT NULL,
    "durationMs" integer NOT NULL
)
PARTITION BY RANGE ("createdAt");


ALTER TABLE public.test_case_executions OWNER TO postgres;

--
-- Name: test_case_suites; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_case_suites (
    "projectId" bigint NOT NULL,
    suite character varying(255) NOT NULL,
    "testCaseId" bigint NOT NULL
);


ALTER TABLE public.test_case_suites OWNER TO postgres;

--
-- Name: test_cases; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_cases (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    key character varying(64) NOT NULL,
    kind text NOT NULL,
    file character varying(1024) NOT NULL,
    "titlePath" jsonb NOT NULL,
    variant character varying(255),
    CONSTRAINT test_cases_kind_check CHECK ((kind = ANY (ARRAY['test'::text, 'file'::text])))
);


ALTER TABLE public.test_cases OWNER TO postgres;

--
-- Name: test_cases_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.test_cases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.test_cases_id_seq OWNER TO postgres;

--
-- Name: test_cases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.test_cases_id_seq OWNED BY public.test_cases.id;


--
-- Name: test_duration_pins; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_duration_pins (
    "projectId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    commit character varying(64) NOT NULL,
    kind text NOT NULL,
    "testRunId" bigint NOT NULL,
    "testCaseIds" bigint[] NOT NULL,
    "durationsMs" integer[] NOT NULL,
    "limitedBy" text,
    CONSTRAINT test_duration_pins_kind_check CHECK ((kind = ANY (ARRAY['test'::text, 'file'::text]))),
    CONSTRAINT "test_duration_pins_limitedBy_check" CHECK (("limitedBy" = ANY (ARRAY['spend_limit'::text, 'included_test_minutes'::text])))
);


ALTER TABLE public.test_duration_pins OWNER TO postgres;

--
-- Name: test_notification_subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_notification_subscriptions (
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "testId" bigint NOT NULL,
    "userId" bigint NOT NULL,
    "subscribedAt" timestamp with time zone,
    "unsubscribedAt" timestamp with time zone
);


ALTER TABLE public.test_notification_subscriptions OWNER TO postgres;

--
-- Name: test_resolutions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_resolutions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "testId" bigint NOT NULL,
    "projectId" bigint NOT NULL,
    status text NOT NULL,
    "resolvedAt" timestamp with time zone NOT NULL,
    "resolvedById" bigint,
    commit character varying(64),
    "pullRequestNumber" integer,
    "pullRequestUrl" text,
    "regressedAt" timestamp with time zone,
    "regressedBuildId" bigint,
    "landedAt" timestamp with time zone,
    CONSTRAINT test_resolutions_landed_at CHECK (((commit IS NOT NULL) OR ("landedAt" IS NOT NULL))),
    CONSTRAINT test_resolutions_pull_request CHECK ((("pullRequestNumber" IS NULL) = ("pullRequestUrl" IS NULL))),
    CONSTRAINT test_resolutions_regressed_at CHECK (((status = 'regressed'::text) = ("regressedAt" IS NOT NULL))),
    CONSTRAINT test_resolutions_status_check CHECK ((status = ANY (ARRAY['resolved'::text, 'regressed'::text])))
);


ALTER TABLE public.test_resolutions OWNER TO postgres;

--
-- Name: test_resolutions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.test_resolutions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.test_resolutions_id_seq OWNER TO postgres;

--
-- Name: test_resolutions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.test_resolutions_id_seq OWNED BY public.test_resolutions.id;


--
-- Name: test_result_daily_usage; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_result_daily_usage (
    "projectId" bigint NOT NULL,
    date date NOT NULL,
    framework character varying(255) NOT NULL,
    "testResultCount" integer NOT NULL,
    "testDurationMs" bigint NOT NULL
);


ALTER TABLE public.test_result_daily_usage OWNER TO postgres;

--
-- Name: test_run_shards; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_run_shards (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "testRunId" bigint NOT NULL,
    index integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    "finalizedAt" timestamp with time zone,
    "ingestedAt" timestamp with time zone,
    "startedAt" timestamp with time zone,
    "durationMs" integer,
    "frameworkVersion" character varying(255),
    "passedCount" integer DEFAULT 0 NOT NULL,
    "failedCount" integer DEFAULT 0 NOT NULL,
    "flakyCount" integer DEFAULT 0 NOT NULL,
    "skippedCount" integer DEFAULT 0 NOT NULL,
    balanced boolean DEFAULT false NOT NULL,
    "plannedTestCount" integer,
    "testDurationMs" integer
);


ALTER TABLE public.test_run_shards OWNER TO postgres;

--
-- Name: test_run_shards_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.test_run_shards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.test_run_shards_id_seq OWNER TO postgres;

--
-- Name: test_run_shards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.test_run_shards_id_seq OWNED BY public.test_run_shards.id;


--
-- Name: test_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_runs (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "projectId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    framework character varying(255) NOT NULL,
    "externalId" character varying(255),
    "shardTotal" integer NOT NULL,
    commit character varying(64) NOT NULL,
    branch text NOT NULL,
    "prNumber" integer,
    "prHeadCommit" character varying(64),
    "ciProvider" character varying(255),
    "runId" character varying(255),
    "runAttempt" integer,
    "authSource" text NOT NULL,
    status text NOT NULL,
    balancing text,
    "durationMs" integer,
    "balancingSavingMs" integer,
    "duplicateTestCount" integer,
    "unrunTestCount" integer,
    "shardSplits" jsonb,
    "billingVerdict" text,
    CONSTRAINT test_runs_balancing_check CHECK ((balancing = ANY (ARRAY['on'::text, 'off'::text, 'mixed'::text]))),
    CONSTRAINT "test_runs_billingVerdict_check" CHECK (("billingVerdict" = ANY (ARRAY['billable'::text, 'not_balanced'::text, 'first_runs'::text, 'low_gain'::text]))),
    CONSTRAINT test_runs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'complete'::text])))
);


ALTER TABLE public.test_runs OWNER TO postgres;

--
-- Name: test_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.test_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.test_runs_id_seq OWNER TO postgres;

--
-- Name: test_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.test_runs_id_seq OWNED BY public.test_runs.id;


--
-- Name: test_stats_builds; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_stats_builds (
    "testId" bigint NOT NULL,
    date timestamp with time zone NOT NULL,
    value integer NOT NULL
);


ALTER TABLE public.test_stats_builds OWNER TO postgres;

--
-- Name: test_stats_fingerprints; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.test_stats_fingerprints (
    "testId" bigint NOT NULL,
    fingerprint character varying(80) NOT NULL,
    date timestamp with time zone NOT NULL,
    value integer NOT NULL
);


ALTER TABLE public.test_stats_fingerprints OWNER TO postgres;

--
-- Name: tests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tests (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    name character varying(1024) NOT NULL,
    "buildName" character varying(255) NOT NULL,
    "projectId" bigint NOT NULL
);


ALTER TABLE public.tests OWNER TO postgres;

--
-- Name: tests_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.tests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tests_id_seq OWNER TO postgres;

--
-- Name: tests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.tests_id_seq OWNED BY public.tests.id;


--
-- Name: user_access_token_scopes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_access_token_scopes (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userAccessTokenId" bigint NOT NULL,
    "accountId" bigint NOT NULL,
    "authMethod" text,
    CONSTRAINT "user_access_token_scopes_authMethod_check" CHECK (("authMethod" = ANY (ARRAY['email'::text, 'google'::text, 'github'::text, 'gitlab'::text, 'saml'::text, 'passkey'::text])))
);


ALTER TABLE public.user_access_token_scopes OWNER TO postgres;

--
-- Name: user_access_token_scopes_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_access_token_scopes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_access_token_scopes_id_seq OWNER TO postgres;

--
-- Name: user_access_token_scopes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_access_token_scopes_id_seq OWNED BY public.user_access_token_scopes.id;


--
-- Name: user_access_tokens; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_access_tokens (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint NOT NULL,
    name character varying(255) NOT NULL,
    token character varying(64) NOT NULL,
    "expireAt" timestamp with time zone,
    "lastUsedAt" timestamp with time zone,
    source text NOT NULL,
    "exposedAt" timestamp with time zone,
    "exposureUrl" text,
    CONSTRAINT user_access_tokens_exposure_check CHECK ((("exposedAt" IS NULL) = ("exposureUrl" IS NULL))),
    CONSTRAINT user_access_tokens_source_check CHECK ((source = ANY (ARRAY['user'::text, 'cli'::text])))
);


ALTER TABLE public.user_access_tokens OWNER TO postgres;

--
-- Name: user_access_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_access_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_access_tokens_id_seq OWNER TO postgres;

--
-- Name: user_access_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_access_tokens_id_seq OWNED BY public.user_access_tokens.id;


--
-- Name: user_emails; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_emails (
    email character varying(255) NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    "userId" bigint NOT NULL
);


ALTER TABLE public.user_emails OWNER TO postgres;

--
-- Name: user_notification_preferences; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_notification_preferences (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userId" bigint NOT NULL,
    category character varying(255) NOT NULL,
    channel character varying(255) NOT NULL,
    enabled boolean NOT NULL
);


ALTER TABLE public.user_notification_preferences OWNER TO postgres;

--
-- Name: user_notification_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_notification_preferences_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_notification_preferences_id_seq OWNER TO postgres;

--
-- Name: user_notification_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_notification_preferences_id_seq OWNED BY public.user_notification_preferences.id;


--
-- Name: user_passkeys; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_passkeys (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userId" bigint NOT NULL,
    "credentialId" text NOT NULL,
    "publicKey" text NOT NULL,
    counter bigint DEFAULT '0'::bigint NOT NULL,
    transports jsonb,
    "backedUp" boolean NOT NULL,
    aaguid character varying(255),
    name character varying(255) NOT NULL,
    "lastUsedAt" timestamp with time zone
);


ALTER TABLE public.user_passkeys OWNER TO postgres;

--
-- Name: user_passkeys_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_passkeys_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_passkeys_id_seq OWNER TO postgres;

--
-- Name: user_passkeys_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_passkeys_id_seq OWNED BY public.user_passkeys.id;


--
-- Name: user_sessions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_sessions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userId" bigint NOT NULL,
    "tokenHash" character varying(255) NOT NULL,
    "lastSeenAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "revokedAt" timestamp with time zone,
    ip character varying(255),
    "userAgent" character varying(255),
    "deviceLabel" character varying(255),
    city character varying(255),
    region character varying(255),
    country character varying(255),
    "authMethod" text,
    "samlTeamId" bigint,
    CONSTRAINT "user_sessions_authMethod_check" CHECK (("authMethod" = ANY (ARRAY['email'::text, 'google'::text, 'github'::text, 'gitlab'::text, 'saml'::text, 'passkey'::text]))),
    CONSTRAINT "user_sessions_samlTeamId_check" CHECK ((("samlTeamId" IS NULL) OR ("authMethod" = 'saml'::text)))
);


ALTER TABLE public.user_sessions OWNER TO postgres;

--
-- Name: user_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_sessions_id_seq OWNER TO postgres;

--
-- Name: user_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_sessions_id_seq OWNED BY public.user_sessions.id;


--
-- Name: user_signup_attributions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_signup_attributions (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "userId" bigint NOT NULL,
    "firstTouch" jsonb,
    "lastTouch" jsonb
);


ALTER TABLE public.user_signup_attributions OWNER TO postgres;

--
-- Name: user_signup_attributions_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.user_signup_attributions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_signup_attributions_id_seq OWNER TO postgres;

--
-- Name: user_signup_attributions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.user_signup_attributions_id_seq OWNED BY public.user_signup_attributions.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.users (
    id bigint NOT NULL,
    email character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "gitlabUserId" bigint,
    staff boolean DEFAULT false,
    "googleUserId" bigint,
    "deletedAt" timestamp with time zone,
    type text DEFAULT 'user'::text NOT NULL,
    "signupSource" text,
    "signupSourceDetail" character varying(255),
    "signupSourceAskedAt" timestamp with time zone,
    CONSTRAINT "users_signupSource_check" CHECK (("signupSource" = ANY (ARRAY['search_engine'::text, 'ai_assistant'::text, 'social_media'::text, 'github'::text, 'word_of_mouth'::text, 'other'::text]))),
    CONSTRAINT users_type_check CHECK ((type = ANY (ARRAY['user'::text, 'bot'::text])))
);


ALTER TABLE public.users OWNER TO postgres;

--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.users_id_seq OWNER TO postgres;

--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: webhook_deliveries; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.webhook_deliveries (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "webhookId" bigint NOT NULL,
    "eventId" bigint NOT NULL,
    "jobStatus" public.job_status NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    conclusion text,
    "attemptedAt" timestamp with time zone,
    "responseStatus" integer,
    "durationMs" integer,
    "responseBody" text,
    "failureReason" text,
    CONSTRAINT webhook_deliveries_conclusion_check CHECK ((conclusion = ANY (ARRAY['success'::text, 'failed'::text])))
);


ALTER TABLE public.webhook_deliveries OWNER TO postgres;

--
-- Name: webhook_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.webhook_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.webhook_deliveries_id_seq OWNER TO postgres;

--
-- Name: webhook_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.webhook_deliveries_id_seq OWNED BY public.webhook_deliveries.id;


--
-- Name: webhook_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.webhook_projects (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "webhookId" bigint NOT NULL,
    "projectId" bigint NOT NULL
);


ALTER TABLE public.webhook_projects OWNER TO postgres;

--
-- Name: webhook_projects_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.webhook_projects_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.webhook_projects_id_seq OWNER TO postgres;

--
-- Name: webhook_projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.webhook_projects_id_seq OWNED BY public.webhook_projects.id;


--
-- Name: webhooks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.webhooks (
    id bigint NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "accountId" bigint NOT NULL,
    url text NOT NULL,
    secret text NOT NULL,
    events jsonb NOT NULL,
    "allProjects" boolean NOT NULL
);


ALTER TABLE public.webhooks OWNER TO postgres;

--
-- Name: webhooks_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.webhooks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.webhooks_id_seq OWNER TO postgres;

--
-- Name: webhooks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.webhooks_id_seq OWNED BY public.webhooks.id;


--
-- Name: accounts id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts ALTER COLUMN id SET DEFAULT nextval('public.accounts_id_seq'::regclass);


--
-- Name: audit_trails id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails ALTER COLUMN id SET DEFAULT nextval('public.audit_trails_id_seq'::regclass);


--
-- Name: automation_action_runs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_action_runs ALTER COLUMN id SET DEFAULT nextval('public.automation_action_runs_id_seq'::regclass);


--
-- Name: automation_email_subscriptions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_email_subscriptions ALTER COLUMN id SET DEFAULT nextval('public.automation_email_subscriptions_id_seq'::regclass);


--
-- Name: automation_rules id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_rules ALTER COLUMN id SET DEFAULT nextval('public.automation_rules_id_seq'::regclass);


--
-- Name: automation_runs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs ALTER COLUMN id SET DEFAULT nextval('public.automation_runs_id_seq'::regclass);


--
-- Name: build_merge_queue_gh_pull_requests id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_merge_queue_gh_pull_requests ALTER COLUMN id SET DEFAULT nextval('public.build_merge_queue_gh_pull_requests_id_seq'::regclass);


--
-- Name: build_notifications id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notifications ALTER COLUMN id SET DEFAULT nextval('public.build_notifications_id_seq'::regclass);


--
-- Name: build_reviews id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_reviews ALTER COLUMN id SET DEFAULT nextval('public.build_reviews_id_seq'::regclass);


--
-- Name: build_shards id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_shards ALTER COLUMN id SET DEFAULT nextval('public.build_shards_id_seq'::regclass);


--
-- Name: builds id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds ALTER COLUMN id SET DEFAULT nextval('public.builds_id_seq'::regclass);


--
-- Name: change_explanations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanations ALTER COLUMN id SET DEFAULT nextval('public.change_explanations_id_seq'::regclass);


--
-- Name: closed_accounts id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.closed_accounts ALTER COLUMN id SET DEFAULT nextval('public.closed_accounts_id_seq'::regclass);


--
-- Name: comment_mentions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions ALTER COLUMN id SET DEFAULT nextval('public.comment_mentions_id_seq'::regclass);


--
-- Name: comments id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments ALTER COLUMN id SET DEFAULT nextval('public.comments_id_seq'::regclass);


--
-- Name: commits id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.commits ALTER COLUMN id SET DEFAULT nextval('public.commits_id_seq'::regclass);


--
-- Name: deployment_aliases id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_aliases ALTER COLUMN id SET DEFAULT nextval('public.deployment_aliases_id_seq'::regclass);


--
-- Name: deployment_notifications id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_notifications ALTER COLUMN id SET DEFAULT nextval('public.deployment_notifications_id_seq'::regclass);


--
-- Name: deployments id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployments ALTER COLUMN id SET DEFAULT nextval('public.deployments_id_seq'::regclass);


--
-- Name: discord_webhooks id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.discord_webhooks ALTER COLUMN id SET DEFAULT nextval('public.discord_webhooks_id_seq'::regclass);


--
-- Name: files id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.files ALTER COLUMN id SET DEFAULT nextval('public.files_id_seq'::regclass);


--
-- Name: github_account_members id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_account_members ALTER COLUMN id SET DEFAULT nextval('public.github_account_members_id_seq'::regclass);


--
-- Name: github_accounts id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_accounts ALTER COLUMN id SET DEFAULT nextval('public.github_accounts_id_seq'::regclass);


--
-- Name: github_installations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_installations ALTER COLUMN id SET DEFAULT nextval('public.github_installations_id_seq'::regclass);


--
-- Name: github_pull_requests id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_pull_requests ALTER COLUMN id SET DEFAULT nextval('public.github_pull_requests_id_seq'::regclass);


--
-- Name: github_repositories id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repositories ALTER COLUMN id SET DEFAULT nextval('public.github_repositories_id_seq'::regclass);


--
-- Name: github_repository_installations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repository_installations ALTER COLUMN id SET DEFAULT nextval('public.github_repository_installations_id_seq'::regclass);


--
-- Name: github_synchronizations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_synchronizations ALTER COLUMN id SET DEFAULT nextval('public.github_synchronizations_id_seq'::regclass);


--
-- Name: gitlab_projects id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_projects ALTER COLUMN id SET DEFAULT nextval('public.gitlab_projects_id_seq'::regclass);


--
-- Name: gitlab_users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_users ALTER COLUMN id SET DEFAULT nextval('public.gitlab_users_id_seq'::regclass);


--
-- Name: google_users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.google_users ALTER COLUMN id SET DEFAULT nextval('public.google_users_id_seq'::regclass);


--
-- Name: knex_migrations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.knex_migrations ALTER COLUMN id SET DEFAULT nextval('public.knex_migrations_id_seq'::regclass);


--
-- Name: knex_migrations_lock index; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.knex_migrations_lock ALTER COLUMN index SET DEFAULT nextval('public.knex_migrations_lock_index_seq'::regclass);


--
-- Name: media id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media ALTER COLUMN id SET DEFAULT nextval('public.media_id_seq'::regclass);


--
-- Name: media_diffs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_diffs ALTER COLUMN id SET DEFAULT nextval('public.media_diffs_id_seq'::regclass);


--
-- Name: media_versions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_versions ALTER COLUMN id SET DEFAULT nextval('public.media_versions_id_seq'::regclass);


--
-- Name: ms_teams_webhooks id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ms_teams_webhooks ALTER COLUMN id SET DEFAULT nextval('public.ms_teams_webhooks_id_seq'::regclass);


--
-- Name: notification_messages id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_messages ALTER COLUMN id SET DEFAULT nextval('public.notification_messages_id_seq'::regclass);


--
-- Name: notification_workflow_recipients id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflow_recipients ALTER COLUMN id SET DEFAULT nextval('public.notification_workflow_recipients_id_seq'::regclass);


--
-- Name: notification_workflows id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflows ALTER COLUMN id SET DEFAULT nextval('public.notification_workflows_id_seq'::regclass);


--
-- Name: oauth_access_tokens id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_access_tokens ALTER COLUMN id SET DEFAULT nextval('public.oauth_access_tokens_id_seq'::regclass);


--
-- Name: oauth_clients id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_clients ALTER COLUMN id SET DEFAULT nextval('public.oauth_clients_id_seq'::regclass);


--
-- Name: oauth_grant_accounts id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grant_accounts ALTER COLUMN id SET DEFAULT nextval('public.oauth_grant_accounts_id_seq'::regclass);


--
-- Name: oauth_grants id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grants ALTER COLUMN id SET DEFAULT nextval('public.oauth_grants_id_seq'::regclass);


--
-- Name: oauth_refresh_tokens id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_refresh_tokens ALTER COLUMN id SET DEFAULT nextval('public.oauth_refresh_tokens_id_seq'::regclass);


--
-- Name: origin_installations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_installations ALTER COLUMN id SET DEFAULT nextval('public.origin_installations_id_seq'::regclass);


--
-- Name: origin_pull_requests id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_pull_requests ALTER COLUMN id SET DEFAULT nextval('public.origin_pull_requests_id_seq'::regclass);


--
-- Name: origin_repositories id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_repositories ALTER COLUMN id SET DEFAULT nextval('public.origin_repositories_id_seq'::regclass);


--
-- Name: plans id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.plans ALTER COLUMN id SET DEFAULT nextval('public.plans_id_seq'::regclass);


--
-- Name: project_domains id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_domains ALTER COLUMN id SET DEFAULT nextval('public.project_domains_id_seq'::regclass);


--
-- Name: project_events id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_events ALTER COLUMN id SET DEFAULT nextval('public.project_events_id_seq'::regclass);


--
-- Name: project_token_projects id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_token_projects ALTER COLUMN id SET DEFAULT nextval('public.project_token_projects_id_seq'::regclass);


--
-- Name: project_tokens id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_tokens ALTER COLUMN id SET DEFAULT nextval('public.project_tokens_id_seq'::regclass);


--
-- Name: project_users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_users ALTER COLUMN id SET DEFAULT nextval('public.project_users_id_seq'::regclass);


--
-- Name: projects id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects ALTER COLUMN id SET DEFAULT nextval('public.projects_id_seq'::regclass);


--
-- Name: screenshot_buckets id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_buckets ALTER COLUMN id SET DEFAULT nextval('public.screenshot_buckets_id_seq'::regclass);


--
-- Name: screenshot_diffs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs ALTER COLUMN id SET DEFAULT nextval('public.screenshot_diffs_id_seq'::regclass);


--
-- Name: screenshots id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots ALTER COLUMN id SET DEFAULT nextval('public.screenshots_id_seq'::regclass);


--
-- Name: slack_channels id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_channels ALTER COLUMN id SET DEFAULT nextval('public.slack_channels_id_seq'::regclass);


--
-- Name: slack_installations id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_installations ALTER COLUMN id SET DEFAULT nextval('public.slack_installations_id_seq'::regclass);


--
-- Name: staff_team_contacts id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.staff_team_contacts ALTER COLUMN id SET DEFAULT nextval('public.staff_team_contacts_id_seq'::regclass);


--
-- Name: stripe_invoice_syncs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.stripe_invoice_syncs ALTER COLUMN id SET DEFAULT nextval('public.stripe_invoice_syncs_id_seq'::regclass);


--
-- Name: stripe_invoices id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.stripe_invoices ALTER COLUMN id SET DEFAULT nextval('public.stripe_invoices_id_seq'::regclass);


--
-- Name: subscriptions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions ALTER COLUMN id SET DEFAULT nextval('public.subscriptions_id_seq'::regclass);


--
-- Name: team_domains id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_domains ALTER COLUMN id SET DEFAULT nextval('public.team_domains_id_seq'::regclass);


--
-- Name: team_outreach id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_outreach ALTER COLUMN id SET DEFAULT nextval('public.team_outreach_id_seq'::regclass);


--
-- Name: team_saml_configs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_saml_configs ALTER COLUMN id SET DEFAULT nextval('public.team_saml_configs_id_seq'::regclass);


--
-- Name: team_scim_tokens id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_tokens ALTER COLUMN id SET DEFAULT nextval('public.team_scim_tokens_id_seq'::regclass);


--
-- Name: team_scim_users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_users ALTER COLUMN id SET DEFAULT nextval('public.team_scim_users_id_seq'::regclass);


--
-- Name: team_users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_users ALTER COLUMN id SET DEFAULT nextval('public.team_users_id_seq'::regclass);


--
-- Name: teams id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.teams ALTER COLUMN id SET DEFAULT nextval('public.teams_id_seq'::regclass);


--
-- Name: test_cases id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_cases ALTER COLUMN id SET DEFAULT nextval('public.test_cases_id_seq'::regclass);


--
-- Name: test_resolutions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions ALTER COLUMN id SET DEFAULT nextval('public.test_resolutions_id_seq'::regclass);


--
-- Name: test_run_shards id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_run_shards ALTER COLUMN id SET DEFAULT nextval('public.test_run_shards_id_seq'::regclass);


--
-- Name: test_runs id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_runs ALTER COLUMN id SET DEFAULT nextval('public.test_runs_id_seq'::regclass);


--
-- Name: tests id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tests ALTER COLUMN id SET DEFAULT nextval('public.tests_id_seq'::regclass);


--
-- Name: user_access_token_scopes id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_token_scopes ALTER COLUMN id SET DEFAULT nextval('public.user_access_token_scopes_id_seq'::regclass);


--
-- Name: user_access_tokens id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_tokens ALTER COLUMN id SET DEFAULT nextval('public.user_access_tokens_id_seq'::regclass);


--
-- Name: user_notification_preferences id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_notification_preferences ALTER COLUMN id SET DEFAULT nextval('public.user_notification_preferences_id_seq'::regclass);


--
-- Name: user_passkeys id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_passkeys ALTER COLUMN id SET DEFAULT nextval('public.user_passkeys_id_seq'::regclass);


--
-- Name: user_sessions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_sessions ALTER COLUMN id SET DEFAULT nextval('public.user_sessions_id_seq'::regclass);


--
-- Name: user_signup_attributions id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_signup_attributions ALTER COLUMN id SET DEFAULT nextval('public.user_signup_attributions_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: webhook_deliveries id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_deliveries ALTER COLUMN id SET DEFAULT nextval('public.webhook_deliveries_id_seq'::regclass);


--
-- Name: webhook_projects id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_projects ALTER COLUMN id SET DEFAULT nextval('public.webhook_projects_id_seq'::regclass);


--
-- Name: webhooks id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhooks ALTER COLUMN id SET DEFAULT nextval('public.webhooks_id_seq'::regclass);


--
-- Name: accounts accounts_githubaccountid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_githubaccountid_unique UNIQUE ("githubAccountId");


--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);


--
-- Name: accounts accounts_slackinstallationid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_slackinstallationid_unique UNIQUE ("slackInstallationId");


--
-- Name: accounts accounts_slug_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_slug_unique UNIQUE (slug);


--
-- Name: accounts accounts_userid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_userid_unique UNIQUE ("userId");


--
-- Name: audit_trails audit_trails_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_pkey PRIMARY KEY (id);


--
-- Name: automation_action_runs automation_action_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_action_runs
    ADD CONSTRAINT automation_action_runs_pkey PRIMARY KEY (id);


--
-- Name: automation_email_subscriptions automation_email_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_email_subscriptions
    ADD CONSTRAINT automation_email_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: automation_email_subscriptions automation_email_subscriptions_projectid_email_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_email_subscriptions
    ADD CONSTRAINT automation_email_subscriptions_projectid_email_unique UNIQUE ("projectId", email);


--
-- Name: automation_email_subscriptions automation_email_subscriptions_secret_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_email_subscriptions
    ADD CONSTRAINT automation_email_subscriptions_secret_unique UNIQUE (secret);


--
-- Name: automation_rules automation_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_rules
    ADD CONSTRAINT automation_rules_pkey PRIMARY KEY (id);


--
-- Name: automation_runs automation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_pkey PRIMARY KEY (id);


--
-- Name: billable_test_run_usage billable_test_run_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.billable_test_run_usage
    ADD CONSTRAINT billable_test_run_usage_pkey PRIMARY KEY ("testRunId");


--
-- Name: build_merge_queue_gh_pull_requests build_merge_queue_gh_pull_requests_buildid_githubpullrequestid_; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_merge_queue_gh_pull_requests
    ADD CONSTRAINT build_merge_queue_gh_pull_requests_buildid_githubpullrequestid_ UNIQUE ("buildId", "githubPullRequestId");


--
-- Name: build_merge_queue_gh_pull_requests build_merge_queue_gh_pull_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_merge_queue_gh_pull_requests
    ADD CONSTRAINT build_merge_queue_gh_pull_requests_pkey PRIMARY KEY (id);


--
-- Name: build_notification_subscriptions build_notification_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notification_subscriptions
    ADD CONSTRAINT build_notification_subscriptions_pkey PRIMARY KEY ("buildId", "userId");


--
-- Name: build_notifications build_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notifications
    ADD CONSTRAINT build_notifications_pkey PRIMARY KEY (id);


--
-- Name: build_requested_reviewers build_requested_reviewers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_requested_reviewers
    ADD CONSTRAINT build_requested_reviewers_pkey PRIMARY KEY ("buildId", "userId");


--
-- Name: build_reviews build_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_reviews
    ADD CONSTRAINT build_reviews_pkey PRIMARY KEY (id);


--
-- Name: build_shards build_shards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_shards
    ADD CONSTRAINT build_shards_pkey PRIMARY KEY (id);


--
-- Name: builds builds_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_pkey PRIMARY KEY (id);


--
-- Name: change_explanation_diffs change_explanation_diffs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanation_diffs
    ADD CONSTRAINT change_explanation_diffs_pkey PRIMARY KEY ("changeExplanationId", "screenshotDiffId");


--
-- Name: change_explanations change_explanations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanations
    ADD CONSTRAINT change_explanations_pkey PRIMARY KEY (id);


--
-- Name: closed_accounts closed_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.closed_accounts
    ADD CONSTRAINT closed_accounts_pkey PRIMARY KEY (id);


--
-- Name: comment_mentions comment_mentions_commentid_mentionedbuildid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_commentid_mentionedbuildid_unique UNIQUE ("commentId", "mentionedBuildId");


--
-- Name: comment_mentions comment_mentions_commentid_mentionedscreenshotdiffid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_commentid_mentionedscreenshotdiffid_unique UNIQUE ("commentId", "mentionedScreenshotDiffId");


--
-- Name: comment_mentions comment_mentions_commentid_mentionedtestid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_commentid_mentionedtestid_unique UNIQUE ("commentId", "mentionedTestId");


--
-- Name: comment_mentions comment_mentions_commentid_mentioneduserid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_commentid_mentioneduserid_unique UNIQUE ("commentId", "mentionedUserId");


--
-- Name: comment_mentions comment_mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_pkey PRIMARY KEY (id);


--
-- Name: comment_notifications_subscriptions comment_notifications_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_notifications_subscriptions
    ADD CONSTRAINT comment_notifications_subscriptions_pkey PRIMARY KEY ("commentId", "userId");


--
-- Name: comment_reactions comment_reactions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_pkey PRIMARY KEY ("commentId", "userId", emoji);


--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);


--
-- Name: commits commits_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.commits
    ADD CONSTRAINT commits_pkey PRIMARY KEY (id);


--
-- Name: commits commits_projectid_sha_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.commits
    ADD CONSTRAINT commits_projectid_sha_unique UNIQUE ("projectId", sha);


--
-- Name: deployment_aliases deployment_aliases_alias_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_aliases
    ADD CONSTRAINT deployment_aliases_alias_unique UNIQUE (alias);


--
-- Name: deployment_aliases deployment_aliases_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_aliases
    ADD CONSTRAINT deployment_aliases_pkey PRIMARY KEY (id);


--
-- Name: deployment_notifications deployment_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_notifications
    ADD CONSTRAINT deployment_notifications_pkey PRIMARY KEY (id);


--
-- Name: deployments deployments_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployments
    ADD CONSTRAINT deployments_pkey PRIMARY KEY (id);


--
-- Name: deployments deployments_slug_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployments
    ADD CONSTRAINT deployments_slug_unique UNIQUE (slug);


--
-- Name: discord_webhooks discord_webhooks_accountid_name_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.discord_webhooks
    ADD CONSTRAINT discord_webhooks_accountid_name_unique UNIQUE ("accountId", name);


--
-- Name: discord_webhooks discord_webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.discord_webhooks
    ADD CONSTRAINT discord_webhooks_pkey PRIMARY KEY (id);


--
-- Name: files files_key_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_key_unique UNIQUE (key);


--
-- Name: files files_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_pkey PRIMARY KEY (id);


--
-- Name: github_account_members github_account_members_githubaccountid_githubmemberid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_account_members
    ADD CONSTRAINT github_account_members_githubaccountid_githubmemberid_unique UNIQUE ("githubAccountId", "githubMemberId");


--
-- Name: github_account_members github_account_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_account_members
    ADD CONSTRAINT github_account_members_pkey PRIMARY KEY (id);


--
-- Name: github_accounts github_accounts_githubid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_accounts
    ADD CONSTRAINT github_accounts_githubid_unique UNIQUE ("githubId");


--
-- Name: github_accounts github_accounts_login_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_accounts
    ADD CONSTRAINT github_accounts_login_unique UNIQUE (login);


--
-- Name: github_accounts github_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_accounts
    ADD CONSTRAINT github_accounts_pkey PRIMARY KEY (id);


--
-- Name: github_installations github_installations_githubid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_installations
    ADD CONSTRAINT github_installations_githubid_unique UNIQUE ("githubId");


--
-- Name: github_installations github_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_installations
    ADD CONSTRAINT github_installations_pkey PRIMARY KEY (id);


--
-- Name: github_pull_requests github_pull_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_pull_requests
    ADD CONSTRAINT github_pull_requests_pkey PRIMARY KEY (id);


--
-- Name: github_repositories github_repositories_githubid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repositories
    ADD CONSTRAINT github_repositories_githubid_unique UNIQUE ("githubId");


--
-- Name: github_repositories github_repositories_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repositories
    ADD CONSTRAINT github_repositories_pkey PRIMARY KEY (id);


--
-- Name: github_repository_installations github_repository_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repository_installations
    ADD CONSTRAINT github_repository_installations_pkey PRIMARY KEY (id);


--
-- Name: github_repository_installations github_repository_installations_repo_installation_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repository_installations
    ADD CONSTRAINT github_repository_installations_repo_installation_unique UNIQUE ("githubRepositoryId", "githubInstallationId");


--
-- Name: github_synchronizations github_synchronizations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_synchronizations
    ADD CONSTRAINT github_synchronizations_pkey PRIMARY KEY (id);


--
-- Name: gitlab_projects gitlab_projects_baseurl_gitlabid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_projects
    ADD CONSTRAINT gitlab_projects_baseurl_gitlabid_unique UNIQUE ("baseUrl", "gitlabId");


--
-- Name: gitlab_projects gitlab_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_projects
    ADD CONSTRAINT gitlab_projects_pkey PRIMARY KEY (id);


--
-- Name: gitlab_users gitlab_users_baseurl_gitlabid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_users
    ADD CONSTRAINT gitlab_users_baseurl_gitlabid_unique UNIQUE ("baseUrl", "gitlabId");


--
-- Name: gitlab_users gitlab_users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.gitlab_users
    ADD CONSTRAINT gitlab_users_pkey PRIMARY KEY (id);


--
-- Name: google_users google_users_googleid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.google_users
    ADD CONSTRAINT google_users_googleid_unique UNIQUE ("googleId");


--
-- Name: google_users google_users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.google_users
    ADD CONSTRAINT google_users_pkey PRIMARY KEY (id);


--
-- Name: ignored_changes ignored_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ignored_changes
    ADD CONSTRAINT ignored_changes_pkey PRIMARY KEY ("projectId", "testId", fingerprint);


--
-- Name: knex_migrations_lock knex_migrations_lock_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.knex_migrations_lock
    ADD CONSTRAINT knex_migrations_lock_pkey PRIMARY KEY (index);


--
-- Name: knex_migrations knex_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.knex_migrations
    ADD CONSTRAINT knex_migrations_pkey PRIMARY KEY (id);


--
-- Name: media_diffs media_diffs_beforemediaversionid_aftermediaversionid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_diffs
    ADD CONSTRAINT media_diffs_beforemediaversionid_aftermediaversionid_unique UNIQUE ("beforeMediaVersionId", "afterMediaVersionId");


--
-- Name: media_diffs media_diffs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_diffs
    ADD CONSTRAINT media_diffs_pkey PRIMARY KEY (id);


--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);


--
-- Name: media media_sharetoken_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_sharetoken_unique UNIQUE ("shareToken");


--
-- Name: media_versions media_versions_mediaid_number_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_versions
    ADD CONSTRAINT media_versions_mediaid_number_unique UNIQUE ("mediaId", number);


--
-- Name: media_versions media_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_versions
    ADD CONSTRAINT media_versions_pkey PRIMARY KEY (id);


--
-- Name: ms_teams_webhooks ms_teams_webhooks_accountid_name_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ms_teams_webhooks
    ADD CONSTRAINT ms_teams_webhooks_accountid_name_unique UNIQUE ("accountId", name);


--
-- Name: ms_teams_webhooks ms_teams_webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ms_teams_webhooks
    ADD CONSTRAINT ms_teams_webhooks_pkey PRIMARY KEY (id);


--
-- Name: notification_messages notification_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_messages
    ADD CONSTRAINT notification_messages_pkey PRIMARY KEY (id);


--
-- Name: notification_workflow_recipients notification_workflow_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflow_recipients
    ADD CONSTRAINT notification_workflow_recipients_pkey PRIMARY KEY (id);


--
-- Name: notification_workflows notification_workflows_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflows
    ADD CONSTRAINT notification_workflows_pkey PRIMARY KEY (id);


--
-- Name: oauth_access_tokens oauth_access_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_access_tokens
    ADD CONSTRAINT oauth_access_tokens_pkey PRIMARY KEY (id);


--
-- Name: oauth_access_tokens oauth_access_tokens_tokenhash_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_access_tokens
    ADD CONSTRAINT oauth_access_tokens_tokenhash_unique UNIQUE ("tokenHash");


--
-- Name: oauth_clients oauth_clients_clientid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_clientid_unique UNIQUE ("clientId");


--
-- Name: oauth_clients oauth_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (id);


--
-- Name: oauth_clients oauth_clients_registrationaccesstokenhash_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_registrationaccesstokenhash_unique UNIQUE ("registrationAccessTokenHash");


--
-- Name: oauth_grant_accounts oauth_grant_accounts_oauthgrantid_accountid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grant_accounts
    ADD CONSTRAINT oauth_grant_accounts_oauthgrantid_accountid_unique UNIQUE ("oauthGrantId", "accountId");


--
-- Name: oauth_grant_accounts oauth_grant_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grant_accounts
    ADD CONSTRAINT oauth_grant_accounts_pkey PRIMARY KEY (id);


--
-- Name: oauth_grants oauth_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_pkey PRIMARY KEY (id);


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_pkey PRIMARY KEY (id);


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_tokenhash_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_tokenhash_unique UNIQUE ("tokenHash");


--
-- Name: origin_installations origin_installations_originid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_installations
    ADD CONSTRAINT origin_installations_originid_unique UNIQUE ("originId");


--
-- Name: origin_installations origin_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_installations
    ADD CONSTRAINT origin_installations_pkey PRIMARY KEY (id);


--
-- Name: origin_pull_requests origin_pull_requests_originrepositoryid_number_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_pull_requests
    ADD CONSTRAINT origin_pull_requests_originrepositoryid_number_unique UNIQUE ("originRepositoryId", number);


--
-- Name: origin_pull_requests origin_pull_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_pull_requests
    ADD CONSTRAINT origin_pull_requests_pkey PRIMARY KEY (id);


--
-- Name: origin_repositories origin_repositories_originid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_repositories
    ADD CONSTRAINT origin_repositories_originid_unique UNIQUE ("originId");


--
-- Name: origin_repositories origin_repositories_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_repositories
    ADD CONSTRAINT origin_repositories_pkey PRIMARY KEY (id);


--
-- Name: plans plans_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);


--
-- Name: project_domains project_domains_cloudfronttenantid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_domains
    ADD CONSTRAINT project_domains_cloudfronttenantid_unique UNIQUE ("cloudfrontTenantId");


--
-- Name: project_domains project_domains_domain_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_domains
    ADD CONSTRAINT project_domains_domain_unique UNIQUE (domain);


--
-- Name: project_domains project_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_domains
    ADD CONSTRAINT project_domains_pkey PRIMARY KEY (id);


--
-- Name: project_events project_events_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_events
    ADD CONSTRAINT project_events_pkey PRIMARY KEY (id);


--
-- Name: project_token_projects project_token_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_token_projects
    ADD CONSTRAINT project_token_projects_pkey PRIMARY KEY (id);


--
-- Name: project_token_projects project_token_projects_projecttokenid_projectid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_token_projects
    ADD CONSTRAINT project_token_projects_projecttokenid_projectid_unique UNIQUE ("projectTokenId", "projectId");


--
-- Name: project_tokens project_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_tokens
    ADD CONSTRAINT project_tokens_pkey PRIMARY KEY (id);


--
-- Name: project_tokens project_tokens_token_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_tokens
    ADD CONSTRAINT project_tokens_token_unique UNIQUE (token);


--
-- Name: project_users project_users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_users
    ADD CONSTRAINT project_users_pkey PRIMARY KEY (id);


--
-- Name: project_users project_users_userid_projectid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_users
    ADD CONSTRAINT project_users_userid_projectid_unique UNIQUE ("userId", "projectId");


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: screenshot_buckets screenshot_buckets_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_buckets
    ADD CONSTRAINT screenshot_buckets_pkey PRIMARY KEY (id);


--
-- Name: screenshot_diff_reviews screenshot_diff_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diff_reviews
    ADD CONSTRAINT screenshot_diff_reviews_pkey PRIMARY KEY ("buildReviewId", "screenshotDiffId");


--
-- Name: screenshot_diffs screenshot_diffs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_pkey PRIMARY KEY (id);


--
-- Name: screenshots screenshots_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_pkey PRIMARY KEY (id);


--
-- Name: slack_channels slack_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_channels
    ADD CONSTRAINT slack_channels_pkey PRIMARY KEY (id);


--
-- Name: slack_installations slack_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_installations
    ADD CONSTRAINT slack_installations_pkey PRIMARY KEY (id);


--
-- Name: slack_installations slack_installations_teamdomain_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_installations
    ADD CONSTRAINT slack_installations_teamdomain_unique UNIQUE ("teamDomain");


--
-- Name: slack_installations slack_installations_teamid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_installations
    ADD CONSTRAINT slack_installations_teamid_unique UNIQUE ("teamId");


--
-- Name: staff_team_contacts staff_team_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.staff_team_contacts
    ADD CONSTRAINT staff_team_contacts_pkey PRIMARY KEY (id);


--
-- Name: staff_team_contacts staff_team_contacts_teamid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.staff_team_contacts
    ADD CONSTRAINT staff_team_contacts_teamid_unique UNIQUE ("teamId");


--
-- Name: stripe_invoice_syncs stripe_invoice_syncs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.stripe_invoice_syncs
    ADD CONSTRAINT stripe_invoice_syncs_pkey PRIMARY KEY (id);


--
-- Name: stripe_invoices stripe_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.stripe_invoices
    ADD CONSTRAINT stripe_invoices_pkey PRIMARY KEY (id);


--
-- Name: stripe_invoices stripe_invoices_stripeinvoiceid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.stripe_invoices
    ADD CONSTRAINT stripe_invoices_stripeinvoiceid_unique UNIQUE ("stripeInvoiceId");


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_stripesubscriptionid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_stripesubscriptionid_unique UNIQUE ("stripeSubscriptionId");


--
-- Name: team_domains team_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_domains
    ADD CONSTRAINT team_domains_pkey PRIMARY KEY (id);


--
-- Name: team_domains team_domains_teamid_domain_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_domains
    ADD CONSTRAINT team_domains_teamid_domain_unique UNIQUE ("teamId", domain);


--
-- Name: team_invites team_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_invites
    ADD CONSTRAINT team_invites_pkey PRIMARY KEY (email, "teamId");


--
-- Name: team_invites team_invites_secret_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_invites
    ADD CONSTRAINT team_invites_secret_unique UNIQUE (secret);


--
-- Name: team_outreach team_outreach_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_outreach
    ADD CONSTRAINT team_outreach_pkey PRIMARY KEY (id);


--
-- Name: team_saml_configs team_saml_configs_accountid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_saml_configs
    ADD CONSTRAINT team_saml_configs_accountid_unique UNIQUE ("accountId");


--
-- Name: team_saml_configs team_saml_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_saml_configs
    ADD CONSTRAINT team_saml_configs_pkey PRIMARY KEY (id);


--
-- Name: team_scim_tokens team_scim_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_tokens
    ADD CONSTRAINT team_scim_tokens_pkey PRIMARY KEY (id);


--
-- Name: team_scim_tokens team_scim_tokens_teamid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_tokens
    ADD CONSTRAINT team_scim_tokens_teamid_unique UNIQUE ("teamId");


--
-- Name: team_scim_tokens team_scim_tokens_tokenhash_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_tokens
    ADD CONSTRAINT team_scim_tokens_tokenhash_unique UNIQUE ("tokenHash");


--
-- Name: team_scim_users team_scim_users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_users
    ADD CONSTRAINT team_scim_users_pkey PRIMARY KEY (id);


--
-- Name: team_scim_users team_scim_users_teamid_userid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_users
    ADD CONSTRAINT team_scim_users_teamid_userid_unique UNIQUE ("teamId", "userId");


--
-- Name: team_users team_users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_users
    ADD CONSTRAINT team_users_pkey PRIMARY KEY (id);


--
-- Name: team_users team_users_teamid_userid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_users
    ADD CONSTRAINT team_users_teamid_userid_unique UNIQUE ("teamId", "userId");


--
-- Name: teams teams_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (id);


--
-- Name: test_case_daily_stats test_case_daily_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_case_daily_stats
    ADD CONSTRAINT test_case_daily_stats_pkey PRIMARY KEY ("testCaseId", date);


--
-- Name: test_case_executions test_case_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_case_executions
    ADD CONSTRAINT test_case_executions_pkey PRIMARY KEY ("testRunShardId", "testCaseId", "repeatIndex", "createdAt");


--
-- Name: test_case_suites test_case_suites_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_case_suites
    ADD CONSTRAINT test_case_suites_pkey PRIMARY KEY ("projectId", suite, "testCaseId");


--
-- Name: test_cases test_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_cases
    ADD CONSTRAINT test_cases_pkey PRIMARY KEY (id);


--
-- Name: test_cases test_cases_projectid_key_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_cases
    ADD CONSTRAINT test_cases_projectid_key_unique UNIQUE ("projectId", key);


--
-- Name: test_duration_pins test_duration_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_duration_pins
    ADD CONSTRAINT test_duration_pins_pkey PRIMARY KEY ("projectId", name, commit, kind);


--
-- Name: test_notification_subscriptions test_notification_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_notification_subscriptions
    ADD CONSTRAINT test_notification_subscriptions_pkey PRIMARY KEY ("testId", "userId");


--
-- Name: test_resolutions test_resolutions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_pkey PRIMARY KEY (id);


--
-- Name: test_resolutions test_resolutions_testid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_testid_unique UNIQUE ("testId");


--
-- Name: test_result_daily_usage test_result_daily_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_result_daily_usage
    ADD CONSTRAINT test_result_daily_usage_pkey PRIMARY KEY ("projectId", date, framework);


--
-- Name: test_run_shards test_run_shards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_run_shards
    ADD CONSTRAINT test_run_shards_pkey PRIMARY KEY (id);


--
-- Name: test_run_shards test_run_shards_testrunid_index_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_run_shards
    ADD CONSTRAINT test_run_shards_testrunid_index_unique UNIQUE ("testRunId", index);


--
-- Name: test_runs test_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_runs
    ADD CONSTRAINT test_runs_pkey PRIMARY KEY (id);


--
-- Name: test_runs test_runs_projectid_name_externalid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_runs
    ADD CONSTRAINT test_runs_projectid_name_externalid_unique UNIQUE ("projectId", name, "externalId");


--
-- Name: test_stats_builds test_stats_builds_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_stats_builds
    ADD CONSTRAINT test_stats_builds_pkey PRIMARY KEY ("testId", date);


--
-- Name: test_stats_fingerprints test_stats_fingerprints_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_stats_fingerprints
    ADD CONSTRAINT test_stats_fingerprints_pkey PRIMARY KEY ("testId", fingerprint, date);


--
-- Name: tests tests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tests
    ADD CONSTRAINT tests_pkey PRIMARY KEY (id);


--
-- Name: user_access_token_scopes user_access_token_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_token_scopes
    ADD CONSTRAINT user_access_token_scopes_pkey PRIMARY KEY (id);


--
-- Name: user_access_token_scopes user_access_token_scopes_useraccesstokenid_accountid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_token_scopes
    ADD CONSTRAINT user_access_token_scopes_useraccesstokenid_accountid_unique UNIQUE ("userAccessTokenId", "accountId");


--
-- Name: user_access_tokens user_access_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_tokens
    ADD CONSTRAINT user_access_tokens_pkey PRIMARY KEY (id);


--
-- Name: user_access_tokens user_access_tokens_token_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_tokens
    ADD CONSTRAINT user_access_tokens_token_unique UNIQUE (token);


--
-- Name: user_emails user_emails_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_emails
    ADD CONSTRAINT user_emails_pkey PRIMARY KEY (email);


--
-- Name: user_notification_preferences user_notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_notification_preferences
    ADD CONSTRAINT user_notification_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_notification_preferences user_notification_preferences_userid_category_channel_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_notification_preferences
    ADD CONSTRAINT user_notification_preferences_userid_category_channel_unique UNIQUE ("userId", category, channel);


--
-- Name: user_passkeys user_passkeys_credentialid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_passkeys
    ADD CONSTRAINT user_passkeys_credentialid_unique UNIQUE ("credentialId");


--
-- Name: user_passkeys user_passkeys_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_passkeys
    ADD CONSTRAINT user_passkeys_pkey PRIMARY KEY (id);


--
-- Name: user_sessions user_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);


--
-- Name: user_sessions user_sessions_tokenhash_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_tokenhash_unique UNIQUE ("tokenHash");


--
-- Name: user_signup_attributions user_signup_attributions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_signup_attributions
    ADD CONSTRAINT user_signup_attributions_pkey PRIMARY KEY (id);


--
-- Name: user_signup_attributions user_signup_attributions_userid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_signup_attributions
    ADD CONSTRAINT user_signup_attributions_userid_unique UNIQUE ("userId");


--
-- Name: users users_email_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_unique UNIQUE (email);


--
-- Name: users users_gitlabuserid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_gitlabuserid_unique UNIQUE ("gitlabUserId");


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: webhook_deliveries webhook_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_pkey PRIMARY KEY (id);


--
-- Name: webhook_projects webhook_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_projects
    ADD CONSTRAINT webhook_projects_pkey PRIMARY KEY (id);


--
-- Name: webhook_projects webhook_projects_webhookid_projectid_unique; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_projects
    ADD CONSTRAINT webhook_projects_webhookid_projectid_unique UNIQUE ("webhookId", "projectId");


--
-- Name: webhooks webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhooks
    ADD CONSTRAINT webhooks_pkey PRIMARY KEY (id);


--
-- Name: accounts_deletedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_deletedat_index ON public.accounts USING btree ("deletedAt") WHERE ("deletedAt" IS NOT NULL);


--
-- Name: accounts_forcedplanid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_forcedplanid_index ON public.accounts USING btree ("forcedPlanId");


--
-- Name: accounts_githubaccountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_githubaccountid_index ON public.accounts USING btree ("githubAccountId");


--
-- Name: accounts_githublightinstallationid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_githublightinstallationid_index ON public.accounts USING btree ("githubLightInstallationId");


--
-- Name: accounts_origininstallationid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_origininstallationid_index ON public.accounts USING btree ("originInstallationId");


--
-- Name: accounts_teamid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_teamid_index ON public.accounts USING btree ("teamId");


--
-- Name: accounts_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX accounts_userid_index ON public.accounts USING btree ("userId");


--
-- Name: audit_trails_accountid_date_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX audit_trails_accountid_date_index ON public.audit_trails USING btree ("accountId", date DESC, id DESC) INCLUDE (action, "userId");


--
-- Name: audit_trails_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX audit_trails_buildid_index ON public.audit_trails USING btree ("buildId") WHERE ("buildId" IS NOT NULL);


--
-- Name: audit_trails_deleted_media_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX audit_trails_deleted_media_projectid_index ON public.audit_trails USING btree ("projectId") WHERE ((action)::text = 'media_version.deleted'::text);


--
-- Name: audit_trails_projectid_testid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX audit_trails_projectid_testid_index ON public.audit_trails USING btree ("projectId", "testId");


--
-- Name: audit_trails_testid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX audit_trails_testid_index ON public.audit_trails USING btree ("testId");


--
-- Name: automation_action_runs_automationrunid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_action_runs_automationrunid_index ON public.automation_action_runs USING btree ("automationRunId");


--
-- Name: automation_action_runs_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_action_runs_pending_createdat_index ON public.automation_action_runs USING btree ("createdAt") WHERE (("jobStatus")::text = 'pending'::text);


--
-- Name: automation_email_subscriptions_email_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_email_subscriptions_email_index ON public.automation_email_subscriptions USING btree (email);


--
-- Name: automation_rules_nextscheduledat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_rules_nextscheduledat_index ON public.automation_rules USING btree ("nextScheduledAt") WHERE ("nextScheduledAt" IS NOT NULL);


--
-- Name: automation_rules_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_rules_projectid_index ON public.automation_rules USING btree ("projectId");


--
-- Name: automation_runs_automationruleid_id_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_automationruleid_id_index ON public.automation_runs USING btree ("automationRuleId", id);


--
-- Name: automation_runs_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_buildid_index ON public.automation_runs USING btree ("buildId");


--
-- Name: automation_runs_buildreviewid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_buildreviewid_index ON public.automation_runs USING btree ("buildReviewId") WHERE ("buildReviewId" IS NOT NULL);


--
-- Name: automation_runs_projecteventid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_projecteventid_index ON public.automation_runs USING btree ("projectEventId") WHERE ("projectEventId" IS NOT NULL);


--
-- Name: automation_runs_testresolutionid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_testresolutionid_index ON public.automation_runs USING btree ("testResolutionId") WHERE ("testResolutionId" IS NOT NULL);


--
-- Name: automation_runs_waituntil_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX automation_runs_waituntil_index ON public.automation_runs USING btree ("waitUntil") WHERE ("waitUntil" IS NOT NULL);


--
-- Name: billable_test_run_usage_projectid_ranat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX billable_test_run_usage_projectid_ranat_index ON public.billable_test_run_usage USING btree ("projectId", "ranAt") INCLUDE ("testDurationMs", "countedAt");


--
-- Name: build_notification_subscriptions_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_notification_subscriptions_userid_index ON public.build_notification_subscriptions USING btree ("userId");


--
-- Name: build_notifications_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_notifications_buildid_index ON public.build_notifications USING btree ("buildId");


--
-- Name: build_notifications_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_notifications_pending_createdat_index ON public.build_notifications USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: build_requested_reviewers_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_requested_reviewers_userid_index ON public.build_requested_reviewers USING btree ("userId");


--
-- Name: build_reviews_buildid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_reviews_buildid_createdat_index ON public.build_reviews USING btree ("buildId", "createdAt" DESC);


--
-- Name: build_reviews_dismissedbyid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_reviews_dismissedbyid_index ON public.build_reviews USING btree ("dismissedById");


--
-- Name: build_reviews_pending_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX build_reviews_pending_unique ON public.build_reviews USING btree ("buildId", "userId") WHERE ((state = 'pending'::text) AND ("dismissedAt" IS NULL));


--
-- Name: build_reviews_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX build_reviews_userid_index ON public.build_reviews USING btree ("userId");


--
-- Name: build_shards_buildid_nonce_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX build_shards_buildid_nonce_unique ON public.build_shards USING btree ("buildId", nonce);


--
-- Name: builds_basescreenshotbucketid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_basescreenshotbucketid_index ON public.builds USING btree ("baseScreenshotBucketId");


--
-- Name: builds_comparescreenshotbucketid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_comparescreenshotbucketid_index ON public.builds USING btree ("compareScreenshotBucketId");


--
-- Name: builds_externalid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_externalid_index ON public.builds USING btree ("externalId");


--
-- Name: builds_githubpullrequestid_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_githubpullrequestid_idx ON public.builds USING btree ("githubPullRequestId") WHERE ("githubPullRequestId" IS NOT NULL);


--
-- Name: builds_originpullrequestid_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_originpullrequestid_idx ON public.builds USING btree ("originPullRequestId") WHERE ("originPullRequestId" IS NOT NULL);


--
-- Name: builds_pending_finalizedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_pending_finalizedat_index ON public.builds USING btree ("finalizedAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: builds_prheadcommit_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_prheadcommit_idx ON public.builds USING btree ("prHeadCommit") WHERE ("prHeadCommit" IS NOT NULL);


--
-- Name: builds_project_type_name_createdat_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_project_type_name_createdat_id_idx ON public.builds USING btree ("projectId", type, name, "createdAt" DESC, id);


--
-- Name: builds_projectid_comparescreenshotbucketid_name_createdat_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_comparescreenshotbucketid_name_createdat_idx ON public.builds USING btree ("projectId", "compareScreenshotBucketId", name, "createdAt" DESC) INCLUDE (id, "prHeadCommit");


--
-- Name: builds_projectid_createdat_number_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_createdat_number_idx ON public.builds USING btree ("projectId", "createdAt" DESC, number DESC);


--
-- Name: builds_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_index ON public.builds USING btree ("projectId");


--
-- Name: builds_projectid_name_createdat_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_name_createdat_idx ON public.builds USING btree ("projectId", name, "createdAt" DESC) INCLUDE (id, "prHeadCommit", "compareScreenshotBucketId");


--
-- Name: builds_projectid_number_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX builds_projectid_number_unique ON public.builds USING btree ("projectId", number);


--
-- Name: builds_projectid_prheadcommit_name_createdat_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_prheadcommit_name_createdat_idx ON public.builds USING btree ("projectId", "prHeadCommit", name, "createdAt" DESC) INCLUDE (id, "compareScreenshotBucketId") WHERE ("prHeadCommit" IS NOT NULL);


--
-- Name: builds_projectid_prheadcommit_pattern_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_projectid_prheadcommit_pattern_idx ON public.builds USING btree ("projectId", "prHeadCommit" varchar_pattern_ops) WHERE ("prHeadCommit" IS NOT NULL);


--
-- Name: builds_runid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX builds_runid_index ON public.builds USING btree ("runId");


--
-- Name: change_explanation_diffs_screenshotdiffid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX change_explanation_diffs_screenshotdiffid_index ON public.change_explanation_diffs USING btree ("screenshotDiffId");


--
-- Name: change_explanations_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX change_explanations_buildid_index ON public.change_explanations USING btree ("buildId");


--
-- Name: closed_accounts_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX closed_accounts_createdat_index ON public.closed_accounts USING btree ("createdAt");


--
-- Name: comment_mentions_mentionedbuildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comment_mentions_mentionedbuildid_index ON public.comment_mentions USING btree ("mentionedBuildId") WHERE ("mentionedBuildId" IS NOT NULL);


--
-- Name: comment_mentions_mentionedscreenshotdiffid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comment_mentions_mentionedscreenshotdiffid_index ON public.comment_mentions USING btree ("mentionedScreenshotDiffId") WHERE ("mentionedScreenshotDiffId" IS NOT NULL);


--
-- Name: comment_mentions_mentionedtestid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comment_mentions_mentionedtestid_index ON public.comment_mentions USING btree ("mentionedTestId") WHERE ("mentionedTestId" IS NOT NULL);


--
-- Name: comment_mentions_mentioneduserid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comment_mentions_mentioneduserid_createdat_index ON public.comment_mentions USING btree ("mentionedUserId", "createdAt");


--
-- Name: comment_notifications_subscriptions_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comment_notifications_subscriptions_userid_index ON public.comment_notifications_subscriptions USING btree ("userId");


--
-- Name: comments_buildid_createdat_active_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_buildid_createdat_active_index ON public.comments USING btree ("buildId", "createdAt") WHERE ("deletedAt" IS NULL);


--
-- Name: comments_buildid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_buildid_createdat_index ON public.comments USING btree ("buildId", "createdAt");


--
-- Name: comments_buildreviewid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_buildreviewid_index ON public.comments USING btree ("buildReviewId") WHERE ("buildReviewId" IS NOT NULL);


--
-- Name: comments_mediaid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_mediaid_createdat_index ON public.comments USING btree ("mediaId", "createdAt");


--
-- Name: comments_mediaversionid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_mediaversionid_index ON public.comments USING btree ("mediaVersionId") WHERE ("mediaVersionId" IS NOT NULL);


--
-- Name: comments_screenshotdiffid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_screenshotdiffid_index ON public.comments USING btree ("screenshotDiffId");


--
-- Name: comments_testid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_testid_createdat_index ON public.comments USING btree ("testId", "createdAt");


--
-- Name: comments_threadid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX comments_threadid_index ON public.comments USING btree ("threadId") WHERE ("threadId" IS NOT NULL);


--
-- Name: commits_pending_createdat_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX commits_pending_createdat_idx ON public.commits USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: deployment_aliases_deploymentid_type_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX deployment_aliases_deploymentid_type_index ON public.deployment_aliases USING btree ("deploymentId", type);


--
-- Name: deployment_notifications_deploymentid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX deployment_notifications_deploymentid_index ON public.deployment_notifications USING btree ("deploymentId");


--
-- Name: deployment_notifications_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX deployment_notifications_pending_createdat_index ON public.deployment_notifications USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: deployments_projectid_commitsha_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX deployments_projectid_commitsha_index ON public.deployments USING btree ("projectId", "commitSha");


--
-- Name: deployments_projectid_environment_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX deployments_projectid_environment_index ON public.deployments USING btree ("projectId", environment);


--
-- Name: github_account_members_githubaccountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_account_members_githubaccountid_index ON public.github_account_members USING btree ("githubAccountId");


--
-- Name: github_account_members_githubmemberid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_account_members_githubmemberid_index ON public.github_account_members USING btree ("githubMemberId");


--
-- Name: github_accounts_type_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_accounts_type_index ON public.github_accounts USING btree (type);


--
-- Name: github_pull_requests_githubrepositoryid_baseref_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_pull_requests_githubrepositoryid_baseref_index ON public.github_pull_requests USING btree ("githubRepositoryId", "baseRef") WHERE (state = 'open'::text);


--
-- Name: github_pull_requests_githubrepositoryid_headref_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_pull_requests_githubrepositoryid_headref_index ON public.github_pull_requests USING btree ("githubRepositoryId", "headRef");


--
-- Name: github_pull_requests_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_pull_requests_pending_createdat_index ON public.github_pull_requests USING btree ("createdAt") WHERE (("jobStatus")::text = 'pending'::text);


--
-- Name: github_repositories_githubaccountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_repositories_githubaccountid_index ON public.github_repositories USING btree ("githubAccountId");


--
-- Name: github_repositories_name_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_repositories_name_index ON public.github_repositories USING btree (name);


--
-- Name: github_repository_installations_githubinstallationid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_repository_installations_githubinstallationid_index ON public.github_repository_installations USING btree ("githubInstallationId");


--
-- Name: github_repository_installations_githubrepositoryid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_repository_installations_githubrepositoryid_index ON public.github_repository_installations USING btree ("githubRepositoryId");


--
-- Name: github_synchronizations_githubinstallationid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_synchronizations_githubinstallationid_index ON public.github_synchronizations USING btree ("githubInstallationId");


--
-- Name: github_synchronizations_jobstatus_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_synchronizations_jobstatus_index ON public.github_synchronizations USING btree ("jobStatus");


--
-- Name: github_synchronizations_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX github_synchronizations_pending_createdat_index ON public.github_synchronizations USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: ignored_changes_testid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX ignored_changes_testid_index ON public.ignored_changes USING btree ("testId");


--
-- Name: media_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_buildid_index ON public.media USING btree ("buildId") WHERE ("buildId" IS NOT NULL);


--
-- Name: media_diffs_aftermediaversionid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_diffs_aftermediaversionid_index ON public.media_diffs USING btree ("afterMediaVersionId");


--
-- Name: media_diffs_key_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_diffs_key_index ON public.media_diffs USING btree (key);


--
-- Name: media_githubpullrequestid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_githubpullrequestid_index ON public.media USING btree ("githubPullRequestId");


--
-- Name: media_identity_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX media_identity_unique ON public.media USING btree ("projectId", COALESCE("githubPullRequestId", (0)::bigint), (
CASE
    WHEN ("githubPullRequestId" IS NULL) THEN COALESCE(branch, ''::character varying)
    ELSE ''::character varying
END), name, COALESCE(state, ''::character varying));


--
-- Name: media_projectid_branch_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_projectid_branch_index ON public.media USING btree ("projectId", branch);


--
-- Name: media_projectid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_projectid_createdat_index ON public.media USING btree ("projectId", "createdAt");


--
-- Name: media_screenshotdiffid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_screenshotdiffid_index ON public.media USING btree ("screenshotDiffId") WHERE ("screenshotDiffId" IS NOT NULL);


--
-- Name: media_versions_expiresat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_versions_expiresat_index ON public.media_versions USING btree ("expiresAt");


--
-- Name: media_versions_key_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_versions_key_index ON public.media_versions USING btree (key);


--
-- Name: media_versions_media_number_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_versions_media_number_idx ON public.media_versions USING btree ("mediaId", number DESC);


--
-- Name: media_versions_uploaded_at_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX media_versions_uploaded_at_idx ON public.media_versions USING btree ("uploadedAt") WHERE ("uploadedAt" IS NOT NULL);


--
-- Name: notification_messages_externalid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_messages_externalid_index ON public.notification_messages USING btree ("externalId");


--
-- Name: notification_messages_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_messages_userid_index ON public.notification_messages USING btree ("userId");


--
-- Name: notification_messages_workflowid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_messages_workflowid_index ON public.notification_messages USING btree ("workflowId");


--
-- Name: notification_workflow_recipients_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_workflow_recipients_userid_index ON public.notification_workflow_recipients USING btree ("userId");


--
-- Name: notification_workflow_recipients_workflowid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_workflow_recipients_workflowid_index ON public.notification_workflow_recipients USING btree ("workflowId");


--
-- Name: notification_workflows_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notification_workflows_pending_createdat_index ON public.notification_workflows USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: oauth_access_tokens_oauthgrantid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX oauth_access_tokens_oauthgrantid_index ON public.oauth_access_tokens USING btree ("oauthGrantId");


--
-- Name: oauth_clients_createdbyuserid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX oauth_clients_createdbyuserid_index ON public.oauth_clients USING btree ("createdByUserId");


--
-- Name: oauth_grants_oauthclientid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX oauth_grants_oauthclientid_index ON public.oauth_grants USING btree ("oauthClientId");


--
-- Name: oauth_grants_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX oauth_grants_userid_index ON public.oauth_grants USING btree ("userId");


--
-- Name: oauth_refresh_tokens_oauthgrantid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX oauth_refresh_tokens_oauthgrantid_index ON public.oauth_refresh_tokens USING btree ("oauthGrantId");


--
-- Name: origin_pull_requests_originrepositoryid_baseref_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX origin_pull_requests_originrepositoryid_baseref_index ON public.origin_pull_requests USING btree ("originRepositoryId", "baseRef") WHERE (state = 'open'::text);


--
-- Name: origin_pull_requests_originrepositoryid_headref_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX origin_pull_requests_originrepositoryid_headref_index ON public.origin_pull_requests USING btree ("originRepositoryId", "headRef");


--
-- Name: origin_pull_requests_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX origin_pull_requests_pending_createdat_index ON public.origin_pull_requests USING btree ("createdAt") WHERE (("jobStatus")::text = 'pending'::text);


--
-- Name: origin_repositories_origininstallationid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX origin_repositories_origininstallationid_index ON public.origin_repositories USING btree ("originInstallationId");


--
-- Name: plans_githubid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX plans_githubid_index ON public.plans USING btree ("githubPlanId");


--
-- Name: project_domains_pending_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_domains_pending_index ON public.project_domains USING btree ("lastCheckedAt") WHERE (status = 'pending'::text);


--
-- Name: project_domains_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_domains_projectid_index ON public.project_domains USING btree ("projectId");


--
-- Name: project_events_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_events_createdat_index ON public.project_events USING btree ("createdAt");


--
-- Name: project_events_projectid_id_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_events_projectid_id_index ON public.project_events USING btree ("projectId", id);


--
-- Name: project_token_projects_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_token_projects_projectid_index ON public.project_token_projects USING btree ("projectId");


--
-- Name: project_tokens_accountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_tokens_accountid_index ON public.project_tokens USING btree ("accountId");


--
-- Name: project_tokens_exposed_at_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_tokens_exposed_at_index ON public.project_tokens USING btree ("exposedAt") WHERE ("exposedAt" IS NOT NULL);


--
-- Name: project_users_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_users_projectid_index ON public.project_users USING btree ("projectId");


--
-- Name: project_users_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX project_users_userid_index ON public.project_users USING btree ("userId");


--
-- Name: projects_accountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_accountid_index ON public.projects USING btree ("accountId");


--
-- Name: projects_deletedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_deletedat_index ON public.projects USING btree ("deletedAt") WHERE ("deletedAt" IS NOT NULL);


--
-- Name: projects_githubrepositoryid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_githubrepositoryid_index ON public.projects USING btree ("githubRepositoryId");


--
-- Name: projects_gitlabprojectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_gitlabprojectid_index ON public.projects USING btree ("gitlabProjectId");


--
-- Name: projects_name_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_name_index ON public.projects USING btree (name);


--
-- Name: projects_originrepositoryid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX projects_originrepositoryid_index ON public.projects USING btree ("originRepositoryId");


--
-- Name: screenshot_buckets_commit_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_commit_index ON public.screenshot_buckets USING btree (commit);


--
-- Name: screenshot_buckets_createdat; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_createdat ON public.screenshot_buckets USING btree ("createdAt");


--
-- Name: screenshot_buckets_name_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_name_index ON public.screenshot_buckets USING btree (name);


--
-- Name: screenshot_buckets_projectid_billedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_billedat_index ON public.screenshot_buckets USING btree ("projectId", COALESCE("completedAt", "createdAt")) INCLUDE ("screenshotCount", "storybookScreenshotCount", "completedAt", "createdAt");


--
-- Name: screenshot_buckets_projectid_branch_name_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_branch_name_idx ON public.screenshot_buckets USING btree ("projectId", branch, name);


--
-- Name: screenshot_buckets_projectid_branch_trgm_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_branch_trgm_idx ON public.screenshot_buckets USING gin ("projectId", branch public.gin_trgm_ops);


--
-- Name: screenshot_buckets_projectid_commit_pattern_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_commit_pattern_idx ON public.screenshot_buckets USING btree ("projectId", commit varchar_pattern_ops);


--
-- Name: screenshot_buckets_projectid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_createdat_index ON public.screenshot_buckets USING btree ("projectId", "createdAt") INCLUDE ("screenshotCount", "storybookScreenshotCount");


--
-- Name: screenshot_buckets_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_index ON public.screenshot_buckets USING btree ("projectId");


--
-- Name: screenshot_buckets_projectid_open_uploads_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_buckets_projectid_open_uploads_index ON public.screenshot_buckets USING btree ("projectId", "lastUploadAt") INCLUDE ("uploadedScreenshotCount", "uploadedStorybookScreenshotCount") WHERE ((complete = false) AND ("lastUploadAt" IS NOT NULL));


--
-- Name: screenshot_diff_reviews_screenshotdiffid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diff_reviews_screenshotdiffid_index ON public.screenshot_diff_reviews USING btree ("screenshotDiffId");


--
-- Name: screenshot_diffs_alignedfileid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_alignedfileid_index ON public.screenshot_diffs USING btree ("alignedFileId") WHERE ("alignedFileId" IS NOT NULL);


--
-- Name: screenshot_diffs_basescreenshotid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_basescreenshotid_index ON public.screenshot_diffs USING btree ("baseScreenshotId");


--
-- Name: screenshot_diffs_buildid_active_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_buildid_active_idx ON public.screenshot_diffs USING btree ("buildId") INCLUDE ("testId", "compareScreenshotId") WHERE ("testId" IS NOT NULL);


--
-- Name: screenshot_diffs_buildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_buildid_index ON public.screenshot_diffs USING btree ("buildId");


--
-- Name: screenshot_diffs_comparescreenshotid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_comparescreenshotid_index ON public.screenshot_diffs USING btree ("compareScreenshotId");


--
-- Name: screenshot_diffs_fileid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_fileid_index ON public.screenshot_diffs USING btree ("fileId");


--
-- Name: screenshot_diffs_jobstatus_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_jobstatus_index ON public.screenshot_diffs USING btree ("jobStatus");


--
-- Name: screenshot_diffs_test_id_id_desc_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_test_id_id_desc_idx ON public.screenshot_diffs USING btree ("testId", id DESC);


--
-- Name: screenshot_diffs_testid_createdat_desc_cmp_notnull_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_testid_createdat_desc_cmp_notnull_idx ON public.screenshot_diffs USING btree ("testId", "createdAt" DESC) INCLUDE ("compareScreenshotId") WHERE ("compareScreenshotId" IS NOT NULL);


--
-- Name: screenshot_diffs_testid_fingerprint_id_desc_notnull_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_testid_fingerprint_id_desc_notnull_idx ON public.screenshot_diffs USING btree ("testId", fingerprint, id DESC) WHERE ("fileId" IS NOT NULL);


--
-- Name: screenshot_diffs_testid_id_with_file_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshot_diffs_testid_id_with_file_idx ON public.screenshot_diffs USING btree ("testId", id) WHERE ("fileId" IS NOT NULL);


--
-- Name: screenshots_buildshardid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_buildshardid_index ON public.screenshots USING btree ("buildShardId");


--
-- Name: screenshots_fileid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_fileid_index ON public.screenshots USING btree ("fileId");


--
-- Name: screenshots_id_has_parent_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_id_has_parent_idx ON public.screenshots USING btree (id) WHERE ("parentName" IS NOT NULL);


--
-- Name: screenshots_name_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_name_index ON public.screenshots USING btree (name);


--
-- Name: screenshots_playwrighttracefileid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_playwrighttracefileid_index ON public.screenshots USING btree ("playwrightTraceFileId");


--
-- Name: screenshots_s3id_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_s3id_index ON public.screenshots USING btree ("s3Id");


--
-- Name: screenshots_screenshotbucketid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_screenshotbucketid_index ON public.screenshots USING btree ("screenshotBucketId");


--
-- Name: screenshots_testid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX screenshots_testid_index ON public.screenshots USING btree ("testId");


--
-- Name: stripe_invoices_stripecreatedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX stripe_invoices_stripecreatedat_index ON public.stripe_invoices USING btree ("stripeCreatedAt");


--
-- Name: stripe_invoices_stripecustomerid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX stripe_invoices_stripecustomerid_index ON public.stripe_invoices USING btree ("stripeCustomerId");


--
-- Name: subscriptions_accountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX subscriptions_accountid_index ON public.subscriptions USING btree ("accountId");


--
-- Name: subscriptions_planid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX subscriptions_planid_index ON public.subscriptions USING btree ("planId");


--
-- Name: subscriptions_subscriberid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX subscriptions_subscriberid_index ON public.subscriptions USING btree ("subscriberId");


--
-- Name: team_domains_domain_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX team_domains_domain_index ON public.team_domains USING btree (domain);


--
-- Name: team_outreach_cancellation_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX team_outreach_cancellation_unique ON public.team_outreach USING btree ("subscriptionId") WHERE (type = 'cancellation'::text);


--
-- Name: team_outreach_enterprise_offer_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX team_outreach_enterprise_offer_unique ON public.team_outreach USING btree ("subscriptionId") WHERE (type = 'enterprise_offer'::text);


--
-- Name: team_outreach_teamid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX team_outreach_teamid_index ON public.team_outreach USING btree ("teamId");


--
-- Name: team_outreach_trial_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX team_outreach_trial_unique ON public.team_outreach USING btree ("teamId") WHERE (type = 'trial'::text);


--
-- Name: team_scim_users_teamid_lower_username_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX team_scim_users_teamid_lower_username_unique ON public.team_scim_users USING btree ("teamId", lower(("userName")::text));


--
-- Name: team_scim_users_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX team_scim_users_userid_index ON public.team_scim_users USING btree ("userId");


--
-- Name: team_users_teamid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX team_users_teamid_index ON public.team_users USING btree ("teamId");


--
-- Name: team_users_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX team_users_userid_index ON public.team_users USING btree ("userId");


--
-- Name: teams_ssogithubaccountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX teams_ssogithubaccountid_index ON public.teams USING btree ("ssoGithubAccountId");


--
-- Name: test_case_executions_testcaseid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_case_executions_testcaseid_createdat_index ON ONLY public.test_case_executions USING btree ("testCaseId", "createdAt");


--
-- Name: test_case_suites_testcaseid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_case_suites_testcaseid_index ON public.test_case_suites USING btree ("testCaseId");


--
-- Name: test_cases_projectid_file_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_cases_projectid_file_index ON public.test_cases USING btree ("projectId", file);


--
-- Name: test_duration_pins_testrunid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_duration_pins_testrunid_index ON public.test_duration_pins USING btree ("testRunId");


--
-- Name: test_notification_subscriptions_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_notification_subscriptions_userid_index ON public.test_notification_subscriptions USING btree ("userId");


--
-- Name: test_resolutions_projectid_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_resolutions_projectid_status_idx ON public.test_resolutions USING btree ("projectId", status);


--
-- Name: test_resolutions_regressedbuildid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_resolutions_regressedbuildid_index ON public.test_resolutions USING btree ("regressedBuildId") WHERE ("regressedBuildId" IS NOT NULL);


--
-- Name: test_result_daily_usage_date_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_result_daily_usage_date_index ON public.test_result_daily_usage USING btree (date);


--
-- Name: test_run_shards_pending_finalizedat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_run_shards_pending_finalizedat_index ON public.test_run_shards USING btree ("finalizedAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: test_runs_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_runs_createdat_index ON public.test_runs USING btree ("createdAt");


--
-- Name: test_runs_projectid_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_runs_projectid_createdat_index ON public.test_runs USING btree ("projectId", "createdAt");


--
-- Name: test_runs_projectid_name_commit_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_runs_projectid_name_commit_createdat_index ON public.test_runs USING btree ("projectId", name, commit, "createdAt");


--
-- Name: test_stats_fingerprints_testid_date_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX test_stats_fingerprints_testid_date_idx ON public.test_stats_fingerprints USING btree ("testId", date) INCLUDE (fingerprint, value);


--
-- Name: tests_projectid_buildname_createdat_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX tests_projectid_buildname_createdat_id_idx ON public.tests USING btree ("projectId", "buildName", "createdAt" DESC, id DESC);


--
-- Name: tests_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX tests_projectid_index ON public.tests USING btree ("projectId");


--
-- Name: user_access_tokens_exposed_at_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX user_access_tokens_exposed_at_index ON public.user_access_tokens USING btree ("exposedAt") WHERE ("exposedAt" IS NOT NULL);


--
-- Name: user_access_tokens_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX user_access_tokens_userid_index ON public.user_access_tokens USING btree ("userId");


--
-- Name: user_notification_preferences_userid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX user_notification_preferences_userid_index ON public.user_notification_preferences USING btree ("userId");


--
-- Name: user_passkeys_user; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX user_passkeys_user ON public.user_passkeys USING btree ("userId");


--
-- Name: user_sessions_active_user; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX user_sessions_active_user ON public.user_sessions USING btree ("userId") WHERE ("revokedAt" IS NULL);


--
-- Name: users_googleuserid_fk_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX users_googleuserid_fk_index ON public.users USING btree ("googleUserId");


--
-- Name: webhook_deliveries_eventid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX webhook_deliveries_eventid_index ON public.webhook_deliveries USING btree ("eventId");


--
-- Name: webhook_deliveries_pending_createdat_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX webhook_deliveries_pending_createdat_index ON public.webhook_deliveries USING btree ("createdAt") WHERE ("jobStatus" = 'pending'::public.job_status);


--
-- Name: webhook_deliveries_webhookid_id_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX webhook_deliveries_webhookid_id_index ON public.webhook_deliveries USING btree ("webhookId", id);


--
-- Name: webhook_projects_projectid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX webhook_projects_projectid_index ON public.webhook_projects USING btree ("projectId");


--
-- Name: webhooks_accountid_index; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX webhooks_accountid_index ON public.webhooks USING btree ("accountId");


--
-- Name: accounts accounts_forcedplanid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_forcedplanid_foreign FOREIGN KEY ("forcedPlanId") REFERENCES public.plans(id);


--
-- Name: accounts accounts_githubaccountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_githubaccountid_foreign FOREIGN KEY ("githubAccountId") REFERENCES public.github_accounts(id);


--
-- Name: accounts accounts_githublightinstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_githublightinstallationid_foreign FOREIGN KEY ("githubLightInstallationId") REFERENCES public.github_installations(id);


--
-- Name: accounts accounts_origininstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_origininstallationid_foreign FOREIGN KEY ("originInstallationId") REFERENCES public.origin_installations(id);


--
-- Name: accounts accounts_slackinstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_slackinstallationid_foreign FOREIGN KEY ("slackInstallationId") REFERENCES public.slack_installations(id);


--
-- Name: accounts accounts_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id);


--
-- Name: accounts accounts_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: audit_trails audit_trails_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id);


--
-- Name: audit_trails audit_trails_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE SET NULL;


--
-- Name: audit_trails audit_trails_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: audit_trails audit_trails_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: audit_trails audit_trails_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.audit_trails
    ADD CONSTRAINT audit_trails_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: automation_action_runs automation_action_runs_automationrunid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_action_runs
    ADD CONSTRAINT automation_action_runs_automationrunid_foreign FOREIGN KEY ("automationRunId") REFERENCES public.automation_runs(id);


--
-- Name: automation_email_subscriptions automation_email_subscriptions_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_email_subscriptions
    ADD CONSTRAINT automation_email_subscriptions_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: automation_rules automation_rules_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_rules
    ADD CONSTRAINT automation_rules_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: automation_runs automation_runs_automationruleid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_automationruleid_foreign FOREIGN KEY ("automationRuleId") REFERENCES public.automation_rules(id);


--
-- Name: automation_runs automation_runs_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id);


--
-- Name: automation_runs automation_runs_buildreviewid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_buildreviewid_foreign FOREIGN KEY ("buildReviewId") REFERENCES public.build_reviews(id);


--
-- Name: automation_runs automation_runs_projecteventid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_projecteventid_foreign FOREIGN KEY ("projectEventId") REFERENCES public.project_events(id) ON DELETE SET NULL;


--
-- Name: automation_runs automation_runs_testresolutionid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.automation_runs
    ADD CONSTRAINT automation_runs_testresolutionid_foreign FOREIGN KEY ("testResolutionId") REFERENCES public.test_resolutions(id) ON DELETE SET NULL;


--
-- Name: billable_test_run_usage billable_test_run_usage_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.billable_test_run_usage
    ADD CONSTRAINT billable_test_run_usage_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: build_merge_queue_gh_pull_requests build_merge_queue_gh_pull_requests_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_merge_queue_gh_pull_requests
    ADD CONSTRAINT build_merge_queue_gh_pull_requests_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: build_merge_queue_gh_pull_requests build_merge_queue_gh_pull_requests_githubpullrequestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_merge_queue_gh_pull_requests
    ADD CONSTRAINT build_merge_queue_gh_pull_requests_githubpullrequestid_foreign FOREIGN KEY ("githubPullRequestId") REFERENCES public.github_pull_requests(id) ON DELETE CASCADE;


--
-- Name: build_notification_subscriptions build_notification_subscriptions_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notification_subscriptions
    ADD CONSTRAINT build_notification_subscriptions_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: build_notification_subscriptions build_notification_subscriptions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notification_subscriptions
    ADD CONSTRAINT build_notification_subscriptions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: build_notifications build_notifications_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_notifications
    ADD CONSTRAINT build_notifications_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id);


--
-- Name: build_requested_reviewers build_requested_reviewers_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_requested_reviewers
    ADD CONSTRAINT build_requested_reviewers_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: build_requested_reviewers build_requested_reviewers_requestedbyid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_requested_reviewers
    ADD CONSTRAINT build_requested_reviewers_requestedbyid_foreign FOREIGN KEY ("requestedById") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: build_requested_reviewers build_requested_reviewers_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_requested_reviewers
    ADD CONSTRAINT build_requested_reviewers_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: build_reviews build_reviews_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_reviews
    ADD CONSTRAINT build_reviews_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id);


--
-- Name: build_reviews build_reviews_dismissedbyid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_reviews
    ADD CONSTRAINT build_reviews_dismissedbyid_foreign FOREIGN KEY ("dismissedById") REFERENCES public.users(id);


--
-- Name: build_reviews build_reviews_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_reviews
    ADD CONSTRAINT build_reviews_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: build_shards build_shards_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.build_shards
    ADD CONSTRAINT build_shards_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id);


--
-- Name: builds builds_basescreenshotbucketid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_basescreenshotbucketid_foreign FOREIGN KEY ("baseScreenshotBucketId") REFERENCES public.screenshot_buckets(id);


--
-- Name: builds builds_comparescreenshotbucketid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_comparescreenshotbucketid_foreign FOREIGN KEY ("compareScreenshotBucketId") REFERENCES public.screenshot_buckets(id);


--
-- Name: builds builds_githubpullrequestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_githubpullrequestid_foreign FOREIGN KEY ("githubPullRequestId") REFERENCES public.github_pull_requests(id);


--
-- Name: builds builds_originpullrequestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_originpullrequestid_foreign FOREIGN KEY ("originPullRequestId") REFERENCES public.origin_pull_requests(id);


--
-- Name: builds builds_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.builds
    ADD CONSTRAINT builds_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: change_explanation_diffs change_explanation_diffs_changeexplanationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanation_diffs
    ADD CONSTRAINT change_explanation_diffs_changeexplanationid_foreign FOREIGN KEY ("changeExplanationId") REFERENCES public.change_explanations(id) ON DELETE CASCADE;


--
-- Name: change_explanation_diffs change_explanation_diffs_screenshotdiffid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanation_diffs
    ADD CONSTRAINT change_explanation_diffs_screenshotdiffid_foreign FOREIGN KEY ("screenshotDiffId") REFERENCES public.screenshot_diffs(id) ON DELETE CASCADE;


--
-- Name: change_explanations change_explanations_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanations
    ADD CONSTRAINT change_explanations_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: change_explanations change_explanations_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.change_explanations
    ADD CONSTRAINT change_explanations_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: comment_mentions comment_mentions_commentid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_commentid_foreign FOREIGN KEY ("commentId") REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_mentions comment_mentions_mentionedbuildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_mentionedbuildid_foreign FOREIGN KEY ("mentionedBuildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: comment_mentions comment_mentions_mentionedscreenshotdiffid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_mentionedscreenshotdiffid_foreign FOREIGN KEY ("mentionedScreenshotDiffId") REFERENCES public.screenshot_diffs(id) ON DELETE CASCADE;


--
-- Name: comment_mentions comment_mentions_mentionedtestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_mentionedtestid_foreign FOREIGN KEY ("mentionedTestId") REFERENCES public.tests(id) ON DELETE CASCADE;


--
-- Name: comment_mentions comment_mentions_mentioneduserid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_mentioneduserid_foreign FOREIGN KEY ("mentionedUserId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: comment_notifications_subscriptions comment_notifications_subscriptions_commentid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_notifications_subscriptions
    ADD CONSTRAINT comment_notifications_subscriptions_commentid_foreign FOREIGN KEY ("commentId") REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_notifications_subscriptions comment_notifications_subscriptions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_notifications_subscriptions
    ADD CONSTRAINT comment_notifications_subscriptions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: comment_reactions comment_reactions_commentid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_commentid_foreign FOREIGN KEY ("commentId") REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_reactions comment_reactions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: comments comments_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE CASCADE;


--
-- Name: comments comments_buildreviewid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_buildreviewid_foreign FOREIGN KEY ("buildReviewId") REFERENCES public.build_reviews(id) ON DELETE CASCADE;


--
-- Name: comments comments_mediaid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_mediaid_foreign FOREIGN KEY ("mediaId") REFERENCES public.media(id) ON DELETE CASCADE;


--
-- Name: comments comments_mediaversionid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_mediaversionid_foreign FOREIGN KEY ("mediaVersionId") REFERENCES public.media_versions(id) ON DELETE SET NULL;


--
-- Name: comments comments_screenshotdiffid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_screenshotdiffid_foreign FOREIGN KEY ("screenshotDiffId") REFERENCES public.screenshot_diffs(id) ON DELETE CASCADE;


--
-- Name: comments comments_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id) ON DELETE CASCADE;


--
-- Name: comments comments_threadid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_threadid_foreign FOREIGN KEY ("threadId") REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comments comments_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: commits commits_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.commits
    ADD CONSTRAINT commits_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: deployment_aliases deployment_aliases_deploymentid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_aliases
    ADD CONSTRAINT deployment_aliases_deploymentid_foreign FOREIGN KEY ("deploymentId") REFERENCES public.deployments(id) ON DELETE CASCADE;


--
-- Name: deployment_notifications deployment_notifications_deploymentid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployment_notifications
    ADD CONSTRAINT deployment_notifications_deploymentid_foreign FOREIGN KEY ("deploymentId") REFERENCES public.deployments(id) ON DELETE CASCADE;


--
-- Name: deployments deployments_githubpullrequestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployments
    ADD CONSTRAINT deployments_githubpullrequestid_foreign FOREIGN KEY ("githubPullRequestId") REFERENCES public.github_pull_requests(id);


--
-- Name: deployments deployments_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.deployments
    ADD CONSTRAINT deployments_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: discord_webhooks discord_webhooks_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.discord_webhooks
    ADD CONSTRAINT discord_webhooks_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: github_account_members github_account_members_githubaccountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_account_members
    ADD CONSTRAINT github_account_members_githubaccountid_foreign FOREIGN KEY ("githubAccountId") REFERENCES public.github_accounts(id);


--
-- Name: github_account_members github_account_members_githubmemberid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_account_members
    ADD CONSTRAINT github_account_members_githubmemberid_foreign FOREIGN KEY ("githubMemberId") REFERENCES public.github_accounts(id);


--
-- Name: github_pull_requests github_pull_requests_creatorid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_pull_requests
    ADD CONSTRAINT github_pull_requests_creatorid_foreign FOREIGN KEY ("creatorId") REFERENCES public.github_accounts(id);


--
-- Name: github_pull_requests github_pull_requests_githubrepositoryid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_pull_requests
    ADD CONSTRAINT github_pull_requests_githubrepositoryid_foreign FOREIGN KEY ("githubRepositoryId") REFERENCES public.github_repositories(id);


--
-- Name: github_repositories github_repositories_githubaccountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repositories
    ADD CONSTRAINT github_repositories_githubaccountid_foreign FOREIGN KEY ("githubAccountId") REFERENCES public.github_accounts(id);


--
-- Name: github_repository_installations github_repository_installations_githubinstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repository_installations
    ADD CONSTRAINT github_repository_installations_githubinstallationid_foreign FOREIGN KEY ("githubInstallationId") REFERENCES public.github_installations(id);


--
-- Name: github_repository_installations github_repository_installations_githubrepositoryid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_repository_installations
    ADD CONSTRAINT github_repository_installations_githubrepositoryid_foreign FOREIGN KEY ("githubRepositoryId") REFERENCES public.github_repositories(id);


--
-- Name: github_synchronizations github_synchronizations_githubinstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.github_synchronizations
    ADD CONSTRAINT github_synchronizations_githubinstallationid_foreign FOREIGN KEY ("githubInstallationId") REFERENCES public.github_installations(id);


--
-- Name: ignored_changes ignored_changes_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ignored_changes
    ADD CONSTRAINT ignored_changes_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: ignored_changes ignored_changes_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ignored_changes
    ADD CONSTRAINT ignored_changes_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: media media_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id) ON DELETE SET NULL;


--
-- Name: media media_createdbyuserid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_createdbyuserid_foreign FOREIGN KEY ("createdByUserId") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: media_diffs media_diffs_aftermediaversionid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_diffs
    ADD CONSTRAINT media_diffs_aftermediaversionid_foreign FOREIGN KEY ("afterMediaVersionId") REFERENCES public.media_versions(id) ON DELETE CASCADE;


--
-- Name: media_diffs media_diffs_beforemediaversionid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_diffs
    ADD CONSTRAINT media_diffs_beforemediaversionid_foreign FOREIGN KEY ("beforeMediaVersionId") REFERENCES public.media_versions(id) ON DELETE CASCADE;


--
-- Name: media media_githubpullrequestid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_githubpullrequestid_foreign FOREIGN KEY ("githubPullRequestId") REFERENCES public.github_pull_requests(id) ON DELETE SET NULL;


--
-- Name: media media_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: media media_screenshotdiffid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_screenshotdiffid_foreign FOREIGN KEY ("screenshotDiffId") REFERENCES public.screenshot_diffs(id) ON DELETE SET NULL;


--
-- Name: media_versions media_versions_createdbyuserid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_versions
    ADD CONSTRAINT media_versions_createdbyuserid_foreign FOREIGN KEY ("createdByUserId") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: media_versions media_versions_mediaid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.media_versions
    ADD CONSTRAINT media_versions_mediaid_foreign FOREIGN KEY ("mediaId") REFERENCES public.media(id) ON DELETE CASCADE;


--
-- Name: ms_teams_webhooks ms_teams_webhooks_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.ms_teams_webhooks
    ADD CONSTRAINT ms_teams_webhooks_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: notification_messages notification_messages_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_messages
    ADD CONSTRAINT notification_messages_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: notification_messages notification_messages_workflowid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_messages
    ADD CONSTRAINT notification_messages_workflowid_foreign FOREIGN KEY ("workflowId") REFERENCES public.notification_workflows(id);


--
-- Name: notification_workflow_recipients notification_workflow_recipients_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflow_recipients
    ADD CONSTRAINT notification_workflow_recipients_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: notification_workflow_recipients notification_workflow_recipients_workflowid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.notification_workflow_recipients
    ADD CONSTRAINT notification_workflow_recipients_workflowid_foreign FOREIGN KEY ("workflowId") REFERENCES public.notification_workflows(id);


--
-- Name: oauth_access_tokens oauth_access_tokens_oauthgrantid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_access_tokens
    ADD CONSTRAINT oauth_access_tokens_oauthgrantid_foreign FOREIGN KEY ("oauthGrantId") REFERENCES public.oauth_grants(id) ON DELETE CASCADE;


--
-- Name: oauth_clients oauth_clients_createdbyuserid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_createdbyuserid_foreign FOREIGN KEY ("createdByUserId") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oauth_grant_accounts oauth_grant_accounts_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grant_accounts
    ADD CONSTRAINT oauth_grant_accounts_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: oauth_grant_accounts oauth_grant_accounts_oauthgrantid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grant_accounts
    ADD CONSTRAINT oauth_grant_accounts_oauthgrantid_foreign FOREIGN KEY ("oauthGrantId") REFERENCES public.oauth_grants(id) ON DELETE CASCADE;


--
-- Name: oauth_grants oauth_grants_oauthclientid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_oauthclientid_foreign FOREIGN KEY ("oauthClientId") REFERENCES public.oauth_clients(id) ON DELETE CASCADE;


--
-- Name: oauth_grants oauth_grants_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_oauthgrantid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_oauthgrantid_foreign FOREIGN KEY ("oauthGrantId") REFERENCES public.oauth_grants(id) ON DELETE CASCADE;


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_replacedbytokenid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_replacedbytokenid_foreign FOREIGN KEY ("replacedByTokenId") REFERENCES public.oauth_refresh_tokens(id) ON DELETE SET NULL;


--
-- Name: origin_pull_requests origin_pull_requests_originrepositoryid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_pull_requests
    ADD CONSTRAINT origin_pull_requests_originrepositoryid_foreign FOREIGN KEY ("originRepositoryId") REFERENCES public.origin_repositories(id);


--
-- Name: origin_repositories origin_repositories_origininstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.origin_repositories
    ADD CONSTRAINT origin_repositories_origininstallationid_foreign FOREIGN KEY ("originInstallationId") REFERENCES public.origin_installations(id);


--
-- Name: project_domains project_domains_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_domains
    ADD CONSTRAINT project_domains_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: project_events project_events_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_events
    ADD CONSTRAINT project_events_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: project_token_projects project_token_projects_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_token_projects
    ADD CONSTRAINT project_token_projects_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: project_token_projects project_token_projects_projecttokenid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_token_projects
    ADD CONSTRAINT project_token_projects_projecttokenid_foreign FOREIGN KEY ("projectTokenId") REFERENCES public.project_tokens(id) ON DELETE CASCADE;


--
-- Name: project_tokens project_tokens_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_tokens
    ADD CONSTRAINT project_tokens_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: project_tokens project_tokens_createdbyid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_tokens
    ADD CONSTRAINT project_tokens_createdbyid_foreign FOREIGN KEY ("createdById") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: project_users project_users_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_users
    ADD CONSTRAINT project_users_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: project_users project_users_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.project_users
    ADD CONSTRAINT project_users_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: projects projects_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id);


--
-- Name: projects projects_githubrepositoryid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_githubrepositoryid_foreign FOREIGN KEY ("githubRepositoryId") REFERENCES public.github_repositories(id);


--
-- Name: projects projects_gitlabprojectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_gitlabprojectid_foreign FOREIGN KEY ("gitlabProjectId") REFERENCES public.gitlab_projects(id);


--
-- Name: projects projects_originrepositoryid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_originrepositoryid_foreign FOREIGN KEY ("originRepositoryId") REFERENCES public.origin_repositories(id);


--
-- Name: screenshot_buckets screenshot_buckets_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_buckets
    ADD CONSTRAINT screenshot_buckets_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: screenshot_diff_reviews screenshot_diff_reviews_buildreviewid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diff_reviews
    ADD CONSTRAINT screenshot_diff_reviews_buildreviewid_foreign FOREIGN KEY ("buildReviewId") REFERENCES public.build_reviews(id);


--
-- Name: screenshot_diff_reviews screenshot_diff_reviews_screenshotdiffid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diff_reviews
    ADD CONSTRAINT screenshot_diff_reviews_screenshotdiffid_foreign FOREIGN KEY ("screenshotDiffId") REFERENCES public.screenshot_diffs(id);


--
-- Name: screenshot_diffs screenshot_diffs_alignedfileid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_alignedfileid_foreign FOREIGN KEY ("alignedFileId") REFERENCES public.files(id);


--
-- Name: screenshot_diffs screenshot_diffs_basescreenshotid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_basescreenshotid_foreign FOREIGN KEY ("baseScreenshotId") REFERENCES public.screenshots(id);


--
-- Name: screenshot_diffs screenshot_diffs_buildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_buildid_foreign FOREIGN KEY ("buildId") REFERENCES public.builds(id);


--
-- Name: screenshot_diffs screenshot_diffs_comparescreenshotid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_comparescreenshotid_foreign FOREIGN KEY ("compareScreenshotId") REFERENCES public.screenshots(id);


--
-- Name: screenshot_diffs screenshot_diffs_fileid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_fileid_foreign FOREIGN KEY ("fileId") REFERENCES public.files(id);


--
-- Name: screenshot_diffs screenshot_diffs_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshot_diffs
    ADD CONSTRAINT screenshot_diffs_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: screenshots screenshots_buildshardid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_buildshardid_foreign FOREIGN KEY ("buildShardId") REFERENCES public.build_shards(id);


--
-- Name: screenshots screenshots_fileid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_fileid_foreign FOREIGN KEY ("fileId") REFERENCES public.files(id);


--
-- Name: screenshots screenshots_playwrighttracefileid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_playwrighttracefileid_foreign FOREIGN KEY ("playwrightTraceFileId") REFERENCES public.files(id);


--
-- Name: screenshots screenshots_screenshotbucketid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_screenshotbucketid_foreign FOREIGN KEY ("screenshotBucketId") REFERENCES public.screenshot_buckets(id);


--
-- Name: screenshots screenshots_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.screenshots
    ADD CONSTRAINT screenshots_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: slack_channels slack_channels_slackinstallationid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.slack_channels
    ADD CONSTRAINT slack_channels_slackinstallationid_foreign FOREIGN KEY ("slackInstallationId") REFERENCES public.slack_installations(id);


--
-- Name: staff_team_contacts staff_team_contacts_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.staff_team_contacts
    ADD CONSTRAINT staff_team_contacts_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id) ON DELETE CASCADE;


--
-- Name: staff_team_contacts staff_team_contacts_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.staff_team_contacts
    ADD CONSTRAINT staff_team_contacts_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: subscriptions subscriptions_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id);


--
-- Name: subscriptions subscriptions_planid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_planid_foreign FOREIGN KEY ("planId") REFERENCES public.plans(id);


--
-- Name: subscriptions subscriptions_subscriberid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_subscriberid_foreign FOREIGN KEY ("subscriberId") REFERENCES public.users(id);


--
-- Name: team_domains team_domains_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_domains
    ADD CONSTRAINT team_domains_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id) ON DELETE CASCADE;


--
-- Name: team_invites team_invites_invitedbyid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_invites
    ADD CONSTRAINT team_invites_invitedbyid_foreign FOREIGN KEY ("invitedById") REFERENCES public.users(id);


--
-- Name: team_invites team_invites_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_invites
    ADD CONSTRAINT team_invites_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id);


--
-- Name: team_outreach team_outreach_subscriptionid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_outreach
    ADD CONSTRAINT team_outreach_subscriptionid_foreign FOREIGN KEY ("subscriptionId") REFERENCES public.subscriptions(id) ON DELETE CASCADE;


--
-- Name: team_outreach team_outreach_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_outreach
    ADD CONSTRAINT team_outreach_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id) ON DELETE CASCADE;


--
-- Name: team_outreach team_outreach_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_outreach
    ADD CONSTRAINT team_outreach_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: team_saml_configs team_saml_configs_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_saml_configs
    ADD CONSTRAINT team_saml_configs_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: team_scim_tokens team_scim_tokens_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_tokens
    ADD CONSTRAINT team_scim_tokens_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id) ON DELETE CASCADE;


--
-- Name: team_scim_users team_scim_users_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_users
    ADD CONSTRAINT team_scim_users_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id) ON DELETE CASCADE;


--
-- Name: team_scim_users team_scim_users_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_scim_users
    ADD CONSTRAINT team_scim_users_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: team_users team_users_teamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_users
    ADD CONSTRAINT team_users_teamid_foreign FOREIGN KEY ("teamId") REFERENCES public.teams(id);


--
-- Name: team_users team_users_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_users
    ADD CONSTRAINT team_users_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id);


--
-- Name: teams teams_ssogithubaccountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_ssogithubaccountid_foreign FOREIGN KEY ("ssoGithubAccountId") REFERENCES public.github_accounts(id);


--
-- Name: test_case_daily_stats test_case_daily_stats_testCaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE public.test_case_daily_stats
    ADD CONSTRAINT "test_case_daily_stats_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES public.test_cases(id) ON DELETE CASCADE;


--
-- Name: test_case_executions test_case_executions_testCaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE public.test_case_executions
    ADD CONSTRAINT "test_case_executions_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES public.test_cases(id) ON DELETE CASCADE;


--
-- Name: test_case_suites test_case_suites_testcaseid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_case_suites
    ADD CONSTRAINT test_case_suites_testcaseid_foreign FOREIGN KEY ("testCaseId") REFERENCES public.test_cases(id) ON DELETE CASCADE;


--
-- Name: test_cases test_cases_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_cases
    ADD CONSTRAINT test_cases_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: test_duration_pins test_duration_pins_testrunid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_duration_pins
    ADD CONSTRAINT test_duration_pins_testrunid_foreign FOREIGN KEY ("testRunId") REFERENCES public.test_runs(id) ON DELETE CASCADE;


--
-- Name: test_notification_subscriptions test_notification_subscriptions_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_notification_subscriptions
    ADD CONSTRAINT test_notification_subscriptions_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id) ON DELETE CASCADE;


--
-- Name: test_notification_subscriptions test_notification_subscriptions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_notification_subscriptions
    ADD CONSTRAINT test_notification_subscriptions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: test_resolutions test_resolutions_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: test_resolutions test_resolutions_regressedbuildid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_regressedbuildid_foreign FOREIGN KEY ("regressedBuildId") REFERENCES public.builds(id) ON DELETE SET NULL;


--
-- Name: test_resolutions test_resolutions_resolvedbyid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_resolvedbyid_foreign FOREIGN KEY ("resolvedById") REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: test_resolutions test_resolutions_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_resolutions
    ADD CONSTRAINT test_resolutions_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id) ON DELETE CASCADE;


--
-- Name: test_result_daily_usage test_result_daily_usage_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_result_daily_usage
    ADD CONSTRAINT test_result_daily_usage_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: test_run_shards test_run_shards_testrunid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_run_shards
    ADD CONSTRAINT test_run_shards_testrunid_foreign FOREIGN KEY ("testRunId") REFERENCES public.test_runs(id) ON DELETE CASCADE;


--
-- Name: test_runs test_runs_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_runs
    ADD CONSTRAINT test_runs_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: test_stats_builds test_stats_builds_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_stats_builds
    ADD CONSTRAINT test_stats_builds_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: test_stats_fingerprints test_stats_fingerprints_testid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.test_stats_fingerprints
    ADD CONSTRAINT test_stats_fingerprints_testid_foreign FOREIGN KEY ("testId") REFERENCES public.tests(id);


--
-- Name: tests tests_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tests
    ADD CONSTRAINT tests_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id);


--
-- Name: user_access_token_scopes user_access_token_scopes_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_token_scopes
    ADD CONSTRAINT user_access_token_scopes_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- Name: user_access_token_scopes user_access_token_scopes_useraccesstokenid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_token_scopes
    ADD CONSTRAINT user_access_token_scopes_useraccesstokenid_foreign FOREIGN KEY ("userAccessTokenId") REFERENCES public.user_access_tokens(id) ON DELETE CASCADE;


--
-- Name: user_access_tokens user_access_tokens_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_access_tokens
    ADD CONSTRAINT user_access_tokens_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_emails user_emails_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_emails
    ADD CONSTRAINT user_emails_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_notification_preferences user_notification_preferences_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_notification_preferences
    ADD CONSTRAINT user_notification_preferences_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_passkeys user_passkeys_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_passkeys
    ADD CONSTRAINT user_passkeys_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_sessions user_sessions_samlteamid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_samlteamid_foreign FOREIGN KEY ("samlTeamId") REFERENCES public.teams(id) ON DELETE SET NULL;


--
-- Name: user_sessions user_sessions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_signup_attributions user_signup_attributions_userid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_signup_attributions
    ADD CONSTRAINT user_signup_attributions_userid_foreign FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_gitlabuserid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_gitlabuserid_foreign FOREIGN KEY ("gitlabUserId") REFERENCES public.gitlab_users(id);


--
-- Name: users users_googleuserid_fk_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_googleuserid_fk_foreign FOREIGN KEY ("googleUserId") REFERENCES public.google_users(id);


--
-- Name: webhook_deliveries webhook_deliveries_eventid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_eventid_foreign FOREIGN KEY ("eventId") REFERENCES public.project_events(id) ON DELETE CASCADE;


--
-- Name: webhook_deliveries webhook_deliveries_webhookid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_webhookid_foreign FOREIGN KEY ("webhookId") REFERENCES public.webhooks(id) ON DELETE CASCADE;


--
-- Name: webhook_projects webhook_projects_projectid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_projects
    ADD CONSTRAINT webhook_projects_projectid_foreign FOREIGN KEY ("projectId") REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: webhook_projects webhook_projects_webhookid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhook_projects
    ADD CONSTRAINT webhook_projects_webhookid_foreign FOREIGN KEY ("webhookId") REFERENCES public.webhooks(id) ON DELETE CASCADE;


--
-- Name: webhooks webhooks_accountid_foreign; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.webhooks
    ADD CONSTRAINT webhooks_accountid_foreign FOREIGN KEY ("accountId") REFERENCES public.accounts(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict b65l7cHHupUc7KJbG7TbhpeuefLABxq32wbonMf3YdrXCB2QKkS46uxabCBsROa

-- Knex migrations

INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20161217154940_init.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170128163909_screenshot_buckets_drop_column_jobStatus.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170128165351_builds_alter_column_baseScreenshotBucketId.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170128165352_screenshot_diffs_alter_column_score.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170128165353_screenshot_diffs_alter_column_score.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170129135917_link_repositories.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170129213906_screenshot_diffs_add_column_s3id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170205204435_organization-repository.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170211133332_add_table_synchronizations.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170211153730_users_add_column_accessToken.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170211165500_create_table_user_organization_rights.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170211165501_create_table_user_repository_rights.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170212091412_users_email_remove_not_null.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170212092004_add_column_userId_to_repositories.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170212102433_repositories_alter_column_organization_id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170222000548_users_name_login.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170222000549_builds_number.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170222222346_add_jobStatus_to_builds.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170304184220_add_constraints.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170304184221_remove_constraints.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170305095107_notifications.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170306205356_new-notifications.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170312191852_users_add_private_enabled.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170312202055_repositories_add_column_private.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170312230324_organizations_login.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170319114827_add_github_scopes_to_users.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170329213934_allow_null_baseScreenshotIds.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170402203440_repository_baseline_branch.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20170628232300_add_scopes_to_users.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20180323213911_screenshot_batches.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20181017110213_indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20190919113147_bucket-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20190919154131_job_status_aborted.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20200329104003_github-app.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20200329194617_build-notifications.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20200616135126_build-name.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220803095315_add_plans.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220809113257_add_purchase_end_date.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220812142703_files.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220814071435_screenshot_diffs_indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220902165449_repository_github_default_branch.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220905174153_remove_use_default_branch.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220909111750_add_build_type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220912221410_add_build_parallel_total.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220918102241_fix_accounts_only_one_non_null_constraint.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220918153730_add_old_build_type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220919175105_nullable_compare_screenshot_id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220921142914_remove.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20220927074934_add_missing_accounts.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221013113904_add_forced_plan.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221104162900_add_files_dimensions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221123165000_add_indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221203103833_installation_token.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221213130347_stripe.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20221228140518_add_missing_accounts.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230102064502_add_forced_private.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230103095309_add_pr_number.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230218100910_add_stability_score.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230313131422_add_tests_table.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230323071510_add_mute_to_tests.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230416201920_crawls.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230417193649_isolate.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418095958_project-not-null.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418125037_user-github-account-id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418130232_simplify-github-account.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418133221_simplify-account.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418154104_remove-github-installation-accounts.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230418191815_non-nullable-github-repo.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230423073805_team-invite-link.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230423170603_slug-unique.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230423195916_no-project-slug.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230426123607_screenshot-diff-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230427131915_require_purchase_startDate.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230428122453_vercel-data.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230429125237_add_purchase_trial.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230430182249_multiple-project-repo.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230501135647_add_plan_usage_type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230503215250_buckets-count.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230504073924_buckets_constraint.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230504075127_buckets_complete_default_false.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230505112219_add_purchase_payment_method_filled.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230524074946_build-reference.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230625185103_vercel-checks.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230703200439_test-name-length.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230708213033_github_pr_comment.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230712193423_purchase-subscription-id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230714125556_build-pr-head-commit.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230826091827_gitlab_users.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230827144239_gitlab_acess_token.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230830151208_gitlab_projects.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20230930081123_add_diffs_group.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231017142204_screenshot_metadata.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231020163248_github-pull-request-job-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231024072202_github-draft-merged.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231024085955_fix-github-account-type-constraint.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231106114751_pw-traces.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231115151718_file-type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231115160027_playwrightTraceIndex.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231115210334_file-type-not-null.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20231122143018_add-purchase-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240108211747_project-status-check.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240121215150_github-sso.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240202080857_staff-user.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240203212814_renaming.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240204080614_subscriptions_included_screenshots.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240219213539_subscriptions_big_integer.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240222154748_not-nullable-payment-method-filled.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240301151709_screenshot-diffs-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240307081941_project_users.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240309214656_clean_vercel.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240329130227_googleUserId.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240330152633_gitlab-on-prem.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240428061335_monitoring-mode.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240428200226_monitoring-mode-bucket.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240505121926_slack-installation.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240604133729_comment_id_big_integer.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240614204320_build_shards.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240616142430_build_shards_indices.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240630151704_screenshot-threshold.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240706121810_screenshot-base-name.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240822082247_github-light.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20240901150444_build-metadata.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241006153157_reference-branch.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241008035928_fix-enum.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241011152207_parent-commits.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241201074304_github-access-token.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241201100628_remove-github-access-token.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241201210158_google-account.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241201222408_gitlab-last-loggedat.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241215091232_project-default-role.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20241231154644_build-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250102150800_build-review.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250103090503_remove-validation-status-column.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250103131406_plan-interval.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250105124212_spend-management.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250105130307_remove-crawls-captures.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250111204217_user-notifications.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250113180732_clean-additional-screenshot-price.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250119081939_slack_channels.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250202084159_cleanup-test-table.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250505143128_proxy-github.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250523070743_create_automation_tables.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250524183823_clean-stability-store.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250602091017_test-stats.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250607160713_remove-test-activities.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250617171538_slack-connected-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250622134309_ignored-files.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250629170855_screenshot-diffs-ignore.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250705083915_deleted-users.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250803194148_storybook-count.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250808202617_screenshot-diff-review.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250808204525_build-review-state.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250820130012_build-dates.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250820183342_slack-channel.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250820184542_automation-processed-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250820184634_remove-automation-job-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250820185036_slack-channel-id.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250821180259_user-emails.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250822020923_github-account-emails.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250911075747_additional-storybook-screenshot-price.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250915191132_team_invites.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20250929110439_build_skipped.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20251009205806_unique_account_githubAccountId.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20251019194629_snapshot.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20251101104030_parent-screenshot.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20251212130537_merge-queue.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260112163920_fingerprint-screenshot-diffs.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260112165048_fingerprint-files.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260118053630_fingerprint-ignore.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260118080430_comment-fingerprint.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260118195213_test-stats-fingerprints.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260119154332_delete-unused-tables.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260119203427_user-type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260125185235_add-indices.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260131141626_removed-screenshot-policy.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260215121000_team_saml_configs.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260216200736_enforce-sso.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260219170000_project-auto-ignore.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260222100000_team-saml-expiration-check.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260313102517_comments.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260328120000_build-merge-queue-gh-pull-requests.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260401084427_user_access_tokens.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260409120000_storybook_deployments.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260413145758_deployment_aliases.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260418120000_project_domains.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260418123000_deployment_project_commit_index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260419110000_deployment_alias_type.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260430120000_build_sibling_commit_indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260501085754_deployment-production-branch-glob.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260505120000_project-deployment-enabled.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260507120000_deployment-notifications.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260507130000_project-deployment-auth.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260510120000_project-github-actions-oidc.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260511120000_project-tokenless-auth.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260517120000_team_domains.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260524210000_build-review-state-extra.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260524212300_build-reviews-buildid-createdat-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260525120000_build-review-dismissal.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260525121000_build-review-remove-dismissed-state.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260525130000_build-notification-subscriptions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260526104543_build-review-dismissed-together.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260526120000_build-shards-nonce.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260528120000_user-notification-preferences.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260530120000_comment-edited-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260530130000_comment-deleted-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260531120000_comment-notifications-subscriptions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260531130000_comment-mentions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260608120000_user-sessions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260609120000_encrypt-sensitive-data.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260610120000_comment-resolved-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260614202438_build-requested-reviewers.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260616120000_comment-anchor.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260620120000_pending-review-unique.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260625120000_project-ignore-config.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260627120000_add-screenshots-has-parent-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260628120000_build-review-automatic.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260709120000_github-installation-token-text.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260714120000_oauth.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260714130000_seed-argos-cli-oauth-client.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260715120000_oauth-grants-per-device.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260717120000_build-search-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260721120000_saml-purchased.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260723120000_staff-team-contacts.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260723130000_github-repository-installation-unique.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260724120000_ms-teams-webhooks.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260725120000_screenshot-base-names.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260726130000_screenshot-diffs-fingerprint-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260726140000_signup-source.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260730120000_tests-list-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260730130000_comment-test.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260730140000_test-notification-subscriptions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260731120000_user-passkeys.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260801120000_discord-webhooks.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260801130000_builds-number-counter.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260801130001_builds-number-unique.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260808120000_fix-storybook-count-overflow.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260808130000_media.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260808140000_comment-media.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260809203017_media-branch.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260811133709_media-diffs.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260813191611_comment-agent.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260814161900_build-review-agent.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260816090349_subscription-flat-price.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260817142631_screenshot-buckets-project-created-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260818083531_cursor-origin.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260818120000_builds-prheadcommit-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260822180431_screenshot-buckets-insert-autovacuum.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260823065836_stripe-invoices.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260823133757_github-plan-prices.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260824081749_stripe-invoices-customer-fields.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260830130624_custom-domains.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260902183811_project-soft-delete.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260909153631_overage-alert.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260914151447_lowercase-deployment-slugs.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260923082549_oauth-grants-client-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260929083847_deployment-pr-head-commit.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20260930151350_github-installation-ip-allow-list.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261002072942_static-ip.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261002083127_stripe-invoices-refunded-amount.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261010094931_monthly-report.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261015104600_screenshot-buckets-project-branch-name-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261021120000_team-scim.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261026120000_subscription-cancellations.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261027104323_gitlab-instance-isolation.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261027111448_gitlab-projects-web-url.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261029145630_media-version-poster-ready.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261103125834_scim-user-created.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261103223358_normalize-comment-reaction-emoji.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261104100038_prepare-secret-encryption.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261104101223_encrypt-existing-secrets.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261104194955_project-awaiting-review-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261105093315_project-tokens.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261105105421_project-token-expiry-warning.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261105115241_drop-projects-token.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261105120000_project-auto-approval-enabled.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261110001822_plan-limit-alert.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261112120000_user-session-auth-method.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261112211844_token-saml-authorization.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261112212900_drop-team-user-last-auth-method.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261116120000_screenshot-diff-layout-shift.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261119120000_deployment-github-deployment.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261119193529_team-billing-role.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261119200000_pull-request-stack-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261121111516_team-enforced-auth-method.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261122103709_drop-legacy-saml-enforcement.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261122120000_webhooks.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261122184409_stalled-job-requeue-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261123124108_build-auth-source.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261124150116_link-marketplace-teams-to-github.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261125120000_deployment-external-url.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261126130816_add-account-avatar-key.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261127150000_team-outreach.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261127160000_team-outreach-enterprise.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261130120000_commits.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261201120000_commit-author-email.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261201125910_diff-config.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261202120000_stripe-invoices-lines.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261202150500_screenshot-buckets-completed-at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261202150501_build-abort-reason.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261202150502_screenshot-buckets-open-uploads.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261202202922_commits-sha256.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261203230532_closed-accounts.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261203232004_account-inactivity-warning.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261204150000_project-purge.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261204150001_project-purge-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261205120000_signup-attribution.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261205192916_test-resolutions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206125936_test-resolution-change-rate.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206150000_deployment-storybook-manifest.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206170000_audit-log.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206170001_audit-log-backfill.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206170002_audit-log-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261206180000_audit-log-account-not-null.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261207120000_screenshot-diff-aligned-file.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261207150000_automation-graph.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261208120000_automation-run-route.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261208160000_automation-rule-drop-legacy-columns.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261208160100_automation-runs-rule-id-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261209120000_automation-run-project-event.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261209120100_automation-runs-project-event-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261210120000_automation-email-subscriptions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261211120000_automation-run-test-resolution.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261211120100_automation-runs-test-resolution-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261211130000_automation-run-wait.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261211130100_automation-runs-wait-until-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261212100000_automation-schedule.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261212100100_automation-rules-next-scheduled-at-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261212120000_github-replaced-subscriptions-status.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261213100000_automation-rules-project-id-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261214100000_automation-rule-delete-and-confirmation-sent.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261214120000_test-reports.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261215100000_api-key-exposure.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261215120000_test-runs-commit-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261215190000_drop-unused-indexes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261216120000_test-run-analysis.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261216180000_test-duration-pins.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261216180001_test-duration-pins-backfill.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261216220000_test-runs-project-date-index.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261217110000_users-unique-constraints.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261217170000_test-case-suites.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261217170001_test-case-suites-backfill.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261217230000_merge-split-file-executions.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261221120000_test-result-usage.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261222120000_test-run-shard-splits.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261222130000_subscription-current-period-end.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261228120000_screenshot-diff-word-changes.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261230212705_add_oauth_client_metadata_expires_at.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261231193720_bill-increase-alert.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20261231200000_change-explanations.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20270102120000_test-run-billing.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20270102150000_test-minutes-limits.js', 1, NOW());
INSERT INTO public.knex_migrations(name, batch, migration_time) VALUES ('20270102160000_enterprise-test-minutes.js', 1, NOW());