import { getDailyDigest } from "../src/digestService.js";
import { checkDigestAuth } from "../src/auth.js";
import { buildDebugResponse } from "../src/digestResponse.js";

type VercelRequest = {
  method?: string;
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

  const result = await getDailyDigest({ persist: false });

  response.setHeader("Cache-Control", "no-store");
  response.status(200).json(buildDebugResponse(result));
}
