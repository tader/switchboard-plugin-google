import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import type { ContractContext } from "./types/api.d.ts";
import { operationsFor } from "./contracts.ts";
import { SignedCursors } from "./signed-cursors.ts";

type Store = {
  get(key: string): Promise<string | null>;
  batch(commands: { op: "check" | "set"; key: string; value: string | null }[]): Promise<boolean>;
};
type Host = {
  storage: { private: Store };
  http: { fetch(url: string, init: { method: string; body?: string; headers: Record<string, string> }): Promise<Response> };
};
type Args = {
  action: string;
  account: { connection: string; scopes: string[]; access: string };
  operation: string;
  input: Record<string, unknown>;
  idempotencyKey?: string;
  checkpoint?: string;
};

class PrivateCursors extends SignedCursors {
  store: Store;
  constructor(store: Store) {
    super();
    this.store = store;
  }
  async key() {
    const key = "email-cursors-v1";
    let value = await this.store.get(key);
    if (value === null) {
      const proposed = randomBytes(32).toString("base64url");
      const created = await this.store.batch([
        { op: "check", key, value: null },
        { op: "set", key, value: proposed },
      ]);
      value = created ? proposed : await this.store.get(key);
    }
    const bytes = Buffer.from(value ?? "", "base64url");
    if (bytes.length !== 32) throw Error("cursor_key_invalid");
    return bytes;
  }
}

export default async function isolated(host: Host, args: Args) {
  const contracts = operationsFor(new PrivateCursors(host.storage.private));
  if (args.action === "describe")
    return { name: "Gmail", contracts: Object.keys(contracts.operations), collect: true };
  const ctx: ContractContext = {
    connection: {
      id: args.account.connection, name: "Gmail", serviceId: "gmail", methodId: "isolated",
      config: { access: args.account.access }, credentials: { scope: args.account.scopes.join(" ") },
    },
    signal: AbortSignal.timeout(29_000),
    idempotencyKey: args.idempotencyKey,
    request: req => {
      if (req.body !== undefined && typeof req.body !== "string") throw Error("unsupported body");
      return host.http.fetch(req.url, {
        method: req.method, body: req.body, headers: Object.fromEntries(req.headers ?? []),
      });
    },
  };
  try {
    if (args.action === "collect") return await contracts.collect!({ checkpoint: args.checkpoint }, ctx);
    if (args.action !== "contract" || !Object.hasOwn(contracts.operations, args.operation))
      throw Error("unsupported operation");
    return await contracts.operations[args.operation].invoke(args.input, ctx);
  } catch (error: any) {
    if (typeof error?.code === "string")
      return { contractError: error.code, retryAfterMs: error.retryAfterMs };
    throw error;
  }
}
