import { useEffect, useState } from "react";
import { getAttachmentUrl, getIssueAttachments } from "./api";
import Icon from "./Icons";
import Modal from "./Modal";
import "./ImagePicker.css";

/* The images sent with an issue: thumbnails, click one to see it full size. Shown to everyone
   who can open the issue (the employee, the agent, managers). Nothing shows when there are none. */
/* Small thumbnails inside the chat (after the issue is raised). */
export function ChatImages({ ids }) {
  const [urls, setUrls] = useState([]);
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    const made = [];
    Promise.all(key.split(",").map((id) => getAttachmentUrl(id).then((u) => { made.push(u); return u; }).catch(() => null)))
      .then((list) => { if (live) setUrls(list.filter(Boolean)); });
    return () => { live = false; made.forEach(URL.revokeObjectURL); };
  }, [key]);
  if (!urls.length) return null;
  return (
    <div className="ip-row aw-chat-images">
      {urls.map((u, i) => <img key={u} src={u} alt={`Attached image ${i + 1}`} />)}
    </div>
  );
}

export default function IssueImages({ issueId }) {
  const [images, setImages] = useState([]);   // { id, url }
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let live = true;
    const urls = [];
    getIssueAttachments(issueId)
      .then((rows) => Promise.all(rows.map(async (r) => {
        const url = await getAttachmentUrl(r.id).catch(() => null);
        if (url) urls.push(url);
        return url ? { id: r.id, url } : null;
      })))
      .then((list) => { if (live) setImages(list.filter(Boolean)); })
      .catch(() => {});
    return () => { live = false; urls.forEach(URL.revokeObjectURL); };
  }, [issueId]);

  if (!images.length) return null;
  return (
    <section className="detail-card">
      <h2 className="detail-title"><Icon name="image" size={16} /> Images from the employee ({images.length})</h2>
      <div className="ip-row">
        {images.map((img, i) => (
          <button key={img.id} type="button" className="ii-thumb" onClick={() => setOpen(img)}
            aria-label={`Open image ${i + 1}`}>
            <img src={img.url} alt={`Image ${i + 1} from the employee`} />
          </button>
        ))}
      </div>
      {open && (
        <Modal title="Image from the employee" onClose={() => setOpen(null)}>
          <img className="ii-full" src={open.url} alt="Full size" />
        </Modal>
      )}
    </section>
  );
}
