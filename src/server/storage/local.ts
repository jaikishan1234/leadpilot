import "server-only";

import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { formatBytes } from "@/lib/file-rules";

import { AppError } from "../errors";

const UPLOAD_ROOT = resolve(process.cwd(), ".data", "uploads");

/**
 * Resolve a stored pathname under the upload root. Rejects absolute paths,
 * backslashes, empty segments, and any traversal before touching the disk.
 */
export function resolveLocalPath(pathname: string): string {
  if (
    !pathname ||
    pathname.trim() !== pathname ||
    pathname.includes("\\") ||
    pathname.includes("\u0000") ||
    pathname.startsWith("/") ||
    pathname
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new AppError("VALIDATION_ERROR", "Invalid local storage path.");
  }

  const full = resolve(UPLOAD_ROOT, pathname);
  if (full !== UPLOAD_ROOT && !full.startsWith(`${UPLOAD_ROOT}${sep}`)) {
    throw new AppError("VALIDATION_ERROR", "Invalid local storage path.");
  }

  return full;
}

/**
 * Stream a request body to disk with a hard byte cap. Development only.
 */
export async function saveLocalStream(
  pathname: string,
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<{ sizeBytes: number }> {
  const full = resolveLocalPath(pathname);
  await mkdir(dirname(full), { recursive: true });

  let sizeBytes = 0;

  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      sizeBytes += chunk.byteLength;
      if (sizeBytes > maxBytes) {
        callback(
          new AppError(
            "FILE_TOO_LARGE",
            `The uploaded file is too large. The limit is ${formatBytes(maxBytes)}.`,
            { maxBytes },
          ),
        );
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(
        stream as unknown as import("node:stream/web").ReadableStream,
      ),
      counter,
      createWriteStream(full, { flags: "wx" }),
    );
  } catch (error) {
    await rm(full, { force: true }).catch(() => undefined);
    throw error;
  }

  return { sizeBytes };
}

export async function readLocalPrefix(
  pathname: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const full = resolveLocalPath(pathname);
  const handle = await open(full, "r");

  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function deleteLocalFile(pathname: string): Promise<void> {
  const full = resolveLocalPath(pathname);
  await rm(full, { force: true });
}

/** Reads the full bytes of a local file. Development only. */
export async function readLocalBytes(pathname: string): Promise<Uint8Array> {
  const full = resolveLocalPath(pathname);
  return new Uint8Array(await readFile(full));
}

/**
 * Reads the full text content of a local file. Development only.
 */
export async function readLocalContent(pathname: string): Promise<string> {
  const full = resolveLocalPath(pathname);
  const handle = await open(full, "r");

  try {
    const info = await handle.stat();
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
    return buffer.subarray(0, bytesRead).toString("utf-8");
  } finally {
    await handle.close();
  }
}

export async function openLocalDownload(pathname: string): Promise<{
  stream: ReadableStream<Uint8Array>;
  sizeBytes: number;
}> {
  const full = resolveLocalPath(pathname);

  let info;
  try {
    info = await stat(full);
  } catch {
    throw new AppError("FILE_NOT_FOUND", "The file is no longer available.");
  }

  if (!info.isFile()) {
    throw new AppError("FILE_NOT_FOUND", "The file is no longer available.");
  }

  return {
    stream: Readable.toWeb(
      createReadStream(full),
    ) as unknown as ReadableStream<Uint8Array>,
    sizeBytes: info.size,
  };
}
