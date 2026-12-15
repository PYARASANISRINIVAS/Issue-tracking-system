import { useEffect, useRef, useState } from "react";
import Icon from "./Icons";
import "./MicButton.css";

// Speech to text with the browser's own speech recognition (Chrome, Edge).
// Where the browser has none (Firefox), the button is not shown at all.
// The words are only put into the box: the user still checks them and presses Send.
const Recognition = typeof window !== "undefined"
  ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

const ERRORS = {
  "not-allowed": "Microphone blocked. Allow it from the icon in the address bar.",
  "service-not-allowed": "Speech typing is turned off in this browser.",
  "audio-capture": "No microphone found.",
  "no-speech": "I didn't hear anything. Press the mic and try again.",
  network: "Speech typing needs the internet and couldn't reach the speech service.",
  "language-not-supported": "This language isn't supported for speech typing.",
};

export default function MicButton({ value, onChange, disabled = false, maxLength, className = "" }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const rec = useRef(null);
  const lastSet = useRef(null);
  const latest = useRef({ onChange, maxLength });
  useEffect(() => { latest.current = { onChange, maxLength }; });

  // Stop on close, when the chat gets busy, or when the box changes some other way
  // (the user typed, or the message was sent and the box emptied).
  useEffect(() => () => rec.current?.abort(), []);
  useEffect(() => { if (disabled) rec.current?.abort(); }, [disabled]);
  useEffect(() => {
    if (rec.current && lastSet.current !== null && value !== lastSet.current) rec.current.abort();
  }, [value]);
  useEffect(() => {
    if (!error) return undefined;
    const t = setTimeout(() => setError(""), 5000);
    return () => clearTimeout(t);
  }, [error]);

  if (!Recognition) return null;

  function start() {
    const r = new Recognition();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    const base = value || "";
    const gap = base && !/\s$/.test(base) ? " " : "";
    lastSet.current = base;

    r.onresult = (e) => {
      let said = "";
      for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
      said = said.trim();
      if (!said) return;
      let next = base + gap + said;
      if (latest.current.maxLength) next = next.slice(0, latest.current.maxLength);
      lastSet.current = next;
      latest.current.onChange(next);
    };
    r.onerror = (e) => { if (e.error !== "aborted") setError(ERRORS[e.error] || "Speech typing stopped. Please try again."); };
    r.onend = () => { rec.current = null; lastSet.current = null; setListening(false); };

    try {
      r.start();
      rec.current = r;
      setError("");
      setListening(true);
    } catch {
      setError("Speech typing couldn't start. Please try again.");
    }
  }

  function toggle() {
    if (rec.current) rec.current.stop();
    else start();
  }

  return (
    <span className={`mic-wrap ${className}`}>
      <button type="button" className={`mic-btn ${listening ? "on" : ""}`} onClick={toggle}
        disabled={disabled && !listening}
        aria-label={listening ? "Stop speech typing" : "Speak instead of typing"}
        aria-pressed={listening}
        title={listening ? "Listening… press to stop" : "Speak instead of typing"}>
        <Icon name={listening ? "micStop" : "mic"} size={16} />
      </button>
      {error && <span className="mic-error" role="alert">{error}</span>}
    </span>
  );
}
