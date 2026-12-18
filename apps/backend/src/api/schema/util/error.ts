import { z } from "zod";

const ErrorSchema = z
  .object({
    error: z.string(),
    details: z.array(z.object({ message: z.string() })).optional(),
  })
  .meta({
    description: "Error response",
    id: "Error",
  });

function createErrorResponse(description: string) {
  return {
    description,
    content: {
      "application/json": {
        schema: ErrorSchema,
      },
    },
  };
}

export const invalidParameters = createErrorResponse("Invalid parameters");
export const unauthorized = createErrorResponse("Unauthorized");
export const serverError = createErrorResponse("Server error");
export const serviceUnavailable = createErrorResponse("Service unavailable");
export const conflict = createErrorResponse("Conflict");
export const notFound = createErrorResponse("Not found");
export const forbidden = createErrorResponse("Forbidden");

/** The errors of an endpoint that checks the caller's access to what it reads or changes. */
export const accessErrorResponses = {
  "400": invalidParameters,
  "401": unauthorized,
  "403": forbidden,
  "404": notFound,
  "500": serverError,
};
