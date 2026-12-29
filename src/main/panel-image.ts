import { open } from "node:fs/promises";
import { t } from "../shared/i18n";

// Only pass the chosen raster to the renderer. Chromium can decode WebP and
// respect JPEG orientation even where nativeImage cannot.
export async function readPanelImage(filePath: string, limit = 24_000_000) {
  const invalid = () => Error(t("图片格式不支持或超过 24 MB"));
  const file = await open(filePath, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit) throw invalid();
    // Bound the read even if the file grows while the picker is closing.
    const bytes = new ArrayBuffer(stat.size);
    const buffer = Buffer.from(bytes);
    for (let offset = 0; offset < buffer.length;) {
      const { bytesRead } = await file.read(
        buffer,
        offset,
        buffer.length - offset,
      );
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    const signature = buffer.toString("hex", 0, 12);
    if (signature.startsWith("89504e470d0a1a0a"))
      return { type: "image/png", bytes };
    if (signature.startsWith("ffd8ff")) return { type: "image/jpeg", bytes };
    if (
      buffer.toString("latin1", 0, 4) === "RIFF" &&
      buffer.toString("latin1", 8, 12) === "WEBP"
    )
      return { type: "image/webp", bytes };
    throw invalid();
  } finally {
    await file.close();
  }
}
