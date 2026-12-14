import { useEffect, useState } from "react";
import { getDepartmentCategories, saveDepartmentCategories } from "./api";
import Icon from "./Icons";
import Modal from "./Modal";
import "./CategoryEditor.css";

/* Admin: a department's categories and their sub-categories. The report form, the assistant
   (it picks the sub-category from this list) and routing use the saved list at once.
   Existing issues keep the names they were raised with. */
export default function CategoryEditor({ department, onClose, onSaved }) {
  const [cats, setCats] = useState(null);   // [{ name, subs: [] }]
  const [newCat, setNewCat] = useState("");
  const [newSub, setNewSub] = useState({});  // category index -> text
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let live = true;
    getDepartmentCategories(department)
      .then((c) => { if (live) setCats(Object.entries(c).map(([name, subs]) => ({ name, subs }))); })
      .catch((e) => { if (live) setErr(e.message || "Could not load the categories."); });
    return () => { live = false; };
  }, [department]);

  const tidy = (s) => s.replace(/\s+/g, " ").trim();
  const isOther = (c) => c.name.toLowerCase() === "other";
  function update(fn) { setCats((cs) => fn(cs.map((c) => ({ ...c, subs: [...c.subs] })))); setDirty(true); setErr(""); }

  function addCategory(e) {
    e.preventDefault();
    const name = tidy(newCat);
    if (!name) return;
    if (cats.some((c) => c.name.toLowerCase() === name.toLowerCase())) { setErr(`"${name}" is already there.`); return; }
    // New categories go before "Other", which stays last.
    update((cs) => { const i = cs.findIndex(isOther); cs.splice(i < 0 ? cs.length : i, 0, { name, subs: [] }); return cs; });
    setNewCat("");
  }

  function addSub(i) {
    const name = tidy(newSub[i] || "");
    if (!name) return;
    if (cats[i].subs.some((s) => s.toLowerCase() === name.toLowerCase())) { setErr(`"${name}" is already in ${cats[i].name}.`); return; }
    update((cs) => { cs[i].subs.push(name); return cs; });
    setNewSub((n) => ({ ...n, [i]: "" }));
  }

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const saved = await saveDepartmentCategories(department, Object.fromEntries(cats.map((c) => [c.name, c.subs])));
      onSaved(`${department} categories saved. The report form and the assistant use them now.`, saved);
    } catch (e) {
      setErr(e.message || "Could not save.");
      setBusy(false);
    }
  }

  function close() {
    if (dirty && !window.confirm("Close without saving your changes?")) return;
    onClose();
  }

  return (
    <Modal title={`${department}: categories and sub-categories`} onClose={close} wide>
      {!cats ? <p className="ce-note">{err || "Loading…"}</p> : (
        <div className="ce">
          <p className="ce-note">
            The assistant chooses the sub-category from this list when an employee describes a problem. Changes
            apply to new issues; existing issues keep their names.
          </p>
          <ul className="ce-list">
            {cats.map((c, i) => (
              <li key={c.name} className="ce-cat">
                <div className="ce-cat-head">
                  <strong>{c.name}</strong>
                  <span className="ce-count">{c.subs.length ? `${c.subs.length} sub-categories` : "no sub-categories"}</span>
                  {!isOther(c) && (
                    <button type="button" className="ce-icon" disabled={busy} aria-label={`Remove category ${c.name}`}
                      title="Remove category" onClick={() => update((cs) => cs.filter((_, k) => k !== i))}>
                      <Icon name="trash" size={14} />
                    </button>
                  )}
                </div>
                <div className="ce-subs">
                  {c.subs.map((s, k) => (
                    <span key={s} className="ce-chip">
                      {s}
                      <button type="button" disabled={busy} aria-label={`Remove ${s}`}
                        onClick={() => update((cs) => { cs[i].subs.splice(k, 1); return cs; })}>
                        <Icon name="x" size={11} strokeWidth={2.6} />
                      </button>
                    </span>
                  ))}
                  <form className="ce-add-sub" onSubmit={(e) => { e.preventDefault(); addSub(i); }}>
                    <input placeholder="Add sub-category" maxLength={60} value={newSub[i] || ""} disabled={busy}
                      aria-label={`New sub-category in ${c.name}`}
                      onChange={(e) => setNewSub((n) => ({ ...n, [i]: e.target.value }))} />
                    <button type="submit" disabled={busy || !tidy(newSub[i] || "")} aria-label={`Add to ${c.name}`}>
                      <Icon name="plus" size={13} strokeWidth={2.6} />
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
          <form className="ce-add-cat" onSubmit={addCategory}>
            <input placeholder="New category, e.g. Mobile devices" maxLength={60} value={newCat} disabled={busy}
              aria-label="New category name" onChange={(e) => setNewCat(e.target.value)} />
            <button type="submit" disabled={busy || !tidy(newCat)}><Icon name="plus" size={14} /> Add category</button>
          </form>
          {err && <p className="ce-err" role="alert">{err}</p>}
          <div className="ce-actions">
            <button type="button" className="ce-btn ghost" onClick={close} disabled={busy}>Cancel</button>
            <button type="button" className="ce-btn" onClick={save} disabled={busy || !dirty}>
              {busy ? "Saving…" : "Save categories"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
