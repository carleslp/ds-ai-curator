import { getDailyDigest } from "../src/digestService.js";
import { checkDigestAuth } from "../src/auth.js";
import { buildDailyDigestResponse, dailyDigestStatusCode, isAllowDegraded, isDryRun } from "../src/digestResponse.js";

type VercelRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
};

type VercelResponse = {
  setHeader(name: string, value: string): void;
  status(statusCode: number): VercelResponse;
  json(body: unknown): void;
};

export default async function handler(request: VercelRequest, response: VercelResponse): Promise<void> {
  if (request.method && request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed" });
    return;
  }

  const auth = checkDigestAuth(request.headers?.["x-digest-key"]);
  if (!auth.ok) {
    response.setHeader("Cache-Control", "no-store");
    response.status(auth.status).json(auth.body);
    return;
  }

  const result = await getDailyDigest({ persist: !isDryRun(request.query?.dryRun) });

  response.setHeader("Cache-Control", "no-store");
  response
    .status(dailyDigestStatusCode(result, isAllowDegraded(request.query?.allowDegraded)))
    .json(buildDailyDigestResponse(result));
}
