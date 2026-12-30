import { createPlainTextResponse, getLlmsFull } from "@/lib/docs-llms";

export const dynamic = "force-static";

export async function GET(): Promise<Response> {
  const content = await getLlmsFull();
  return createPlainTextResponse(content);
}
