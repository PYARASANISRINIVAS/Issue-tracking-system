import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icons";
import "./Modal.css";

/* A simple pop-up: dark backdrop, white panel, title and close button.
   Closes on Escape, on the close button and on a click outside the panel.
   Focus moves into the panel when it opens and back when it closes. */
export default function Modal({ title, onClose, children, wide = false }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  // Once per opening: move focus in, listen for Escape, give focus back on close.
  useEffect(() => {
    const before = document.activeElement;
    panelRef.current?.focus();
    const onKey = (e) => { if (e.key === "Escape") closeRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={panelRef}
        className={`modal-panel ${wide ? "modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}
