import { createPlainTextResponse, getLlmsIndex } from "@/lib/docs-llms";

export const dynamic = "force-static";

export async function GET(): Promise<Response> {
  const content = await getLlmsIndex();
  return createPlainTextResponse(content);
}
