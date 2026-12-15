import { useEffect, useRef, useState } from "react";
import RichText from "./RichText";
import { useNavigate } from "react-router-dom";
import {
  agentBotMessage, agentBotRelated, agentBotIssue, updateStatus, resolutionChat, getUser, assignIssue,
  updateUserAvailability, createAlert, createUser,
  getAgentChats, getAgentChat, createAgentChat, saveAgentChat, deleteAgentChat,
} from "./api";
import Icon from "./Icons";
import MicButton from "./MicButton";
import { formatDateTime } from "./dates";
import "./AgentAssistant.css";

/* Department assistant for agents and managers.
   A round button opens the mini chat; the top-right icon switches to full screen and back.
   The chat lives in the layout, so it stays open (and keeps its messages) while you move
   between pages. The assistant never changes an issue by itself: every change is a button
   the agent clicks, which calls the same endpoints as the rest of the app. */

const STATUS_FOR = { acknowledge: "Acknowledged", start: "Working" };   // closing is the employee's step
const DONE_WORD = { acknowledge: "accepted", start: "moved to Working", close: "closed", resolve: "resolved",
  assign: "assigned" };
const SLA_TEXT = { overdue: "Overdue", due_soon: "Due soon", on_track: "On track" };
// cmd: the app's own buttons - the server reads them without an AI call
const START_CHIPS = [
  { label: "What should I do first?", text: "what should i solve first", cmd: true },
  { label: "My open issues", text: "show my issues", cmd: true },
  { label: "Overdue", text: "show overdue issues", cmd: true },
  { label: "Resolve one by one", text: "resolve issues", cmd: true },
];
// Managers: the whole company, its people and the SLA.
const MANAGER_CHIPS = [
  { label: "Team workload", text: "show team workload", cmd: true },
  { label: "SLA this month", text: "sla report", cmd: true },
  { label: "Overdue issues", text: "show overdue issues", cmd: true },
  { label: "Today's updates", text: "updates today", cmd: true },
];
const MANAGER_WELCOME = "Hi! I'm your manager assistant. Ask about the team (\"who is overloaded?\"), one person "
  + "(\"how is ravi doing?\"), the SLA (\"SLA this week\") or what changed (\"any updates today?\"). I can also "
  + "assign, update or close issues and mark agents away or back, always after you click.";
// The first message, worded for any department. Its text is filled in when shown, because the
// department may arrive from the server after the chat first opens.
const WELCOME = { from: "bot", welcome: true, chips: START_CHIPS };
const welcomeText = (dept) => `Hi! I'm your ${dept ? `${dept} ` : ""}department assistant. I can find, explain and `
  + "update your issues, for example \"show my open issues\", \"details of 45\" or \"resolve issues\" to go "
  + "through them one by one.";
// Kept when the chat is saved (in this tab and on the server): not the typing flag, and never a
// new user's password - it is shown once on the card only.
const unflag = (list) => list.map(({ typing, ...m }) => (   // eslint-disable-line no-unused-vars
  m.created?.password ? { ...m, created: { ...m.created, password: null } } : m));

function load(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    if (saved && Array.isArray(saved.messages)) return saved;
  } catch { /* start fresh */ }
  return null;
}

