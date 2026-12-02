import { StorageUnavailableError } from '../../src/storage/errors.js';
import type { LuaScript, RedisLink } from '../../src/storage/redis/connect.js';

/** A fault for the next matching script call of a faulty link. */
interface Fault {
  readonly script: LuaScript;
  /** Whether the call still runs in Redis (a lost reply) before `err` is thrown. */
  readonly run: boolean;
  /** Thrown to the caller; none: the call answers normally. */
  readonly err?: Error;
  /** Runs after the call, before its reply is returned or thrown. */
  readonly after?: () => Promise<void>;
}

export interface ScriptCall {
  readonly script: LuaScript;
  readonly keys: readonly string[];
  readonly args: readonly string[];
}

/**
 * A link that loses or fails chosen script calls (#151 ADR 0030). A "lost
 * reply" runs the script in Redis and then throws StorageUnavailableError,
 * like a command timeout whose connection was dropped. Every script call is
 * recorded. The state is the inner link's.
 */
export function faultyLink(inner: RedisLink) {
  const faults: Fault[] = [];
  const sendFaults: Array<{ command: string; err: Error }> = [];
  const calls: ScriptCall[] = [];
  const link: RedisLink = {
    send(args) {
      const i = sendFaults.findIndex((f) => f.command === args[0]);
      if (i < 0) return inner.send(args);
      return Promise.reject(sendFaults.splice(i, 1)[0]!.err);
    },
    async script(script, keys, args) {
      calls.push({ script, keys: [...keys], args: [...args] });
      const i = faults.findIndex((f) => f.script === script);
      if (i < 0) return inner.script(script, keys, args);
      const fault = faults.splice(i, 1)[0]!;
      const reply = fault.run ? await inner.script(script, keys, args) : undefined;
      await fault.after?.();
      if (fault.err !== undefined) throw fault.err;
      return reply;
    },
    get state() {
      return inner.state;
    },
    onState: (listener) => inner.onState(listener),
    // The inner link is shared and closed by its owner.
    close: () => Promise.resolve(),
  };
  return {
    link,
    calls,
    /** The next call of `script` runs in Redis, but its reply is lost. */
    lose(script: LuaScript): void {
      faults.push({ script, run: true, err: new StorageUnavailableError() });
    },
    /** The next call of `script` fails with `err` without running. */
    fail(script: LuaScript, err: Error = new StorageUnavailableError()): void {
      faults.push({ script, run: false, err });
    },
    /** The next call of `script` answers normally, after `after` ran. */
    after(script: LuaScript, after: () => Promise<void>): void {
      faults.push({ script, run: true, after });
    },
    /** The next `send` of `command` (e.g. `ZREM`) fails with `err` without running. */
    failSend(command: string, err: Error = new StorageUnavailableError()): void {
      sendFaults.push({ command, err });
    },
    /** How many times `script` was called. */
    count: (script: LuaScript): number => calls.filter((c) => c.script === script).length,
  };
}
