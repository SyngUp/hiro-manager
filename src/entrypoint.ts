import { WorkerEntrypoint } from "cloudflare:workers";
import type { WorkerEnv } from "./types.ts";
import worker, { handleInternalFetch, HiroManager } from "./worker.ts";

export { HiroManager };

export class LyjwpageInternal extends WorkerEntrypoint<WorkerEnv> {
  fetch(request: Request): Promise<Response> {
    return handleInternalFetch(request, this.env, this.ctx, {
      clientName: "lyjwpage",
    });
  }
}

export default worker;
