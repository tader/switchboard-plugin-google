import { contracts } from "./operations.ts";
import type { ContractContext } from "./types/api.d.ts";

type Worker = { http: { fetch(url: string, init: object): Promise<Response> } };
type Args = {
  action: string;
  operation: string;
  input: Record<string, unknown>;
  checkpoint?: string;
  account: {connection: string; access: string; scopes: string[]};
};

export default async function invoke(worker: Worker, args: Args) {
  if (args.action === "describe") return {
    name: "Google Calendar", contracts: Object.keys(contracts.operations), collect: true,
  };
  const { connection, access, scopes } = args.account;
  const ctx = {
    signal: new AbortController().signal,
    connection: { id: connection, name: "Calendar", serviceId: "google-calendar", methodId: "host", config: { access }, credentials: { scope: scopes.join(" ") } },
    request: ({url, method, body, headers}) =>
      worker.http.fetch(url, {method, body, headers: Object.fromEntries(headers ?? [])}),
  } as ContractContext;
  try {
    if (args.action === "collect") return await contracts.collect!({checkpoint: args.checkpoint}, ctx);
    if (args.action !== "contract" || !(await contracts.available!(ctx.connection)).includes(args.operation))
      throw Error("Operation unavailable");
    return await contracts.operations[args.operation].invoke(args.input, ctx);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    const delay = "retryAfterMs" in error ? Number(error.retryAfterMs) : NaN;
    return {
      contractError: error.code,
      retryAfterMs: Number.isFinite(delay) ? Math.min(86400000, Math.max(0, Math.ceil(delay))) : undefined,
    };
  }
}
