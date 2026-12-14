/* Plain-words text for issue history entries. Used by IssueTimeline and IssueHistory. */

const STATUS_TITLES = {
  Open: "Set back to Open", Acknowledged: "Acknowledged", Working: "Work started",
  Resolved: "Resolved", Closed: "Closed", Reopened: "Reopened", Withdrawn: "Withdrawn",
};

// What each recorded action means, in words people use.
export function describe(item) {
  const from = item.from_status;
  const to = item.to_status;
  switch (item.action) {
    case "raised":
      return { icon: "flag", tone: "purple", title: "Issue raised" };
    case "auto_routed":
      return { icon: "sparkles", tone: "purple", title: `Assistant sent it to ${to}` };
    case "status_changed":
      return {
        icon: to === "Resolved" ? "checkCircle" : to === "Working" ? "wrench" : to === "Acknowledged" ? "check" : "history",
        tone: to === "Resolved" ? "green" : to === "Working" ? "blue" : "purple",
        title: STATUS_TITLES[to] || `Status changed to ${to}`,
        change: [from, to],
        noteLabel: to === "Resolved" ? "Resolution note" : null,
      };
    case "reopened":
      return { icon: "alert", tone: "amber", title: "Reopened", change: [from, "Reopened"] };
    case "withdrawn":
      return { icon: "x", tone: "red", title: "Withdrawn by the employee", change: [from, "Withdrawn"] };
    case "confirmed_closed":
      return { icon: "checkCircle", tone: "green", title: "Fix confirmed, issue closed", change: [from, "Closed"] };
    case "routed":
      return { icon: "arrowRight", tone: "blue", title: `Moved from ${from} to ${to}` };
    case "assigned":
      return { icon: "users", tone: "blue", title: `Assigned to ${to}` };
    case "acknowledged":
      return { icon: "users", tone: "amber", title: "Someone else is affected too", hideNote: true };
    case "priority_raised":
      return { icon: "flag", tone: "amber", title: `Priority raised from ${from} to ${to}` };
    case "sla_warning":
      return { icon: "clock", tone: "amber", title: `SLA: ${to} deadline is close` };
    case "sla_breached":
      return { icon: "alert", tone: "red", title: `SLA: ${to} deadline missed, escalated to managers` };
    default:
      return {
        icon: "info", tone: "purple",
        title: (item.action || "Updated").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        change: from || to ? [from, to] : null,
      };
  }
}

export function actorName(actor, me) {
  if (!actor) return "System";
  if (actor === "assistant") return "Assistant";
  if (me && actor === me) return "You";
  return actor;
}
