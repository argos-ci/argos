import { execFileSync } from "node:child_process";

/** Runs the AWS CLI with the caller's credentials and returns its output. */
export function aws(args: string[]): string {
  return execFileSync("aws", args, { encoding: "utf8" }).trim();
}

/** An output of a deployed stack in us-east-1, where every Argos stack's CloudFront lives. */
export function readStackOutput(stackName: string, outputKey: string): string {
  const value = aws([
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    stackName,
    "--region",
    "us-east-1",
    "--query",
    `Stacks[0].Outputs[?OutputKey=='${outputKey}'].OutputValue`,
    "--output",
    "text",
  ]);
  if (!value || value === "None") {
    throw new Error(`${stackName} has no ${outputKey} output`);
  }
  return value;
}
