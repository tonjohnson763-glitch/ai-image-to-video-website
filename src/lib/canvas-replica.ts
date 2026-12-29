// One owner, one default project. A busy write coalesces further edits.
// All writes use the version last observed, including manual resolution.
export type Remote<T> = { version: number; state: T };
export class SyncFailure extends Error {}
export function canvasReplica<T extends object>(io: {
  initial: T;
  pristine: boolean;
  read: () => Promise<Remote<T> | null>;
  write: (state: T, version: number) => Promise<number | "conflict">;
  accept: (state: T, manual: boolean) => void;
  conflict: (project: Remote<T> | null | undefined) => void;
  status: (message: string, retry: boolean) => void;
  fingerprint: (state: T) => string;
  oversized?: (state: T) => boolean;
  delay?: number;
}) {
  let current = io.initial;
  let base = 0;
  let acknowledged = "";
  let busy = false, closed = false, edited = false, pulled = false;
  let phase: "initial" | "ready" | "choice" | "failed" = "initial";
  let choice: Remote<T> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const status = (message: string) => io.status(message, false);
  const fail = (e: unknown) => {
    phase = "failed";
    io.status(e instanceof SyncFailure ? e.message : "", true);
  };

  function schedule() {
    clearTimeout(timer);
    if (closed || busy || phase !== "ready") return;
    status("待同步");
    timer = setTimeout(() => void save(), io.delay ?? 1200);
  }

  function adopt(remote: Remote<T>, manual: boolean) {
    current = remote.state;
    base = remote.version;
    acknowledged = io.fingerprint(current);
    phase = "ready";
    io.accept(current, manual);
    status("已从云端同步");
  }

  async function pull(afterConflict = false) {
    if (busy || closed || phase === "choice") return;
    clearTimeout(timer);
    busy = true;
    status("正在核对云端…");
    let upload = false;
    try {
      const remote = await io.read();
      if (closed) return;
      const first = !pulled;
      pulled = true;
      const local = io.fingerprint(current);
      if (!remote && first && base === 0) {
        phase = "ready";
        if (io.pristine && !edited) {
          acknowledged = "";
          status("云同步已开启");
        } else upload = true;
      } else if (remote && local === io.fingerprint(remote.state)) {
        phase = "ready";
        base = remote.version;
        acknowledged = local;
        status("已云同步");
      } else if (remote && first && io.pristine && !edited) {
        adopt(remote, false);
      } else if (!afterConflict && remote && base > 0 && remote.version === base &&
                 acknowledged === io.fingerprint(remote.state)) {
        phase = "ready";
        upload = true;
      } else {
        // A remote deletion must not trigger automatic resurrection.
        phase = "choice";
        choice = remote;
        io.conflict(remote);
        status("云端与本地冲突，待选择");
      }
    } catch (e) { if (!closed) fail(e); }
    finally { busy = false; }
    if (upload) schedule();
  }

  async function save() {
    if (closed || busy || phase !== "ready") return;
    clearTimeout(timer);
    const sent = current;
    const snapshot = io.fingerprint(sent);
    if (snapshot === acknowledged) { status("已云同步"); return; }
    if (io.oversized?.(sent)) {
      status("超出云同步上限，已暂停上传，请减少素材或导出 JSON");
      return;
    }
    busy = true;
    status("云同步中…");
    let refresh = false;
    try {
      const result = await io.write(sent, base);
      if (closed) return;
      if (result === "conflict") refresh = true;
      else {
        if (result !== base + 1) throw Error("invalid version");
        base = result;
        acknowledged = snapshot;
        if (current === sent) status("已云同步");
      }
    } catch (e) { if (!closed) fail(e); }
    finally { busy = false; }
    if (refresh) await pull(true);
    else if (current !== sent) schedule();
  }

  return {
    start: pull,
    change(next: T) {
      if (closed || current === next) return;
      current = next;
      edited = true;
      schedule();
    },
    retry() { if (phase === "failed") return pull(); },
    resolve(useCloud: boolean) {
      if (closed || busy || phase !== "choice") return;
      const remote = choice;
      choice = null;
      io.conflict(undefined);
      if (useCloud) {
        if (remote) adopt(remote, true);
        else {
          phase = "failed";
          io.status("已保留本地，云端项目不存在", true);
        }
        return;
      }
      phase = "ready";
      base = remote?.version ?? 0;
      acknowledged = remote ? io.fingerprint(remote.state) : "";
      return save();
    },
    close() { closed = true; clearTimeout(timer); },
  };
}
