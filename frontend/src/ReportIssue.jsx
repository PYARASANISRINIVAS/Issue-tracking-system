import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getTaxonomy, raiseIssue } from "./api";
import Icon from "./Icons";
import ImagePicker from "./ImagePicker";
import "./ReportIssue.css";

/* Report an issue with a short form. The AI assistant is the floating "Request Assistant" button. */

const PRIORITIES = ["Low", "Medium", "High", "Urgent"];
const PRIORITY_HINT = {
  Low: "Can wait, little impact",
  Medium: "Slows my work down",
  High: "Stops me from working",
  Urgent: "Many people, safety or security",
};

export default function ReportIssue() {
  const navigate = useNavigate();
  const location = useLocation();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState(location.state?.prefill || "");
  const [department, setDepartment] = useState("");
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [images, setImages] = useState([]);
  const [taxonomy, setTaxonomy] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getTaxonomy()
      .then((t) => setTaxonomy(t.departments))
      .catch(() => setError("Could not load the teams. Please refresh the page."));
  }, []);

  const departments = taxonomy ? Object.keys(taxonomy) : [];
  const categories = department && taxonomy ? Object.keys(taxonomy[department] || {}) : [];
  const subCategories = category && taxonomy ? taxonomy[department]?.[category] || [] : [];

  async function submit(e) {
    e.preventDefault();
    if (!title.trim() || !department) return;
    setSaving(true);
    setError("");
    try {
      const res = await raiseIssue({
        title: title.trim(), description: description.trim(), department,
        category: category || null, sub_category: subCategory || null, priority,
        attachment_ids: images.map((i) => i.id),
      });
      navigate(res?.id ? `/issues/${res.id}` : "/my");
    } catch (err) {
      setError(err?.message || "Could not submit your ticket. Please try again.");
      setSaving(false);
    }
  }

  return (
    <div className="rf-page">
      <form className="rf-card" onSubmit={submit}>
        <header className="rf-head">
          <h1>Raise a ticket</h1>
          <p>Tell us what's wrong and we'll send it to the right team.</p>
        </header>

        {error && <div className="rf-error" role="alert"><Icon name="alert" size={15} /> {error}</div>}

        <label className="rf-field">
          <span>Title <em>*</em></span>
          <input type="text" value={title} maxLength={150} required autoFocus
            placeholder="e.g. Can't open company email on my laptop"
            onChange={(e) => setTitle(e.target.value)} />
        </label>

        <label className="rf-field">
          <span>Details</span>
          <textarea rows={3} value={description} maxLength={2000}
            placeholder="What happens, since when, and anything you've already tried."
            onChange={(e) => setDescription(e.target.value)} />
        </label>

        <div className="rf-row">
          <label className="rf-field">
            <span>Team <em>*</em></span>
            <select value={department} required
              onChange={(e) => { setDepartment(e.target.value); setCategory(""); setSubCategory(""); }}>
              <option value="">Choose a team</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="rf-field">
            <span>Category</span>
            <select value={category} disabled={!categories.length}
              onChange={(e) => { setCategory(e.target.value); setSubCategory(""); }}>
              <option value="">{categories.length ? "Not sure" : "—"}</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>

        {subCategories.length > 0 && (
          <label className="rf-field">
            <span>Sub-category</span>
            <select value={subCategory} onChange={(e) => setSubCategory(e.target.value)}>
              <option value="">Not sure</option>
              {subCategories.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        )}

        <div className="rf-field">
          <span id="rf-priority-label">Priority</span>
          <div className="rf-priority" role="radiogroup" aria-labelledby="rf-priority-label">
            {PRIORITIES.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={priority === p}
                className={`p-${p.toLowerCase()}`} onClick={() => setPriority(p)}>
                <i />{p}
              </button>
            ))}
          </div>
          <small className="rf-hint">{PRIORITY_HINT[priority]}</small>
        </div>

        <div className="rf-field">
          <span>Photo or screenshot</span>
          <ImagePicker value={images} onChange={setImages} disabled={saving} />
        </div>

        <footer className="rf-footer">
          <button type="submit" className="rf-submit" disabled={saving || !title.trim() || !department}>
            {saving ? "Submitting…" : <><Icon name="send" size={15} /> Submit ticket</>}
          </button>
        </footer>
      </form>
    </div>
  );
}