export default function AgentAssistant() {
  const me = getUser();
  const key = `agentbot:${me?.username}`;
  const saved = useRef(load(key)).current;
  const navigate = useNavigate();
  const [open, setOpen] = useState(saved?.open || false);
  const [full, setFull] = useState(saved?.full || false);
  const [messages, setMessages] = useState(saved?.messages || [WELCOME]);
  const [resolving, setResolving] = useState(saved?.resolving || null);
  const [ctx, setCtx] = useState(saved?.ctx || []);      // issues the chat is about ("it", "this one")
  const [popup, setPopup] = useState(null);               // full details of one issue
  const [closing, setClosing] = useState(false);          // playing the close animation
  const [chatId, setChatId] = useState(saved?.chatId || null);   // the saved chat being shown
  const [chats, setChats] = useState([]);                         // the agent's saved chats
  const [showList, setShowList] = useState(false);                // chat list (mini window)
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef(null);
  const inputRef = useRef(null);

  // Keep the chat for this browser tab, so it survives page changes and refreshes.
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify({ open, full, messages: unflag(messages.slice(-60)), resolving, ctx, chatId }));
  }, [key, open, full, messages, resolving, ctx, chatId]);

  // Saved chats: the list loads when the assistant opens; the open chat is saved shortly after each change.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    getAgentChats().then((list) => { if (live) setChats(list); }).catch(() => {});
    return () => { live = false; };
  }, [open]);

  useEffect(() => {
    if (!chatId) return undefined;
    const t = setTimeout(() => {
      const title = messages.find((m) => m.from === "me")?.text || "New chat";
      saveAgentChat(chatId, title, { messages: unflag(messages.slice(-80)), ctx, resolving })
        .then(() => setChats((list) => {
          const now = new Date().toISOString().slice(0, 19).replace("T", " ");
          const rest = list.filter((x) => x.id !== chatId);
          const mine = list.find((x) => x.id === chatId) || { id: chatId, created_at: now };
          return [{ ...mine, title: title.slice(0, 60), updated_at: now }, ...rest];
        }))
        .catch(() => {});
    }, 700);
    return () => clearTimeout(t);
  }, [chatId, messages, ctx, resolving]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages, busy, open, full]);
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open, full]);
  useEffect(() => {
    if (!full && !popup) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (popup) setPopup(null); else setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, popup]);

  // New assistant replies type out word by word; cards and buttons appear when the text is done.
  const push = (...m) => setMessages((list) => [...list, ...m.map((x) => (x.from === "bot" && x.text ? { ...x, typing: true } : x))]);
  const patch = (idx, p) => setMessages((list) => list.map((m, i) => (i === idx ? { ...m, ...p } : m)));
  const say = (text, extra = {}) => push({ from: "bot", text, ...extra });
  // The "Write the note now / Cancel" buttons only belong to the question being answered.
  const dropStepChips = () => setMessages((list) => list.map((m) => (m.chips?.some((c) => c.action) ? { ...m, chips: undefined } : m)));

  // Clicking an issue number shows its full details in a pop-up inside the chat.
  async function openIssue(id) {
    setPopup({ id, loading: true });
    try {
      const d = await agentBotIssue(id);
      setPopup(d);
      setCtx([id]);
    } catch (err) {
      setPopup({ id, error: err.message || "Could not load this issue." });
    }
  }

  function openPage(id) {
    setPopup(null);
    setFull(false);   // the issue page opens behind the mini chat, which stays open
    navigate(`/issues/${id}`);
  }

  function hide() {
    setClosing(true);
    setTimeout(() => { setClosing(false); setFull(false); setOpen(false); }, 260);
  }

  // The last few messages, so "it" and follow-ups make sense to the assistant.
  const history = () => messages.filter((m) => m.text && !m.kind).slice(-6)
    .map((m) => ({ role: m.from === "me" ? "agent" : "assistant", text: m.text.slice(0, 1000) }));

  // ---------- typed messages ----------
  // fromButton: one of the app's own buttons (no AI needed); typed text and AI suggestions go to the AI
  async function send(text, fromButton = false) {
    const t = (text ?? input).trim();
    if (!t || busy) return;
    setInput("");
    push({ from: "me", text: t });
    if (!chatId) {
      try {
        const { id } = await createAgentChat(t, { messages: [...messages, { from: "me", text: t }], ctx: [] });
        setChatId(id);
      } catch { /* the chat still works; it just isn't saved */ }
    }
    if (resolving) return answer(t);
    setBusy(true);
    try {
      const res = await agentBotMessage(t, history(), ctx, fromButton);
      if (res.issue) setCtx([res.issue.id]);
      else if (res.issues?.length) setCtx(res.issues.map((i) => i.id));
      if (res.kind === "common") {
        say(res.reply);
        setFull(false);
        navigate("/common");
      } else if (res.kind === "details") {
        push({ from: "bot", kind: "details", text: res.reply, issue: res.issue, chips: res.chips });
        if (/\b(full|complete|everything|all) (details?|info|report)\b/i.test(t)) setPopup(res.issue);
      } else if (res.kind === "walk") {
        say(res.reply);
        push({ from: "bot", kind: "walk", issues: res.issues, index: 0, tally: {}, count: res.count });
      } else if (res.kind === "action" && res.action === "resolve") {
        if (res.issues.length === 1) {
          say(res.reply);
          await startResolve([res.issues[0].id], null);
        } else {
          push({ from: "bot", kind: "action", action: "resolve", text: res.reply, issues: res.issues,
            picked: res.issues.map((i) => i.id) });
        }
      } else if (res.kind === "action") {
        push({ from: "bot", kind: "action", action: res.action, text: res.reply, issues: res.issues,
          picked: res.issues.map((i) => i.id), note: "", chips: res.chips });
      } else if (["team", "person", "sla", "updates", "availability", "alert", "add_user"].includes(res.kind)) {
        if (res.person?.issues?.length) setCtx(res.person.issues.map((i) => i.id));
        const { reply, ...rest } = res;
        push({ from: "bot", ...rest, text: reply });
      } else {
        push({ from: "bot", kind: res.kind, text: res.reply, issues: res.issues, stats: res.stats, chips: res.chips,
          count: res.count });
      }
    } catch (err) {
      say(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // ---------- resolve: a couple of questions, then one note ----------
  // ids: the issues that get the note; walk: the walk to continue afterwards (or null).
  async function startResolve(ids, walk) {
    const r = { ids, primary: ids[0], chat: [], walk };
    setResolving(r);
    await ask(r);
  }

  async function ask(r, finish = false) {
    setBusy(true);
    try {
      const res = await resolutionChat(r.primary, r.chat, finish);
      if (res.question) {
        const next = { ...r, chat: [...r.chat, { role: "assistant", text: res.question }] };
        setResolving(next);
        say(res.question, { chips: [{ label: "Write the note now", action: "finish" }, { label: "Cancel", action: "cancel" }] });
      } else {
        setResolving(null);
        push({ from: "bot", kind: "note", text: "Here's the resolution note. Edit it if you like, then resolve.",
          note: res.summary.resolution_note, ids: r.ids, walk: r.walk });
      }
    } catch (err) {
      setResolving(null);
      push({ from: "bot", kind: "note", text: `${err.message || "The assistant is busy."} You can write the note yourself:`,
        note: "", ids: r.ids, walk: r.walk });
    } finally {
      setBusy(false);
    }
  }

  async function answer(t) {
    dropStepChips();
    const r = { ...resolving, chat: [...resolving.chat, { role: "agent", text: t }] };
    setResolving(r);
    await ask(r);
  }

  function chip(c) {
    if (c.action) dropStepChips();
    if (c.action === "finish" && resolving) {
      push({ from: "me", text: "Write the note now" });
      return ask(resolving, true);
    }
    if (c.action === "cancel" && resolving) {
      const walk = resolving.walk;
      setResolving(null);
      push({ from: "me", text: "Cancel" });
      say("OK, nothing was changed.");
      if (walk) nextWalk(walk, "skipped");
      return undefined;
    }
    return send(c.text, !!c.cmd);
  }

  // Applies a status to several issues; returns the ids that worked.
  async function apply(ids, status, note) {
    const ok = [];
    const failed = [];
    for (const id of ids) {
      try {
        await updateStatus(id, status, note || null);
        ok.push(id);
      } catch (err) {
        failed.push(`#${id}: ${err.message}`);
      }
    }
    return { ok, failed };
  }

  // Each issue goes to the agent the plan names for it.
  async function assignAll(issues) {
    const ok = [];
    const failed = [];
    for (const i of issues) {
      try {
        await assignIssue(i.id, i.assign_to);
        ok.push(i.id);
      } catch (err) {
        failed.push(`#${i.id}: ${err.message}`);
      }
    }
    return { ok, failed };
  }

  // Managers: create the account from the filled-in form, through the Admin page's endpoint.
  async function addUser(idx, m) {
    const d = m.draft;
    patch(idx, { done: "working" });
    setBusy(true);
    try {
      const r = await createUser({
        username: d.username.trim(), email: d.email.trim(), mobile: d.mobile.trim(), role: d.role,
        department: d.role === "agent" ? d.department : null,
      });
      patch(idx, { done: "yes", created: { username: r.username, password: r.password, emailed: r.emailed, email: r.email } });
    } catch (err) {
      patch(idx, { done: undefined, error: err.message });
    } finally {
      setBusy(false);
    }
  }

  // Post the alert drafted in the chat, through the app's normal alert endpoint.
  async function postAlert(idx, m) {
    const d = m.draft;
    patch(idx, { done: "working" });
    setBusy(true);
    try {
      await createAlert({
        department: d.department, title: d.title.trim(), message: d.message?.trim() || null,
        starts_at: null, ends_at: d.ends_local ? new Date(d.ends_local).toISOString() : null,
      });
      patch(idx, { done: "yes" });
      say(`✓ Alert posted for ${d.department}. Employees see it now${d.ends_local ? " until it ends" : " until you remove it"}`
        + "; you can edit or remove it on the Alerts page.");
    } catch (err) {
      patch(idx, { done: undefined });
      say("The alert wasn't posted.", { error: err.message });
    } finally {
      setBusy(false);
    }
  }

  // Managers: mark an agent away or available (the button on the availability card).
  async function setAvailability(idx, m) {
    patch(idx, { done: "working" });
    setBusy(true);
    try {
      await updateUserAvailability(m.person.id, m.available);
      patch(idx, { done: "yes", person: { ...m.person, available: m.available } });
      const name = m.person.username;
      say(`✓ ${name} is now ${m.available ? "available" : "away"}.`, !m.available && m.person.open ? {
        chips: [{ label: `Reassign ${name}'s ${m.person.open} issue${m.person.open > 1 ? "s" : ""}`,
          text: `reassign issues of ${name}`, cmd: true }],
      } : {});
    } catch (err) {
      patch(idx, { done: undefined });
      say("Nothing was changed.", { error: err.message });
    } finally {
      setBusy(false);
    }
  }

  const list = (ids) => ids.map((i) => `#${i}`).join(", ");

  async function resolveWithNote(idx, m, note) {
    if (!note.trim()) return;
    patch(idx, { done: "working" });
    setBusy(true);
    const { ok, failed } = await apply(m.ids, "Resolved", note.trim());
    patch(idx, { done: "yes", note });
    say(ok.length ? `✓ Resolved ${list(ok)}. ${ok.length === 1 ? "The employee was" : "The employees were"} notified.` : "",
      failed.length ? { error: failed.join(" · ") } : {});
    try {
      const rel = (await agentBotRelated(m.ids[0])).filter((i) => !m.ids.includes(i.id));
      if (rel.length) {
        push({ from: "bot", kind: "related", text: `${rel.length} other open issue${rel.length > 1 ? "s look" : " looks"} like the same problem:`,
          issues: rel, picked: rel.map((i) => i.id), note: note.trim() });
      }
    } catch { /* related issues are only a suggestion */ }
    setBusy(false);
    if (m.walk) nextWalk(m.walk, ok.length ? "resolved" : "skipped");
  }

  async function runAction(idx, m) {
    const ids = m.picked;
    if (!ids.length) return;
    if (m.action === "resolve" || m.action === "close") {   // an old "close" card resolves too
      patch(idx, { done: "yes" });
      say(`OK, ${ids.length} issue${ids.length > 1 ? "s" : ""}. A couple of quick questions about the fix:`);
      return startResolve(ids, null);
    }
    patch(idx, { done: "working" });
    setBusy(true);
    const { ok, failed } = m.action === "assign"
      ? await assignAll(m.issues.filter((i) => ids.includes(i.id)))
      : await apply(ids, STATUS_FOR[m.action], m.note?.trim());
    setBusy(false);
    patch(idx, { done: "yes" });
    say(ok.length ? `✓ ${list(ok)} ${DONE_WORD[m.action]}.` : "Nothing was changed.",
      failed.length ? { error: failed.join(" · ") } : {});
    return undefined;
  }

  async function resolveRelated(idx, m) {
    if (!m.picked.length) return;
    patch(idx, { done: "working" });
    setBusy(true);
    const { ok, failed } = await apply(m.picked, "Resolved", m.note);
    setBusy(false);
    patch(idx, { done: "yes" });
    say(ok.length ? `✓ Resolved ${list(ok)} with the same note.` : "Nothing was changed.",
      failed.length ? { error: failed.join(" · ") } : {});
  }

  // ---------- one by one ----------
  function nextWalk(w, result) {
    const tally = { ...w.tally, [result]: (w.tally[result] || 0) + 1 };
    if (w.index + 1 < w.issues.length) {
      push({ from: "bot", kind: "walk", issues: w.issues, index: w.index + 1, tally });
    } else {
      say(`That's all of them. ${summary(tally)}`, { chips: START_CHIPS });
    }
  }

  function summary(t) {
    const parts = Object.entries(t).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`);
    return parts.length ? `Done: ${parts.join(", ")}.` : "";
  }

  async function walkStep(idx, m, what) {
    const issue = m.issues[m.index];
    const w = { issues: m.issues, index: m.index, tally: m.tally };
    if (what === "stop") {
      patch(idx, { done: "Stopped" });
      say(`Stopped. ${summary(m.tally)}`, { chips: START_CHIPS });
      return;
    }
    if (what === "skip") {
      patch(idx, { done: "Skipped" });
      nextWalk(w, "skipped");
      return;
    }
    if (what === "resolve") {
      patch(idx, { done: "Resolving…" });
      await startResolve([issue.id], w);
      return;
    }
    const status = what === "accept" ? "Acknowledged" : "Working";
    patch(idx, { done: "working" });
    setBusy(true);
    const { ok, failed } = await apply([issue.id], status);
    setBusy(false);
    patch(idx, { done: ok.length ? (what === "accept" ? "Accepted ✓" : "Working ✓") : "Not changed" });
    if (failed.length) say("", { error: failed.join(" · ") });
    nextWalk(w, ok.length ? (what === "accept" ? "accepted" : "started") : "skipped");
  }

  async function detailAction(what, issue) {
    setPopup(null);
    if (what === "resolve") {
      push({ from: "me", text: `Resolve #${issue.id}` });
      say("Sure. Just a couple of quick questions.");
      return startResolve([issue.id], null);
    }
    if (what === "related") {
      push({ from: "me", text: `Related issues for #${issue.id}` });
      setBusy(true);
      try {
        const rel = await agentBotRelated(issue.id);
        if (rel.length) {
          setCtx(rel.map((i) => i.id));
          push({ from: "bot", kind: "list", text: `${rel.length} other open issue${rel.length > 1 ? "s look" : " looks"} like the same problem:`, issues: rel });
        } else say(`No other open issues look like #${issue.id}.`);
      } catch (err) { say(err.message || "Could not look that up."); }
      setBusy(false);
      return undefined;
    }
    const action = { accept: "acknowledge", start: "start", close: "close" }[what];
    push({ from: "me", text: `${what[0].toUpperCase()}${what.slice(1)} #${issue.id}` });
    push({ from: "bot", kind: "action", action, text: { acknowledge: `Accept #${issue.id}? It'll move to Acknowledged and be assigned to you.`,
      start: `Start working on #${issue.id}?`, close: `Close #${issue.id}?` }[action], issues: [issue], picked: [issue.id], note: "" });
    return undefined;
  }

  function cancelNote(idx, m) {
    patch(idx, { done: "Cancelled" });
    say("OK, nothing was changed.");
    if (m.walk) nextWalk(m.walk, "skipped");
  }

  function newChat() {
    setResolving(null);
    setPopup(null);
    setCtx([]);
    setChatId(null);
    setMessages([WELCOME]);
    setShowList(false);
  }

  async function openChat(id) {
    if (id === chatId) { setShowList(false); return; }
    try {
      const chat = await getAgentChat(id);
      setMessages(chat.data?.messages?.length ? chat.data.messages : [WELCOME]);
      setCtx(chat.data?.ctx || []);
      setResolving(chat.data?.resolving || null);
      setPopup(null);
      setChatId(id);
      setShowList(false);
    } catch (err) {
      say(err.message || "Could not open that chat.");
    }
  }

  async function removeChat(chat) {
    if (!window.confirm(`Delete the chat "${chat.title}"?\n\nThis can't be undone. Your issues are not affected.`)) return;
    try {
      await deleteAgentChat(chat.id);
      setChats((list) => list.filter((x) => x.id !== chat.id));
      if (chat.id === chatId) newChat();
    } catch (err) {
      window.alert(err.message || "Could not delete the chat.");
    }
  }

  if (!open) {
    return (
      <button type="button" className="ab-fab" onClick={() => setOpen(true)} aria-label="Open the department assistant">
        <Icon name="sparkles" size={18} /> Assistant
      </button>
    );
  }

  return (
    <>
      <div className={`ab-backdrop ${full && !closing ? "show" : ""}`} onClick={() => setFull(false)} />
      <section className={`ab-panel ${full ? "full" : ""} ${closing ? "leaving" : ""}`} aria-label="Department assistant">
        <header className="ab-head">
          <span className="ab-avatar"><Icon name="sparkles" size={16} /></span>
          <div className="ab-title">
            <strong>{me?.role === "manager" ? "Manager assistant" : "Department assistant"}</strong>
            <span>{me?.role === "manager" ? "Whole company · " : me?.department ? `${me.department} · ` : ""}asks before changing anything</span>
          </div>
          <button type="button" onClick={() => setShowList((s) => !s)} title="Your chats" aria-label="Your chats"
            className={showList ? "on" : ""}><Icon name="panel" size={15} /></button>
          <button type="button" onClick={newChat} title="New chat" aria-label="New chat"><Icon name="plus" size={16} /></button>
          <button type="button" onClick={() => setFull((f) => !f)} title={full ? "Small window" : "Full screen"}
            aria-label={full ? "Small window" : "Full screen"}>
            <Icon name={full ? "minimize" : "maximize"} size={15} />
          </button>
          <button type="button" onClick={hide} title="Hide (the chat is kept)"
            aria-label="Hide the assistant"><Icon name="minus" size={16} /></button>
        </header>

        <div className="ab-shell">
        <ChatList chats={chats} current={chatId} show={showList || full} onNew={newChat} onOpen={openChat}
          onDelete={removeChat} onClose={() => setShowList(false)} overlay={!full} />
        <div className="ab-main">
        <div className="ab-body">
          {messages.map((m, i) => (
            <Message key={i} idx={i}
              m={m.welcome ? { ...m, ...(me?.role === "manager" ? { text: MANAGER_WELCOME, chips: MANAGER_CHIPS }
                : { text: welcomeText(me?.department) }) } : m}
              onAvailability={setAvailability} onAlert={postAlert} onAddUser={addUser} busy={busy} onChip={chip} onOpen={openIssue}
              onPatch={patch} onAction={runAction} onWalk={walkStep} onResolveNote={resolveWithNote}
              onNoteCancel={cancelNote} onRelated={resolveRelated} onDetail={detailAction} />
          ))}
          {busy && <div className="ab-msg bot"><span className="ab-typing"><i /><i /><i /></span></div>}
          <div ref={bottom} />
        </div>

        {popup && <IssuePopup d={popup} busy={busy} onClose={() => setPopup(null)} onPage={openPage} onDetail={detailAction} />}

        <form className="ab-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} maxLength={500}
            placeholder={resolving ? "Type your answer…" : me?.role === "manager"
              ? "Ask about the team, a person, the SLA or any issue" : "Ask about your issues, e.g. show my open issues"} disabled={busy} />
          <MicButton value={input} onChange={setInput} disabled={busy} maxLength={500} />
          <button type="submit" disabled={busy || !input.trim()} aria-label="Send"><Icon name="send" size={15} /></button>
        </form>
        </div>
        </div>
      </section>
    </>
  );
}

function Message({ m, idx, busy, onChip, onOpen, onPatch, onAction, onWalk, onResolveNote, onNoteCancel, onRelated, onDetail,
  onAvailability, onAlert, onAddUser }) {
  if (m.from === "me") return <div className="ab-msg me"><p>{m.text}</p></div>;
  if (m.typing) {
    return <div className="ab-msg bot"><TypeText text={m.text} onDone={() => onPatch(idx, { typing: false })} /></div>;
  }
  const toggle = (id) => onPatch(idx, { picked: m.picked.includes(id) ? m.picked.filter((x) => x !== id) : [...m.picked, id] });
  const locked = busy || !!m.done;
  return (
    <div className="ab-msg bot">
      {m.text && <p><RichText text={m.text} /></p>}
      {m.error && <p className="ab-error">{m.error}</p>}

      {m.kind === "list" && m.issues?.length > 0 && (
        <>
          <div className="ab-count">
            {m.count > m.issues.length ? `Showing ${m.issues.length} of ${m.count} issues` : `${m.issues.length} issue${m.issues.length !== 1 ? "s" : ""}`}
          </div>
          <IssueTable issues={m.issues} onOpen={onOpen} />
        </>
      )}

      {(m.kind === "action" || m.kind === "related") && (
        <div className="ab-card">
          <IssueTable issues={m.issues} onOpen={onOpen} picked={m.picked} onToggle={locked ? null : toggle} />
          {m.kind === "action" && m.action === "close" && !m.done && (
            <span className="mic-field">
              <textarea className="ab-note small" placeholder="Reason for closing (optional)" value={m.note}
                onChange={(e) => onPatch(idx, { note: e.target.value })} maxLength={2000} />
              <MicButton className="in-field" value={m.note} maxLength={2000} disabled={locked}
                onChange={(t) => onPatch(idx, { note: t })} />
            </span>
          )}
          {!m.done ? (
            <div className="ab-actions">
              <button type="button" className="primary" disabled={locked || !m.picked.length}
                onClick={() => (m.kind === "related" ? onRelated(idx, m) : onAction(idx, m))}>
                {m.kind === "related" ? `Resolve ${m.picked.length} with the same note`
                  : `${{ resolve: "Resolve", close: "Close", acknowledge: "Accept", start: "Start working on", assign: "Assign" }[m.action]} ${m.picked.length} issue${m.picked.length !== 1 ? "s" : ""}`}
              </button>
              <button type="button" disabled={locked} onClick={() => onPatch(idx, { done: "Cancelled" })}>
                {m.kind === "related" ? "Done" : "Cancel"}
              </button>
            </div>
          ) : <span className="ab-done">{m.done === "yes" ? "✓ Done" : m.done === "working" ? "Working…" : m.done}</span>}
        </div>
      )}

      {m.kind === "details" && m.issue && <DetailsCard d={m.issue} busy={busy} onOpen={onOpen} onDetail={onDetail} />}

      {m.kind === "walk" && <WalkCard m={m} idx={idx} locked={locked} onOpen={onOpen} onWalk={onWalk} />}

      {m.kind === "note" && (
        <div className="ab-card">
          <span className="mic-field">
            <textarea className="ab-note" value={m.note} disabled={!!m.done} maxLength={2000}
              onChange={(e) => onPatch(idx, { note: e.target.value })} placeholder="- What caused it&#10;- What was done" />
            {!m.done && <MicButton className="in-field" value={m.note} maxLength={2000} disabled={locked}
              onChange={(t) => onPatch(idx, { note: t })} />}
          </span>
          {!m.done ? (
            <div className="ab-actions">
              <button type="button" className="primary" disabled={locked || !m.note.trim()}
                onClick={() => onResolveNote(idx, m, m.note)}>
                Resolve {m.ids.length > 1 ? `${m.ids.length} issues` : `#${m.ids[0]}`}
              </button>
              <button type="button" disabled={locked} onClick={() => onNoteCancel(idx, m)}>Cancel</button>
            </div>
          ) : <span className="ab-done">{m.done === "yes" ? "✓ Resolved" : m.done === "working" ? "Resolving…" : m.done}</span>}
        </div>
      )}

      {m.kind === "alert" && m.draft && (
        <AlertDraft m={m} locked={locked} onChange={(d) => onPatch(idx, { draft: { ...m.draft, ...d } })}
          onPost={() => onAlert(idx, m)} onCancel={() => onPatch(idx, { done: "Not posted" })} />
      )}
      {m.kind === "add_user" && m.draft && (
        <UserDraft m={m} locked={locked} onChange={(d) => onPatch(idx, { draft: { ...m.draft, ...d }, error: undefined })}
          onCreate={() => onAddUser(idx, m)} onCancel={() => onPatch(idx, { done: "Not created" })} />
      )}
      {m.kind === "team" && m.team && <TeamCard t={m.team} onChip={onChip} busy={busy} />}
      {m.kind === "person" && m.person && <PersonCard p={m.person} onOpen={onOpen} />}
      {m.kind === "sla" && m.sla && <SlaCard s={m.sla} />}
      {m.kind === "updates" && m.updates && <UpdatesCard rows={m.updates} onOpen={onOpen} />}
      {m.kind === "availability" && m.person && (
        <div className="ab-card">
          <div className="ab-person-line">
            <strong>{m.person.full_name || m.person.username}</strong>
            <span className="muted">{m.person.department} · {m.person.open} open</span>
            <span className={`ab-avail ${m.person.available ? "on" : "off"}`}>{m.person.available ? "Available" : "Away"}</span>
          </div>
          {!m.done ? (
            <div className="ab-actions">
              <button type="button" className="primary" disabled={locked} onClick={() => onAvailability(idx, m)}>
                Mark {m.available ? "available" : "away"}
              </button>
              <button type="button" disabled={locked} onClick={() => onPatch(idx, { done: "Cancelled" })}>Cancel</button>
            </div>
          ) : <span className="ab-done">{m.done === "yes" ? "✓ Done" : m.done === "working" ? "Saving…" : m.done}</span>}
        </div>
      )}

      {m.kind === "stats" && m.stats && (
        <div className="ab-stats">
          <Stat n={m.stats.open_mine} l="open with you" />
          <Stat n={m.stats.overdue_mine} l="overdue" warn={m.stats.overdue_mine > 0} />
          <Stat n={m.stats.unassigned} l="unassigned in dept" />
          <Stat n={m.stats.resolved_7_days} l="resolved, last 7 days" />
          <Stat n={m.stats.avg_fix_hours_30_days ?? "–"} l="avg hours to fix (30 days)" />
        </div>
      )}

      {m.chips?.length > 0 && (
        <div className="ab-chips">
          {m.chips.map((c) => <button key={c.label} type="button" disabled={busy} onClick={() => onChip(c)}>{c.label}</button>)}
        </div>
      )}
    </div>
  );
}

// Shows a reply a few words at a time, like it is being typed (about a second for a long reply).
// A click shows it all at once; people who prefer less motion see it straight away.
function TypeText({ text, onDone }) {
  const [shown, setShown] = useState(0);
  const ref = useRef(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    const words = text.split(/(\s+)/);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { done.current(); return undefined; }
    const step = Math.max(1, Math.ceil(words.length / 45));
    let n = 0;
    const t = setInterval(() => {
      n += step;
      if (n >= words.length) { clearInterval(t); done.current(); return; }
      setShown(n);
      const body = ref.current?.closest(".ab-body");
      if (body) body.scrollTop = body.scrollHeight;
    }, 30);
    return () => clearInterval(t);
  }, [text]);
  const part = text.split(/(\s+)/).slice(0, shown).join("");
  return <p ref={ref} className="ab-typed" onClick={() => done.current()}><RichText text={part} /><span className="ab-caret" /></p>;
}

