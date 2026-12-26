import fs from "node:fs/promises";
import path from "node:path";
import {
  randomBytes,
  randomUUID,
} from "node:crypto";
import { fail } from "./mime.ts";
import { SignedCursors } from "./signed-cursors.ts";
export class Cursors extends SignedCursors {
  root: string;
  pending?: Promise<Buffer>;
  constructor(root: string) {
    super();
    this.root = root;
  }
  async key() {
    return (this.pending ??= (async () => {
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      const target = path.join(this.root, "email-cursors.key");
      try {
        const key = await fs.readFile(target);
        if (key.length !== 32) fail("cursor_key_invalid", 503);
        return key;
      } catch (e: any) {
        if (e.code !== "ENOENT") throw e;
      }
      const temp = target + "." + randomUUID(),
        key = randomBytes(32);
      const handle = await fs.open(temp, "wx", 0o600);
      try {
        await handle.writeFile(key);
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        try {
          await fs.link(temp, target);
        } catch (e: any) {
          if (e.code !== "EEXIST") throw e;
        }
        const dir = await fs.open(this.root, "r");
        try {
          await dir.sync();
        } finally {
          await dir.close();
        }
      } finally {
        await fs.unlink(temp);
      }
      const saved = await fs.readFile(target);
      if (saved.length !== 32) fail("cursor_key_invalid", 503);
      return saved;
    })());
  }
}
