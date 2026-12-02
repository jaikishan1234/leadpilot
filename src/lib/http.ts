/**
 * Build a safe Content-Disposition header for a user-supplied file name.
 * The ASCII fallback keeps old clients happy; RFC 5987 carries the real name.
 */
export function contentDispositionAttachment(fileName: string): string {
  const fallback =
    fileName
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\\r\n]/g, "_")
      .slice(0, 120) || "download";

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
