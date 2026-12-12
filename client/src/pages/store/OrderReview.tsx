import { ImagePlus, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError, message } from "../../lib/api";
import type { OrderItem } from "./OrderData";
import { Feedback, Modal, ProductImage } from "./StoreUI";

const ratings = [1, 2, 3, 4, 5];
const maxLength = 2000;
const maxPhotos = 5;
const maxPhotoBytes = 5 * 1024 * 1024;
const photoTypes = ["image/jpeg", "image/png", "image/webp"];

interface ReviewProps {
  orderPath: string;
  item: OrderItem;
  onClose: () => void;
  onSaved: () => void;
  onConflict: () => void;
}

export function OrderReview({ orderPath, item, onClose, onSaved, onConflict }: ReviewProps) {
  const [rating, setRating] = useState(0);
  const [content, setContent] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [photos, setPhotos] = useState<{ url: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [closeBlocked, setCloseBlocked] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const blockTimer = useRef(0);

  useEffect(() => () => flight.current?.abort(), []);
  useEffect(() => () => window.clearTimeout(blockTimer.current), []);

  const busy = uploading || saving;

  /** 上传或提交进行中不关闭弹窗，以免已经填好的内容跟着一起丢失。 */
  function requestClose() {
    if (busy) {
      setCloseBlocked(true);
      window.clearTimeout(blockTimer.current);
      blockTimer.current = window.setTimeout(() => setCloseBlocked(false), 4000);
      return;
    }
    onClose();
  }

  async function addFiles(selected: FileList | File[] | null) {
    const files = Array.from(selected ?? []);
    if (flight.current || files.length === 0) return;
    const available = maxPhotos - photos.length;
    if (files.length > available) {
      setUploadErrors([`最多上传 ${maxPhotos} 张图片，本次还可添加 ${available} 张。`]);
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setUploading(true);
    setUploadErrors([]);
    try {
      for (const file of files) {
        if (controller.signal.aborted) break;
        try {
          if (!photoTypes.includes(file.type)) throw new Error("仅支持 JPEG、PNG 或 WebP 图片。");
          if (file.size > maxPhotoBytes) throw new Error("单张图片不能超过 5 MB。");
          const body = new FormData();
          body.append("image", file);
          const { url } = await api<{ url: string }>("/reviews/upload", {
            method: "POST",
            body,
            signal: controller.signal,
          });
          if (!controller.signal.aborted) {
            setPhotos((previous) => [...previous, { url, name: file.name }]);
          }
        } catch (reason) {
          if (!controller.signal.aborted) {
            setUploadErrors((previous) => [...previous, `${file.name}：${message(reason)}`]);
          }
        }
      }
    } finally {
      flight.current = null;
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current) return;
    const text = content.trim();
    if (!text) {
      setError("请填写评价正文，不能仅输入空格。");
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setSaving(true);
    setError("");
    try {
      await api(`${orderPath}/items/${item.id}/review`, {
        method: "POST",
        signal: controller.signal,
        json: {
          rating,
          content: text,
          isAnonymous: anonymous,
          images: photos.map((photo) => photo.url),
        },
      });
      if (!controller.signal.aborted) onSaved();
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(message(reason));
      if (
        reason instanceof ApiError &&
        (reason.code === "ALREADY_REVIEWED" || reason.code === "ORDER_NOT_COMPLETED")
      ) {
        onConflict();
      }
    } finally {
      flight.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  const uploadDisabled = busy || photos.length >= maxPhotos;

  return (
    <Modal title="写评价" onClose={requestClose}>
      <form className="acc-rv" onSubmit={(event) => void submit(event)}>
        <div className="acc-rv-prod">
          <span className="acc-rv-thumb">
            <ProductImage src={item.imageUrl} />
          </span>
          <div className="acc-rv-prod-copy">
            <strong>{item.title}</strong>
            <p className="lm-muted">{item.specSummary}</p>
          </div>
        </div>

        <fieldset className="acc-rv-stars" disabled={saving}>
          <legend>商品评分</legend>
          <div className="lm-star-row">
            {ratings.map((value) => (
              <label key={value} data-filled={value <= rating}>
                <input
                  type="radio"
                  name="rating"
                  value={value}
                  checked={rating === value}
                  onChange={() => setRating(value)}
                  aria-label={`${value} 星`}
                  required
                />
                <Star size={24} aria-hidden="true" />
              </label>
            ))}
            <span className="acc-rv-star-value">
              {rating > 0 ? `${rating} 星` : "请选择 1–5 星"}
            </span>
          </div>
        </fieldset>

        <div className="lm-field">
          <label htmlFor="acc-rv-content">评价正文</label>
          <textarea
            id="acc-rv-content"
            rows={5}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={maxLength}
            required
            disabled={saving}
            placeholder="分享商品的实际使用感受，帮助其他顾客做出选择。"
          />
          <small className="acc-rv-count">
            {content.length} / {maxLength}
          </small>
        </div>

        <div className="acc-rv-upload">
          <div className="acc-rv-upload-head">
            <span>晒图（选填）</span>
            <span className="lm-muted">
              {photos.length} / {maxPhotos}
            </span>
          </div>
          <label
            className="acc-rv-drop"
            data-dragging={dragging}
            data-full={photos.length >= maxPhotos}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!uploadDisabled) setDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (!uploadDisabled) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              if (!uploadDisabled) void addFiles(event.dataTransfer.files);
            }}
          >
            <ImagePlus size={20} aria-hidden="true" />
            <span className="acc-rv-drop-title" aria-live="polite">
              {photos.length >= maxPhotos
                ? `晒图已达上限（${maxPhotos} 张）`
                : uploading
                  ? "正在上传图片…"
                  : "点击添加晒图，或将图片拖放到此处"}
            </span>
            <small>最多 {maxPhotos} 张 · JPEG / PNG / WebP · 单张 ≤ 5 MB</small>
            <input
              type="file"
              aria-label="添加晒图"
              accept={photoTypes.join(",")}
              multiple
              disabled={uploadDisabled}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addFiles(files);
              }}
            />
          </label>

          {photos.length > 0 && (
            <ul className="acc-rv-thumbs" aria-label="已上传的晒图">
              {photos.map((photo) => (
                <li key={photo.url}>
                  <span className="acc-rv-thumb is-small">
                    <ProductImage src={photo.url} alt={photo.name} />
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`移除图片 ${photo.name}`}
                    onClick={() =>
                      setPhotos((previous) => previous.filter(({ url }) => url !== photo.url))
                    }
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {uploadErrors.length > 0 && (
            <div className="acc-rv-errs" role="alert">
              <strong>部分图片未能添加：</strong>
              <ul>
                {uploadErrors.map((reason, index) => (
                  <li key={index}>{reason}</li>
                ))}
              </ul>
              <p>可以继续提交已添加的图片，或重新选择符合要求的文件。</p>
            </div>
          )}
        </div>

        <label className="lm-check-row acc-rv-anon">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(event) => setAnonymous(event.target.checked)}
            disabled={saving}
          />
          <span>
            匿名发表
            <small>其他顾客只会看到「匿名顾客」，不显示你的昵称。</small>
          </span>
        </label>

        <Feedback error={error} />
        {closeBlocked && (
          <p className="acc-rv-blocked" role="status">
            正在{uploading ? "上传图片" : "提交评价"}，完成后再关闭，以免丢失已填内容。
          </p>
        )}

        <div className="lm-actions acc-rv-actions">
          <button type="button" className="lm-btn" onClick={requestClose} disabled={saving}>
            取消
          </button>
          <button className="lm-btn primary" disabled={busy}>
            {saving ? "正在提交…" : uploading ? "图片上传中…" : "提交评价"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
