/* Shows AI text that may contain light markdown (**bold**, *italic*, `code`, # headings,
   - bullets, 1. numbers, simple | tables |) as plain formatted text. It builds React
   elements only (never HTML strings), so nothing in the text can run as code.
   The output is inline (lines joined with <br>), so it fits inside an existing <p>. */

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|\*[^*\s][^*\n]*?\*|\[[^\]\n]+?\]\([^)\s]+?\))/g;

function inline(text, keyBase) {
  const out = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const key = `${keyBase}-${i++}`;
    if (t.startsWith("**") || t.startsWith("__")) out.push(<strong key={key}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={key} className="rt-code">{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) out.push(t.slice(1, t.indexOf("](")));   // a link: just its text
    else out.push(<em key={key}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function RichText({ text }) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  lines.forEach((raw, n) => {
    let line = raw.trimEnd();
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) return;   // a table's |---|---| line
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return;                     // a horizontal rule
    let node;
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    const bullet = line.match(/^(\s*)[-*•]\s+(.*)$/);
    const numbered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    if (heading) node = <strong key={`h${n}`}>{inline(heading[1].replace(/\*\*/g, ""), `h${n}`)}</strong>;
    else if (bullet) node = <span key={`b${n}`} className="rt-li">{bullet[1].length >= 2 ? "◦ " : "• "}{inline(bullet[2], `b${n}`)}</span>;
    else if (numbered) node = <span key={`o${n}`} className="rt-li">{numbered[2]}. {inline(numbered[3], `o${n}`)}</span>;
    else if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line.trim().slice(1, -1).split("|").map((c) => c.trim()).filter(Boolean).join(" · ");
      node = <span key={`t${n}`}>{inline(line, `t${n}`)}</span>;
    } else node = <span key={`p${n}`}>{inline(line.replace(/^\s*>\s?/, ""), `p${n}`)}</span>;
    if (out.length) out.push(<br key={`br${n}`} />);
    out.push(node);
  });
  // no blank lines at the start or end
  while (out.length && out[out.length - 1]?.type === "br") out.pop();
  return <>{out}</>;
}
