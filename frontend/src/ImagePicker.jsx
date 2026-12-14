import { useRef, useState } from "react";
import { uploadImage } from "./api";
import Icon from "./Icons";
import "./ImagePicker.css";

const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_MB = 5;

/* Optional photos or screenshots for a new issue. Each picked image is uploaded at once;
   `value` is a list of { id, url, name } and the ids go with the issue as attachment_ids. */
export default function ImagePicker({ value, onChange, max = 3, disabled = false, compact = false }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function pick(e) {
    const files = [...e.target.files].slice(0, max - value.length);
    e.target.value = "";
    setError("");
    const added = [];
    setBusy(true);
    for (const f of files) {
      if (!TYPES.includes(f.type)) { setError("Only PNG, JPG, GIF or WebP images."); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { setError(`"${f.name}" is larger than ${MAX_MB} MB.`); continue; }
      try {
        const { id } = await uploadImage(f);
        added.push({ id, url: URL.createObjectURL(f), name: f.name });
      } catch (err) {
        setError(err.message);
      }
    }
    setBusy(false);
    if (added.length) onChange([...value, ...added]);
  }

  function remove(id) {
    onChange(value.filter((x) => x.id !== id));
  }

  return (
    <div className={`ip ${compact ? "ip-compact" : ""}`}>
      <div className="ip-row">
        {value.map((img) => (
          <figure key={img.id} className="ip-thumb">
            <img src={img.url} alt={img.name} />
            <button type="button" aria-label={`Remove ${img.name}`} disabled={disabled} onClick={() => remove(img.id)}>
              <Icon name="x" size={12} strokeWidth={2.6} />
            </button>
          </figure>
        ))}
        {value.length < max && (
          <button type="button" className="ip-add" disabled={disabled || busy} onClick={() => input.current?.click()}>
            <Icon name="plus" size={15} />
            {busy ? "Uploading…" : value.length ? "Add another" : "Add a photo or screenshot"}
          </button>
        )}
      </div>
      <input ref={input} type="file" accept={TYPES.join(",")} multiple hidden onChange={pick} />
      <small className="ip-hint">Optional · up to {max} images, {MAX_MB} MB each</small>
      {error && <small className="ip-err" role="alert">{error}</small>}
    </div>
  );
}
