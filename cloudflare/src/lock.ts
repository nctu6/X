import { DurableObject } from "cloudflare:workers";
import { loadSiteConfig, resolveBearerToken } from "./config";
import { accountFresh, fetchAccount, type Runtime } from "./store";

export interface EnsureRequest {
  handle: string;
  hours: number;
  force: boolean;
  now: number;
}

export interface EnsureResult {
  error: string | null;
}

/**
 * One Durable Object per account. Concurrent tab opens share a single in-flight
 * X API fetch. A failed fetch does not write last_success, so the slot stays open.
 */
export class AccountLock extends DurableObject<Env> {
  private inflight: Promise<EnsureResult> | null = null;

  async ensure(request: EnsureRequest): Promise<EnsureResult> {
    if (this.inflight) return this.inflight;
    this.inflight = this.run(request).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async run(request: EnsureRequest): Promise<EnsureResult> {
    const runtime = this.runtime(request.now);
    const key = request.handle.toLowerCase();
    if (!request.force && (await accountFresh(this.env.DB, key, request.now, request.hours, runtime.config.timezone))) {
      return { error: null };
    }
    try {
      await fetchAccount(runtime, request.handle);
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "fetch failed" };
    }
  }

  private runtime(now: number): Runtime {
    const config = loadSiteConfig();
    return {
      env: this.env,
      config,
      now: () => now,
      token: resolveBearerToken(this.env.X_BEARER_TOKEN),
      apiBase: this.env.API_BASE || config.api_base,
    };
  }
}
