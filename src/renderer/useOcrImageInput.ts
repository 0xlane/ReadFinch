import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../shared/i18n";

const maxBytes = 24_000_000;

async function imageBytes(file: File) {
  if (
    !/^image\/(png|jpeg|webp)$/.test(file.type) ||
    !file.size ||
    file.size > maxBytes
  )
    throw Error(t("图片格式不支持或超过 24 MB"));
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (!width || !height || width * height > 60_000_000)
      throw Error(t("图片为空或尺寸过大"));
    if (file.type === "image/png") return file.arrayBuffer();
    // Let Chromium apply JPEG orientation and decode WebP on all platforms.
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw Error(t("图片格式或大小无效"));
    context.drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    if (png.size > maxBytes) throw Error(t("图片格式不支持或超过 24 MB"));
    return png.arrayBuffer();
  } finally {
    bitmap.close();
  }
}

export function useOcrImageInput(
  sessionId: string | undefined,
  hasDraft: boolean,
) {
  const revision = useRef(0);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    setDragging(false);
    setNotice("");
    return () => {
      // Typing, switching windows or leaving this input supersedes a slow decode.
      revision.current++;
    };
  }, [sessionId, hasDraft]);

  async function accept(files: FileList, source: "image" | "clipboard") {
    if (!sessionId) return;
    const request = ++revision.current;
    if (hasDraft) {
      setNotice(t("请先清空原文和补充说明，再添加图片。"));
      return;
    }
    if (files.length !== 1) {
      setNotice(t("请一次添加一张图片。"));
      return;
    }
    setNotice(t("正在读取图片…"));
    try {
      const bytes = await imageBytes(files[0]);
      if (revision.current !== request) return;
      await window.readfinch.call("imageInput", { sessionId, source, bytes });
      if (revision.current === request) setNotice("");
    } catch (error) {
      if (revision.current === request)
        setNotice(
          error instanceof Error && !(error instanceof DOMException)
            ? error.message
            : t("图片格式或大小无效"),
        );
    }
  }
  function paste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const data = event.clipboardData;
    if (!sessionId || !data.files.length || data.getData("text/plain").trim())
      return;
    event.preventDefault();
    void accept(data.files, "clipboard");
  }
  const dragHandlers = sessionId
    ? {
        onDragOver(event: React.DragEvent<HTMLDivElement>) {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDragging(!hasDraft);
        },
        onDragLeave(event: React.DragEvent<HTMLDivElement>) {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setDragging(false);
        },
        onDrop(event: React.DragEvent<HTMLDivElement>) {
          setDragging(false);
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          void accept(event.dataTransfer.files, "image");
        },
      }
    : {};
  return {
    notice,
    dragging,
    paste,
    dragHandlers,
    ready: !!sessionId && !hasDraft,
  };
}
