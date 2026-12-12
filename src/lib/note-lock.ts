import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { isUuid } from "./note-record.ts";

const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code;
const unknownOwner = "无法确认写入锁归属，请保留草稿并检查本机写入进程及作品目录。";

export class LockConflict extends Error {}

// A unique marker is the only file an owner (or a recovery attempt) may unlink.
// A successor has a different marker, so even a late cleanup cannot remove it.
async function release(lock: string, marker: string) {
  try {
    await unlink(path.join(lock, marker));
    await rmdir(lock);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(code(error) ?? "")) throw error;
  }
}

async function recover(lock: string) {
  try {
    if (!(await lstat(lock)).isDirectory()) throw new LockConflict(unknownOwner);
    const entries = await readdir(lock);
    if (!entries.length) return; // The former owner just unlinked its marker.
    const [marker] = entries;
    if (entries.length !== 1 || !isUuid(marker)) throw new LockConflict(unknownOwner);
    const file = path.join(lock, marker);
    const info = await lstat(file);
    if (!info.isFile() || info.size > 2048) throw new LockConflict(unknownOwner);
    const owner = JSON.parse(await readFile(file, "utf8"));
    if (owner.token !== marker || owner.host !== hostname() || !Number.isSafeInteger(owner.pid)
      || owner.pid <= 0 || !Number.isFinite(Date.parse(owner.createdAt))) throw new LockConflict(unknownOwner);
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if (code(error) !== "ESRCH") throw new LockConflict(unknownOwner);
      await release(lock, marker);
      return;
    }
    throw new LockConflict("作品正在写入，请核对最新版本后再保存。");
  } catch (error) {
    if (code(error) === "ENOENT") return;
    if (error instanceof LockConflict) throw error;
    throw new LockConflict(unknownOwner);
  }
}

export async function acquireNoteLock(folder: string) {
  const lock = path.join(folder, "write.lock");
  const token = randomUUID();
  const staging = path.join(folder, ".write-" + token);
  const owner = { token, host: hostname(), pid: process.pid, createdAt: new Date().toISOString() };
  await mkdir(staging);
  let moved = false;
  try {
    await writeFile(path.join(staging, token), JSON.stringify(owner), { flag: "wx" });
    // Atomic directory rename cannot replace a non-empty lock directory.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await rename(staging, lock);
        moved = true;
        return () => release(lock, token);
      } catch (error) {
        if (code(error) === "ENOTDIR") throw new LockConflict(unknownOwner);
        if (!["EEXIST", "ENOTEMPTY"].includes(code(error) ?? "")) throw error;
        if (attempt === 0) await recover(lock);
      }
    }
    throw new LockConflict("写入状态已变化，请核对最新版本后再保存。");
  } finally {
    if (!moved) await rm(staging, { recursive: true, force: true });
  }
}
