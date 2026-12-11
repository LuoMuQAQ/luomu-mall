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
  const flight = useRef<AbortController | null>(null);

  useEffect(() => () => flight.current?.abort(), []);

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

  const uploadDisabled = uploading || saving || photos.length >= maxPhotos;

  return (
    <Modal
      title="写评价"
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <form className="lm-review-form" onSubmit={(event) => void submit(event)}>
        <div className="lm-review-prod">
          <span className="lm-thumb-box">
            <ProductImage src={item.imageUrl} />
          </span>
          <div>
            <strong>{item.title}</strong>
            <p className="lm-muted">{item.specSummary}</p>
          </div>
        </div>

        <fieldset className="lm-star-picker" disabled={saving}>
          <legend>商品评分（必选）</legend>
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
            {rating > 0 && <span className="lm-muted">{rating} 星</span>}
          </div>
        </fieldset>

        <label className="lm-field">
          评价正文
          <textarea
            rows={5}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={maxLength}
            required
            disabled={saving}
            placeholder="分享商品的实际使用感受，帮助其他顾客做出选择。"
          />
          <small className="lm-char-count">
            {content.length} / {maxLength}
          </small>
        </label>

        <div className="lm-upload-block">
          <span className="lm-upload-label">晒图（选填）</span>
          <label
            className="lm-upload-zone"
            data-dragging={dragging}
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
            <ImagePlus size={22} aria-hidden="true" />
            <span className="lm-upload-title" aria-live="polite">
              {photos.length >= maxPhotos
                ? `晒图已达上限（${maxPhotos} 张）`
                : uploading
                  ? "正在上传图片…"
                  : "点击添加晒图，或将图片拖放到此处"}
            </span>
            <small>
              最多 {maxPhotos} 张，支持 JPEG / PNG / WebP，单张 ≤ 5 MB（已添加 {photos.length} 张）
            </small>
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
            <ul className="lm-upload-thumbs" aria-label="已上传的晒图">
              {photos.map((photo) => (
                <li key={photo.url}>
                  <span className="lm-thumb-box">
                    <ProductImage src={photo.url} alt={photo.name} />
                  </span>
                  <button
                    type="button"
                    disabled={uploading || saving}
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
            <div className="lm-upload-errs" role="alert">
              <strong>部分图片未能添加：</strong>
              <ul>
                {uploadErrors.map((reason, index) => (
                  <li key={index}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <label className="lm-check-row">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(event) => setAnonymous(event.target.checked)}
            disabled={saving}
          />
          <span>匿名发表评价</span>
        </label>

        <Feedback error={error} />

        <div className="lm-actions lm-modal-actions">
          <button type="button" className="lm-btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button className="lm-btn primary" disabled={uploading || saving}>
            {saving ? "正在提交…" : "提交评价"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
