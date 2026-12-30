import { t } from "../shared/i18n";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { captureLabelPosition, capturePixels } from "../shared/capture";
import { ScanLine } from "lucide-react";
import type { Capture as ImageCapture } from "../shared/api";
export function CaptureOverlay() {
  const [image, setImage] = useState<ImageCapture | null>(null);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [end, setEnd] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [hint, setHint] = useState(t("拖动框选无法选择的文字"));
  const submitting = useRef(false);
  const pointer = useRef<number | null>(null);
  const imageReady = useRef(false);
  const sizeLabel = useRef<HTMLSpanElement>(null);
  function cancelDrag(id = pointer.current) {
    if (id === null || pointer.current !== id) return;
    pointer.current = null;
    setStart(null);
    setEnd(null);
  }
  useEffect(() => {
    void window.readfinch.call("captureData").then((frame) => {
      if (!frame) return;
      setImage(frame);
      if (frame.mode === "captureCopy") {
        setHint(t("框选后在本机识别并复制文字"));
        return;
      }
      if (frame.mode === "captureTranslate") {
        setHint(
          frame.online
            ? t("框选后确认在线识别并翻译")
            : t("框选后自动识别并翻译"),
        );
        return;
      }
      setHint(
        frame.online
          ? t("框选文字，松开后预览并选择识别")
          : t("框选文字，松开后自动识别"),
      );
    });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape")
        void window.readfinch.call("window", { command: "dismiss" });
    };
    const blur = () => cancelDrag();
    addEventListener("keydown", key);
    addEventListener("blur", blur);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("blur", blur);
    };
  }, []);
  const rect =
    start && end
      ? {
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width: Math.abs(start.x - end.x),
          height: Math.abs(start.y - end.y),
        }
      : null;
  const physicalSize =
    rect && image
      ? capturePixels(rect, { width: innerWidth, height: innerHeight }, image)
      : null;
  useLayoutEffect(() => {
    const label = sizeLabel.current;
    if (!label || !rect || !start || !end) return;
    const position = captureLabelPosition(
      rect,
      label.getBoundingClientRect(),
      { width: innerWidth, height: innerHeight },
      end.y < start.y,
    );
    label.style.visibility = position ? "visible" : "hidden";
    if (position) {
      label.style.left = position.left - rect.x + "px";
      label.style.top = position.top - rect.y + "px";
    }
  }, [start, end, image]);
  return (
    <div
      className="capture-overlay"
      data-selecting={!!rect && rect.width > 0 && rect.height > 0}
      onPointerDown={(e) => {
        if (
          submitting.current ||
          pointer.current !== null ||
          !e.isPrimary ||
          !imageReady.current ||
          !image ||
          e.button !== 0
        )
          return;
        setError("");
        e.currentTarget.setPointerCapture(e.pointerId);
        pointer.current = e.pointerId;
        setStart({ x: e.clientX, y: e.clientY });
        setEnd({ x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        if (pointer.current === e.pointerId)
          setEnd({
            x: Math.max(0, Math.min(innerWidth, e.clientX)),
            y: Math.max(0, Math.min(innerHeight, e.clientY)),
          });
      }}
      onPointerUp={(event) => {
        if (pointer.current !== event.pointerId) return;
        if (!start || event.button !== 0) return cancelDrag();
        pointer.current = null;
        const point = {
          x: Math.max(0, Math.min(innerWidth, event.clientX)),
          y: Math.max(0, Math.min(innerHeight, event.clientY)),
        };
        const crop = {
          x: Math.min(start.x, point.x),
          y: Math.min(start.y, point.y),
          width: Math.abs(start.x - point.x),
          height: Math.abs(start.y - point.y),
        };
        if (crop.width > 3 && crop.height > 3) {
          setEnd(point);
          submitting.current = true;
          void window.readfinch
            .call("crop", {
              ...crop,
              viewportWidth: innerWidth,
              viewportHeight: innerHeight,
            })
            .catch((e) => {
              setError(e.message);
              submitting.current = false;
              setStart(null);
              setEnd(null);
            });
        } else {
          setStart(null);
          setEnd(null);
        }
      }}
      onPointerCancel={(e) => cancelDrag(e.pointerId)}
      onLostPointerCapture={(e) => cancelDrag(e.pointerId)}
      onContextMenu={(event) => {
        event.preventDefault();
        void window.readfinch.call("window", { command: "dismiss" });
      }}
    >
      {image && (
        <img
          src={image.dataUrl}
          alt=""
          draggable={false}
          onLoad={() => {
            imageReady.current = true;
            requestAnimationFrame(
              () => void window.readfinch.call("captureReady"),
            );
          }}
          onError={() =>
            void window.readfinch.call("window", { command: "dismiss" })
          }
        />
      )}
      {(!rect || rect.width === 0 || rect.height === 0) && (
        <div className="capture-shade" />
      )}
      {rect && rect.width > 0 && rect.height > 0 && (
        <div
          className="crop-selection"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        >
          <span ref={sizeLabel}>
            {physicalSize?.width} × {physicalSize?.height}
          </span>
        </div>
      )}
      <div className="capture-hint">
        <ScanLine size={18} />
        {error || hint}
        <kbd>{t("Esc / 右键取消")}</kbd>
      </div>
    </div>
  );
}
