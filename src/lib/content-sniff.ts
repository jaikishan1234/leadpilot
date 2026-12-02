/**
 * Bounded content inspection for uploaded files.
 *
 * Phase 2 reads only a small prefix of each file. It is enough to reject
 * mislabeled binaries and empty/garbage uploads, but it is not a full CSV or
 * PDF parser. Full parsing happens in later phases.
 *
 * This module is pure so the Node test runner can import it directly.
 */

export type SniffableFileKind = "csv" | "icp";

export type SniffResult =
  | { ok: true }
  | { ok: false; reason: string };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

function startsWithBytes(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  return startsWithBytes(
    bytes,
    Array.from(text, (character) => character.charCodeAt(0)),
  );
}

function decodeUtf8Prefix(bytes: Uint8Array): string | null {
  // A prefix can end in the middle of a multi-byte character. Try trimming up
  // to three trailing bytes before declaring the prefix invalid UTF-8.
  for (let trim = 0; trim <= 3; trim += 1) {
    const end = bytes.length - trim;
    if (end <= 0) return null;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, end),
      );
    } catch {
      // Try a shorter prefix.
    }
  }
  return null;
}

function inspectPdf(bytes: Uint8Array): SniffResult {
  if (!startsWithBytes(bytes, PDF_MAGIC)) {
    return {
      ok: false,
      reason: "The file is not a valid PDF (missing %PDF- signature).",
    };
  }
  return { ok: true };
}

function inspectCsv(bytes: Uint8Array): SniffResult {
  if (bytes.length === 0) {
    return { ok: false, reason: "The CSV file is empty." };
  }

  // Reject common binary signatures before decoding. This catches files whose
  // extension was renamed to .csv.
  if (
    startsWithAscii(bytes, "%PDF-") ||
    startsWithAscii(bytes, "PK\u0003\u0004") ||
    startsWithAscii(bytes, "GIF8") ||
    startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47]) || // PNG
    startsWithBytes(bytes, [0xff, 0xd8, 0xff]) // JPEG
  ) {
    return {
      ok: false,
      reason: "The file looks like a binary document, not a CSV file.",
    };
  }

  const withoutBom =
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  const text = decodeUtf8Prefix(withoutBom);
  if (text === null) {
    return { ok: false, reason: "The CSV file is not valid UTF-8 text." };
  }

  const content = text.startsWith("\uFEFF") ? text.slice(1) : text;

  if (content.trim().length === 0) {
    return { ok: false, reason: "The CSV file is empty." };
  }

  if (content.includes("\u0000")) {
    return {
      ok: false,
      reason: "The CSV file contains NUL bytes and is not plain text.",
    };
  }

  let controlCharacters = 0;
  for (const character of content) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      controlCharacters += 1;
    }
  }

  const controlLimit = Math.max(16, Math.floor(content.length * 0.01));
  if (controlCharacters > controlLimit) {
    return {
      ok: false,
      reason: "The CSV file contains binary data and is not plain text.",
    };
  }

  const firstLine = content.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (firstLine.length === 0) {
    return { ok: false, reason: "The CSV file has no header row." };
  }

  return { ok: true };
}

export function inspectFilePrefix(
  kind: SniffableFileKind,
  bytes: Uint8Array,
): SniffResult {
  return kind === "icp" ? inspectPdf(bytes) : inspectCsv(bytes);
}
