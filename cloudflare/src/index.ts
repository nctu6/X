import { AccountLock } from "./lock";
import { handleRequest } from "./http";

export { AccountLock };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await handleRequest(request, env, ctx);
    } catch (err) {
      console.error(
        JSON.stringify({
          message: "unhandled error",
          error: err instanceof Error ? err.message : String(err),
          path: new URL(request.url).pathname,
        }),
      );
      return new Response("internal error", {
        status: 500,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
  },
} satisfies ExportedHandler<Env>;
