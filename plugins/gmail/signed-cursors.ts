import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { fail } from "./mime.ts";

export abstract class SignedCursors {
  abstract key(): Promise<Buffer>;
  async encode(binding: unknown, token: string) {
    const key = await this.key();
    const scope = createHmac("sha256", key)
      .update(JSON.stringify(binding))
      .digest("base64url");
    const payload = Buffer.from(JSON.stringify([scope, token])).toString(
      "base64url",
    );
    return (
      payload +
      "." +
      createHmac("sha256", key).update(payload).digest("base64url")
    );
  }
  async decode(binding: unknown, cursor?: unknown) {
    if (cursor === undefined) return undefined;
    const key = await this.key();
    try {
      if (typeof cursor !== "string" || cursor.length > 65000) throw Error();
      const [payload, mac, extra] = cursor.split(".");
      const expected = createHmac("sha256", key).update(payload).digest(),
        actual = Buffer.from(mac, "base64url");
      if (
        extra !== undefined ||
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        throw Error();
      const [scope, token] = JSON.parse(
        Buffer.from(payload, "base64url").toString(),
      );
      if (
        scope !==
          createHmac("sha256", key)
            .update(JSON.stringify(binding))
            .digest("base64url") ||
        typeof token !== "string"
      )
        throw Error();
      return token;
    } catch {
      return fail("invalid_cursor", 409);
    }
  }
}
