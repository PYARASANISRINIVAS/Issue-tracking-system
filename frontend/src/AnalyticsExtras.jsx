import { useMemo } from "react";
import { Link } from "react-router-dom";
import Icon from "./Icons";
import { parseDbDate, duration } from "./dates";
import "./AnalyticsExtras.css";

/* Analytics page: the Insights section (speed, backlog, problem areas).
   `issues` are all issues the user can see; `timings` maps an issue id
   to what its history says (first response, resolved time, reopens, moves, "Me too"). */

const ACTIVE = ["Open", "Reopened", "Acknowledged", "Working"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BANDS = [
  { label: "Night", hint: "12 am – 6 am", from: 0, to: 6 },
  { label: "Morning", hint: "6 am – 12 pm", from: 6, to: 12 },
  { label: "Afternoon", hint: "12 pm – 6 pm", from: 12, to: 18 },
  { label: "Evening", hint: "6 pm – 12 am", from: 18, to: 24 },
];
const AGE_BUCKETS = [
  { label: "Under 1 day", max: 1, color: "#22c55e" },
  { label: "1 – 3 days", max: 3, color: "#eab308" },
  { label: "3 – 7 days", max: 7, color: "#f97316" },
  { label: "Over a week", max: Infinity, color: "#e11d48" },
];

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function pct(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

// ------------------------------------------------------------------ insights

function InsightTile({ icon, tone, value, label, note }) {
  return (
    <div className={`ax-tile ax-tone-${tone}`}>
      <span className="ax-tile-icon"><Icon name={icon} size={18} /></span>
      <strong>{value}</strong>
      <span className="ax-tile-label">{label}</span>
      <small>{note}</small>
    </div>
  );
}

export function Insights({ issues, timings, now }) {
  const data = useMemo(() => {
    const responseMs = [];
    const resolveMs = [];
    let resolvedFast = 0;
    let everResolved = 0;
    let reopened = 0;
    let moved = 0;
    let meToo = 0;
    let suggested = 0;
    let agreed = 0;
    const heat = DAYS.map(() => BANDS.map(() => 0));
    const ages = AGE_BUCKETS.map(() => 0);
    const categories = {};
    const affected = [];

    issues.forEach((issue) => {
      const raised = parseDbDate(issue.created_at);
      const t = timings[issue.id] || {};
      const first = parseDbDate(t.first_response_at);
      const resolved = parseDbDate(t.resolved_at);

      if (raised && first && first >= raised) responseMs.push(first - raised);
      if (raised && resolved && resolved >= raised) {
        everResolved += 1;
        resolveMs.push(resolved - raised);
        if (resolved - raised <= 24 * 3600 * 1000) resolvedFast += 1;
      }
      if (t.reopens) reopened += 1;
      if (t.moves) moved += 1;
      if (t.me_too) {
        meToo += t.me_too;
        affected.push({ issue, count: t.me_too + 1 });
      }
      if (issue.priority_suggested) {
        suggested += 1;
        if (issue.priority_suggested === issue.priority) agreed += 1;
      }

      if (raised) {
        const day = (raised.getDay() + 6) % 7;   // Monday first
        const band = BANDS.findIndex((b) => raised.getHours() >= b.from && raised.getHours() < b.to);
        heat[day][band] += 1;
      }

      if (ACTIVE.includes(issue.status) && raised) {
        const days = (now - raised) / 86400000;
        ages[AGE_BUCKETS.findIndex((b) => days < b.max)] += 1;
      }

      const key = `${issue.department || "No department"} › ${issue.category || "Other"}`;
      const c = (categories[key] ||= { key, total: 0, open: 0, resolveMs: [] });
      c.total += 1;
      if (ACTIVE.includes(issue.status)) c.open += 1;
      if (raised && resolved && resolved >= raised) c.resolveMs.push(resolved - raised);
    });

    const topCategories = Object.values(categories).sort((a, b) => b.total - a.total).slice(0, 6);
    const heatMax = Math.max(1, ...heat.flat());
    let busiest = null;
    heat.forEach((row, d) => row.forEach((v, b) => {
      if (v && (!busiest || v > busiest.v)) busiest = { v, d, b };
    }));

    return {
      response: median(responseMs), responded: responseMs.length,
      resolve: median(resolveMs), everResolved, resolvedFast,
      reopened, moved, meToo, suggested, agreed,
      heat, heatMax, busiest, ages, topCategories,
      affected: affected.sort((a, b) => b.count - a.count).slice(0, 4),
      active: ages.reduce((s, v) => s + v, 0),
    };
  }, [issues, timings, now]);

  const ageMax = Math.max(1, ...data.ages);
  const catMax = Math.max(1, ...data.topCategories.map((c) => c.total));

  return (
    <section className="ax-insights">
      <h3 className="ax-title">Speed and backlog</h3>

      <div className="ax-tiles">
        <InsightTile icon="clock" tone="blue"
          value={data.response != null ? duration(data.response) : "—"} label="Median first response"
          note={data.responded ? `From raised to an agent's first action · ${data.responded} issues` : "No responses yet"} />
        <InsightTile icon="checkCircle" tone="green"
          value={data.resolve != null ? duration(data.resolve) : "—"} label="Median time to resolve"
          note={data.everResolved ? `From raised to resolved · ${data.everResolved} issues` : "Nothing resolved yet"} />
        <InsightTile icon="flag" tone="violet"
          value={`${pct(data.resolvedFast, data.everResolved)}%`} label="Resolved within 24 hours"
          note={`${data.resolvedFast} of ${data.everResolved} resolved issues`} />
        <InsightTile icon="history" tone={data.reopened ? "orange" : "grey"}
          value={`${pct(data.reopened, data.everResolved)}%`} label="Reopen rate"
          note={`${data.reopened} resolved ${data.reopened === 1 ? "issue was" : "issues were"} reopened by the employee`} />
      </div>

      <div className="ax-grid">
        {/* Backlog age */}
        <div className="ax-card">
          <h4>How long open issues have waited</h4>
          <p className="ax-sub">{data.active} issues still open or in progress</p>
          {data.active === 0 ? <div className="ax-empty">No open issues. 🎉</div> : (
            <ul className="ax-bars">
              {AGE_BUCKETS.map((b, i) => (
                <li key={b.label}>
                  <span className="ax-bar-label">{b.label}</span>
                  <span className="ax-bar-track">
                    <span style={{ width: `${(data.ages[i] / ageMax) * 100}%`, background: b.color }} />
                  </span>
                  <strong>{data.ages[i]}</strong>
                </li>
              ))}
            </ul>
          )}
          {data.ages[3] > 0 && (
            <p className="ax-callout ax-callout-warn">
              <Icon name="alert" size={14} /> {data.ages[3]} {data.ages[3] === 1 ? "issue has" : "issues have"} waited over a week.
            </p>
          )}
        </div>

        {/* When issues come in */}
        <div className="ax-card">
          <h4>When issues are raised</h4>
          <p className="ax-sub">
            {data.busiest
              ? <>Busiest: <strong>{DAYS[data.busiest.d]} {BANDS[data.busiest.b].label.toLowerCase()}</strong> ({data.busiest.v})</>
              : "No issues in this range"}
          </p>
          <div className="ax-heat">
            <span />
            {BANDS.map((b) => <span key={b.label} className="ax-heat-col" title={b.hint}>{b.label}</span>)}
            {DAYS.map((d, di) => (
              <div className="ax-heat-row" key={d}>
                <span className="ax-heat-day">{d}</span>
                {BANDS.map((b, bi) => {
                  const v = data.heat[di][bi];
                  return (
                    <span key={b.label} className="ax-heat-cell" title={`${d} ${b.label.toLowerCase()}: ${v}`}
                      style={{ background: v ? `rgba(79, 70, 229, ${0.15 + 0.85 * (v / data.heatMax)})` : "#f3f4f6",
                               color: v / data.heatMax > 0.5 ? "#fff" : "#374151" }}>
                      {v || ""}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Top categories */}
        <div className="ax-card">
          <h4>Top problem areas</h4>
          <p className="ax-sub">Department and category with the most issues</p>
          {data.topCategories.length === 0 ? <div className="ax-empty">No issues in this range.</div> : (
            <ul className="ax-cats">
              {data.topCategories.map((c, i) => {
                const m = median(c.resolveMs);
                return (
                  <li key={c.key}>
                    <span className="ax-rank">{i + 1}</span>
                    <div className="ax-cat-main">
                      <div className="ax-cat-top"><span>{c.key}</span><strong>{c.total}</strong></div>
                      <span className="ax-bar-track"><span style={{ width: `${(c.total / catMax) * 100}%` }} /></span>
                      <small>{c.open} open{m != null ? ` · usually resolved in ${duration(m)}` : ""}</small>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Signals */}
        <div className="ax-card">
          <h4>Signals worth a look</h4>
          <p className="ax-sub">Routing, shared problems and the assistant's priority</p>
          <ul className="ax-signals">
            <li>
              <span className="ax-signal-icon ax-tone-blue"><Icon name="send" size={15} /></span>
              <div><strong>{data.moved} moved to another department</strong>
                <small>{pct(data.moved, issues.length)}% of issues started in the wrong queue</small></div>
            </li>
            <li>
              <span className="ax-signal-icon ax-tone-orange"><Icon name="users" size={15} /></span>
              <div><strong>{data.meToo} "Me too" {data.meToo === 1 ? "click" : "clicks"}</strong>
                <small>{data.affected.length ? "Shared problems are listed below" : "No shared problems reported"}</small></div>
            </li>
            <li>
              <span className="ax-signal-icon ax-tone-violet"><Icon name="sparkles" size={15} /></span>
              <div><strong>{data.suggested ? `${pct(data.agreed, data.suggested)}% kept the assistant's priority` : "No assistant priorities yet"}</strong>
                <small>{data.suggested ? `${data.agreed} of ${data.suggested} issues reported with the chat assistant` : "Issues reported with the chat assistant appear here"}</small></div>
            </li>
          </ul>
          {data.affected.length > 0 && (
            <div className="ax-affected">
              {data.affected.map(({ issue, count }) => (
                <Link key={issue.id} to={`/issues/${issue.id}`} className="ax-affected-row">
                  <span>#{issue.id} {issue.title}</span><strong>{count} people</strong>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