function Stat({ n, l, warn }) {
  return <div className={`ab-stat ${warn ? "warn" : ""}`}><strong>{n}</strong><span>{l}</span></div>;
}

function IssueTable({ issues, onOpen, picked, onToggle }) {
  return (
    <ul className="ab-issues">
      {issues.map((i) => (
        <li key={i.id}>
          {picked && (
            <input type="checkbox" checked={picked.includes(i.id)} disabled={!onToggle}
              onChange={() => onToggle?.(i.id)} aria-label={`Include #${i.id}`} />
          )}
          <button type="button" className="ab-id" onClick={() => onOpen(i.id)} title="Open this issue">#{i.id}</button>
          <span className="ab-ititle" title={i.title}>{i.title}</span>
          <span className={`ab-pill s-${(i.status || "").toLowerCase()}`}>{i.status}</span>
          {i.sla && i.sla !== "on_track" && <span className={`ab-pill sla-${i.sla}`}>{SLA_TEXT[i.sla]}</span>}
          {i.assign_to && <span className="ab-to" title="Will be assigned to">→ {i.assign_to}</span>}
        </li>
      ))}
    </ul>
  );
}

// A filled-in "add user" form; the account is made only on the click. The password is shown here once.
function UserDraft({ m, locked, onChange, onCreate, onCancel }) {
  const d = m.draft;
  const [copied, setCopied] = useState(false);
  const ready = /^[A-Za-z0-9_.-]{3,50}$/.test(d.username || "") && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test((d.email || "").trim())
    && /^\+?[0-9][0-9 -]{5,20}[0-9]$/.test((d.mobile || "").trim()) && (d.role !== "agent" || d.department);
  const c = m.created;
  if (c) {
    return (
      <div className="ab-card ab-alert">
        <span className="ab-done">✓ {c.username} can sign in now.</span>
        {c.password ? (
          <>
            <div className="ab-cred"><span>Password</span><code>{c.password}</code>
              <button type="button" className="ab-link" onClick={async () => {
                try { await navigator.clipboard.writeText(`Username: ${c.username}\nPassword: ${c.password}`); setCopied(true); } catch { /* no clipboard */ }
              }}>{copied ? "Copied" : "Copy both"}</button>
            </div>
            <p className="ab-foot">{c.emailed ? `Also emailed to ${c.email}.` : "The email couldn't be sent, so share it with them yourself."}
              {" "}It's shown only here, once.</p>
          </>
        ) : <p className="ab-foot">The password was shown once and isn't kept in the chat. Reset it on the Admin page if needed.</p>}
      </div>
    );
  }
  const field = (key, label, props = {}) => (
    <label>{label}
      <input value={d[key] || ""} disabled={!!m.done} onChange={(e) => onChange({ [key]: e.target.value })} {...props} />
    </label>
  );
  return (
    <div className="ab-card ab-alert">
      {field("username", "Username", { maxLength: 50, placeholder: "e.g. priya.sharma" })}
      {field("email", "Email", { type: "email", maxLength: 254 })}
      {field("mobile", "Mobile", { maxLength: 24, placeholder: "e.g. +91 98765 43210" })}
      <label>Role
        <select value={d.role} disabled={!!m.done} onChange={(e) => onChange({ role: e.target.value })}>
          <option value="employee">Employee</option><option value="agent">Agent</option><option value="manager">Manager</option>
        </select>
      </label>
      {d.role === "agent" && (
        <label>Department
          <select value={d.department || ""} disabled={!!m.done} onChange={(e) => onChange({ department: e.target.value })}>
            <option value="" disabled>Choose…</option>
            {d.departments.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      )}
      {!m.done ? (
        <div className="ab-actions">
          <button type="button" className="primary" disabled={locked || !ready} onClick={onCreate}>Create user</button>
          <button type="button" disabled={locked} onClick={onCancel}>Cancel</button>
        </div>
      ) : <span className="ab-done">{m.done === "working" ? "Creating…" : m.done}</span>}
    </div>
  );
}

// A drafted alert: everything can be changed before posting; nothing is posted without the click.
function AlertDraft({ m, locked, onChange, onPost, onCancel }) {
  const d = m.draft;
  const ready = d.department && (d.title || "").trim().length >= 3;
  return (
    <div className="ab-card ab-alert">
      <label>Department
        {d.departments.length > 1 ? (
          <select value={d.department || ""} disabled={!!m.done} onChange={(e) => onChange({ department: e.target.value })}>
            <option value="" disabled>Choose…</option>
            {d.departments.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        ) : <span className="ab-fixed">{d.department}</span>}
      </label>
      <label>Title
        <input value={d.title || ""} maxLength={120} disabled={!!m.done} onChange={(e) => onChange({ title: e.target.value })}
          placeholder="e.g. Email is down" />
      </label>
      <label>Message <span className="muted">(optional)</span>
        <textarea className="ab-note small" value={d.message || ""} maxLength={1000} disabled={!!m.done}
          onChange={(e) => onChange({ message: e.target.value })} placeholder="What's happening and what to do meanwhile" />
      </label>
      <label>Ends <span className="muted">(empty: until you remove it)</span>
        <input type="datetime-local" value={d.ends_local || ""} disabled={!!m.done}
          onChange={(e) => onChange({ ends_local: e.target.value || null })} />
      </label>
      {!m.done ? (
        <div className="ab-actions">
          <button type="button" className="primary" disabled={locked || !ready} onClick={onPost}>Post alert</button>
          <button type="button" disabled={locked} onClick={onCancel}>Cancel</button>
        </div>
      ) : <span className="ab-done">{m.done === "yes" ? "✓ Posted" : m.done === "working" ? "Posting…" : m.done}</span>}
    </div>
  );
}

const pct = (n) => (n == null ? "–" : `${n}%`);

// Managers: every agent's load right now; a name opens that person's analysis.
function TeamCard({ t, onChip, busy }) {
  const waiting = Object.entries(t.unassigned || {});
  return (
    <div className="ab-card">
      <table className="ab-table">
        <thead><tr><th>Agent</th><th>Open</th><th>Overdue</th><th>Urgent</th><th>Done 7d</th></tr></thead>
        <tbody>
          {t.people.map((p) => (
            <tr key={p.username}>
              <td>
                <button type="button" className="ab-link" disabled={busy} title="Analyse this person"
                  onClick={() => onChip({ label: p.username, text: `person ${p.username}`, cmd: true })}>{p.username}</button>
                <span className="muted"> {p.department}</span>
                {!p.available && <span className="ab-avail off">Away</span>}
              </td>
              <td>{p.open}</td>
              <td className={p.overdue ? "warn" : ""}>{p.overdue}</td>
              <td>{p.urgent}</td>
              <td>{p.resolved_7_days}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {waiting.length > 0 && (
        <p className="ab-foot">Waiting with nobody: {waiting.map(([d, n]) => `${d} ${n}`).join(" · ")}</p>
      )}
    </div>
  );
}

// Managers: one agent's work and results.
function PersonCard({ p, onOpen }) {
  return (
    <div className="ab-card">
      <div className="ab-person-line">
        <strong>{p.full_name || p.username}</strong>
        <span className="muted">{p.username} · {p.department}</span>
        <span className={`ab-avail ${p.available ? "on" : "off"}`}>{p.available ? "Available" : "Away"}</span>
      </div>
      <div className="ab-stats">
        <Stat n={p.open} l="open now" />
        <Stat n={p.overdue} l="overdue" warn={p.overdue > 0} />
        <Stat n={p.resolved_in_period} l={`resolved, ${p.days} days`} />
        <Stat n={p.avg_fix_hours ?? "–"} l="avg hours to fix" />
        <Stat n={pct(p.resolve_pct)} l="resolved within SLA" warn={p.resolve_pct != null && p.resolve_pct < 80} />
        <Stat n={pct(p.response_pct)} l="responded within SLA" />
        {p.reopened > 0 && <Stat n={p.reopened} l="reopened" warn />}
      </div>
      {p.issues?.length > 0 && <IssueTable issues={p.issues} onOpen={onOpen} />}
    </div>
  );
}

// Managers: SLA met % overall, per department and per agent.
function SlaCard({ s }) {
  const rows = (s.by_department?.length ? s.by_department : s.by_agent) || [];
  return (
    <div className="ab-card">
      <div className="ab-stats">
        <Stat n={pct(s.resolve_pct)} l="resolved within SLA" warn={s.resolve_pct != null && s.resolve_pct < 80} />
        <Stat n={pct(s.response_pct)} l="responded within SLA" />
        <Stat n={s.overdue_now} l="overdue now" warn={s.overdue_now > 0} />
        <Stat n={s.due_soon_now} l="due soon" />
      </div>
      <table className="ab-table">
        <thead><tr><th>{s.by_department?.length ? "Department" : "Agent"}</th><th>Issues</th><th>Resolve</th><th>Response</th><th>Overdue</th></tr></thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.name}>
              <td>{g.name}</td><td>{g.issues}</td>
              <td className={g.resolve_pct != null && g.resolve_pct < 80 ? "warn" : ""}>{pct(g.resolve_pct)}</td>
              <td>{pct(g.response_pct)}</td>
              <td className={g.overdue ? "warn" : ""}>{g.overdue}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ab-foot">Issues raised in the last {s.days} days. Late and still open counts as missed.</p>
    </div>
  );
}

// Managers: what changed on issues, newest first.
function UpdatesCard({ rows, onOpen }) {
  return (
    <ul className="ab-updates">
      {rows.map((r, i) => (
        <li key={i}>
          <button type="button" className="ab-id" onClick={() => onOpen(r.issue_id)}>#{r.issue_id}</button>
          <div>
            <div className="ab-ititle" title={r.title}>{r.title}</div>
            <div className="muted">
              {r.actor} · {r.what}
              {r.action === "status_changed" && r.to_status ? `: ${r.from_status || "?"} → ${r.to_status}` : ""}
              {r.action === "assigned" && r.to_status ? ` to ${r.to_status}` : ""}
              {" · "}{formatDateTime(r.created_at)}
            </div>
            {r.note && <div className="ab-note-text">{r.note}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function WalkCard({ m, idx, locked, onOpen, onWalk }) {
  const i = m.issues[m.index];
  const accepted = ["Acknowledged", "Working"].includes(i.status);
  return (
    <div className="ab-card walk">
      <div className="ab-walk-top">Issue {m.index + 1} of {m.issues.length}</div>
      <div className="ab-walk-title">
        <button type="button" className="ab-id" onClick={() => onOpen(i.id)}>#{i.id}</button> {i.title}
      </div>
      <div className="ab-walk-meta">
        {i.raised_by} · {i.status} · {i.priority}{i.sub_category ? ` · ${i.sub_category}` : ""}
        {i.sla && i.sla !== "on_track" && <span className={`ab-pill sla-${i.sla}`}>{SLA_TEXT[i.sla]}</span>}
        {!i.assigned_to && <span className="ab-pill">Unassigned</span>}
      </div>
      {!m.done ? (
        <div className="ab-actions">
          {i.status === "Working" ? null : (
            <button type="button" className="primary" disabled={locked}
              onClick={() => onWalk(idx, m, accepted ? "start" : "accept")}>
              {accepted ? "Start working" : "Accept"}
            </button>
          )}
          <button type="button" className="ok" disabled={locked} onClick={() => onWalk(idx, m, "resolve")}>Resolve now</button>
          <button type="button" disabled={locked} onClick={() => onWalk(idx, m, "skip")}>Skip</button>
          <button type="button" className="ghost" disabled={locked} onClick={() => onWalk(idx, m, "stop")}>Stop</button>
        </div>
      ) : <span className="ab-done">{m.done === "working" ? "Updating…" : m.done}</span>}
    </div>
  );
}

const ACTION_LABEL = { status_changed: "Status changed", assigned: "Assigned", routed: "Sent to another department",
  created: "Raised", raised: "Raised", reopened: "Reopened", withdrawn: "Withdrawn", confirmed_closed: "Closed by the employee",
  commented: "Comment" };

function when(s) {
  if (!s) return "";
  const d = new Date(s.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function DetailButtons({ d, busy, onDetail }) {
  const open = ["Open", "Acknowledged", "Working", "Reopened"].includes(d.status);
  if (!open) return null;
  return (
    <div className="ab-actions">
      <button type="button" className="ok" disabled={busy} onClick={() => onDetail("resolve", d)}>Resolve</button>
      {["Open", "Reopened"].includes(d.status) && <button type="button" className="primary" disabled={busy} onClick={() => onDetail("accept", d)}>Accept</button>}
      {d.status === "Acknowledged" && <button type="button" className="primary" disabled={busy} onClick={() => onDetail("start", d)}>Start working</button>}
      <button type="button" disabled={busy} onClick={() => onDetail("related", d)}>Related issues</button>
      <button type="button" className="ghost" disabled={busy} onClick={() => onDetail("close", d)}>Close</button>
    </div>
  );
}

function DetailsCard({ d, busy, onOpen, onDetail }) {
  return (
    <div className="ab-card ab-details">
      <div className="ab-walk-title">
        <button type="button" className="ab-id" onClick={() => onOpen(d.id)}>#{d.id}</button> {d.title}
      </div>
      <div className="ab-walk-meta">
        <span className={`ab-pill s-${(d.status || "").toLowerCase()}`}>{d.status}</span>
        <span className="ab-pill">{d.priority}</span>
        {d.sla && d.sla !== "on_track" && <span className={`ab-pill sla-${d.sla}`}>{SLA_TEXT[d.sla]}</span>}
        {d.images > 0 && <span className="ab-pill">🖼 {d.images}</span>}
      </div>
      {d.description && <p className="ab-desc">{d.description.length > 220 ? `${d.description.slice(0, 220)}…` : d.description}</p>}
      <div className="ab-actions">
        <button type="button" className="primary" onClick={() => onOpen(d.id)}><Icon name="maximize" size={13} /> Full details</button>
      </div>
      <DetailButtons d={d} busy={busy} onDetail={onDetail} />
    </div>
  );
}

function IssuePopup({ d, busy, onClose, onPage, onDetail }) {
  return (
    <div className="ab-pop-wrap" onClick={onClose}>
      <div className="ab-pop" role="dialog" aria-label={`Issue ${d.id} details`} onClick={(e) => e.stopPropagation()}>
        <div className="ab-pop-head">
          <span className="ab-id">#{d.id}</span>
          <strong>{d.title || "Loading…"}</strong>
          <button type="button" onClick={onClose} aria-label="Close details"><Icon name="x" size={16} /></button>
        </div>
        <div className="ab-pop-body">
          {d.loading && <span className="ab-typing"><i /><i /><i /></span>}
          {d.error && <p className="ab-error">{d.error}</p>}
          {d.title && (
            <>
              <div className="ab-walk-meta">
                <span className={`ab-pill s-${(d.status || "").toLowerCase()}`}>{d.status}</span>
                <span className="ab-pill">{d.priority} priority</span>
                {d.sla && d.sla !== "on_track" && <span className={`ab-pill sla-${d.sla}`}>{SLA_TEXT[d.sla]}</span>}
                {d.due_text && <span className="ab-muted">SLA {d.due_text}</span>}
              </div>
              <dl className="ab-facts">
                <div><dt>Raised by</dt><dd>{d.raised_by} · {d.raised_ago}</dd></div>
                <div><dt>Assigned to</dt><dd>{d.assigned_to || "Nobody yet"}</dd></div>
                <div><dt>Department</dt><dd>{[d.department, d.category, d.sub_category].filter(Boolean).join(" › ")}</dd></div>
                {d.urgency && <div><dt>Impact</dt><dd>{d.urgency}{d.scope ? ` · ${d.scope.replace("_", " ")}` : ""}</dd></div>}
                <div><dt>Raised on</dt><dd>{when(d.created_at)}</dd></div>
                {d.images > 0 && <div><dt>Images</dt><dd>{d.images} attached</dd></div>}
              </dl>
              <h4>What they wrote</h4>
              <p className="ab-desc">{d.description || "No description."}</p>
              {d.already_tried?.length > 0 && (<><h4>Already tried</h4><ul className="ab-bullets">{d.already_tried.map((t) => <li key={t}>{t}</li>)}</ul></>)}
              {d.resolution_note && (<><h4>Resolution note</h4><p className="ab-desc">{d.resolution_note}</p></>)}
              {d.comments?.length > 0 && (
                <><h4>Latest comments</h4>
                  <ul className="ab-timeline">{d.comments.map((cm, i) => <li key={i}><b>{cm.author}</b> · {when(cm.created_at)}<span>{cm.body}</span></li>)}</ul></>
              )}
              {d.activity?.length > 0 && (
                <><h4>History</h4>
                  <ul className="ab-timeline">{d.activity.map((a, i) => (
                    <li key={i}><b>{ACTION_LABEL[a.action] || a.action.replace(/_/g, " ")}</b>
                      {a.to_status ? ` → ${a.to_status}` : ""} · {a.actor} · {when(a.created_at)}
                      {a.note && <span>{a.note}</span>}</li>))}</ul></>
              )}
            </>
          )}
        </div>
        {d.title && (
          <div className="ab-pop-foot">
            <DetailButtons d={d} busy={busy} onDetail={onDetail} />
            <button type="button" className="ab-link" onClick={() => onPage(d.id)}>Open the issue page →</button>
          </div>
        )}
      </div>
    </div>
  );
}

function chatWhen(s) {
  if (!s) return "";
  const d = new Date(s.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function ChatList({ chats, current, show, overlay, onNew, onOpen, onDelete, onClose }) {
  if (!show) return null;
  return (
    <>
      {overlay && <div className="ab-side-shade" onClick={onClose} />}
      <aside className={`ab-side ${overlay ? "overlay" : ""}`} aria-label="Your chats">
        <button type="button" className="ab-newchat" onClick={onNew}><Icon name="plus" size={15} /> New chat</button>
        <div className="ab-side-h">Your chats</div>
        {chats.length === 0 && <p className="ab-side-empty">No saved chats yet. Your chats appear here.</p>}
        <ul>
          {chats.map((ch) => (
            <li key={ch.id} className={ch.id === current ? "on" : ""}>
              <button type="button" className="ab-chat" onClick={() => onOpen(ch.id)} title={ch.title}>
                <span>{ch.title}</span>
                <small>{chatWhen(ch.updated_at)}</small>
              </button>
              <button type="button" className="ab-chat-del" onClick={() => onDelete(ch)} aria-label={`Delete chat ${ch.title}`}
                title="Delete chat"><Icon name="trash" size={14} /></button>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
