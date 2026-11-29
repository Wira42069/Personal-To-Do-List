import { ClipboardCopy, FilePlus, MoreHorizontal, Trash2 } from "lucide-react";
import { useKeel } from "../store.jsx";
import BlockEditor from "../components/BlockEditor.jsx";
import GoalPicker from "../components/GoalPicker.jsx";
import { LazyInput, Menu, Popover, usePopover } from "../components/ui.jsx";
import { copyText, navigate } from "../lib.js";

const ICONS = ["📄", "⚓", "🧭", "🌊", "⭐", "📚", "✍️", "🎯", "🌱", "💡", "🏃", "🎨", "🎵", "💼", "🏠", "❤️", "🧠", "🛠️", "📅", "🗺️"];

function toMarkdown(page) {
  let n = 0;
  const lines = [`# ${page.title || "Untitled"}`, ""];
  for (const b of page.blocks) {
    const pad = "  ".repeat(b.indent || 0);
    if (b.type !== "number") n = 0;
    if (b.type === "h1") lines.push(`## ${b.text}`);
    else if (b.type === "h2") lines.push(`### ${b.text}`);
    else if (b.type === "h3") lines.push(`#### ${b.text}`);
    else if (b.type === "todo") lines.push(`${pad}- [${b.checked ? "x" : " "}] ${b.text}`);
    else if (b.type === "bullet") lines.push(`${pad}- ${b.text}`);
    else if (b.type === "number") lines.push(`${pad}${(n += 1)}. ${b.text}`);
    else if (b.type === "quote" || b.type === "callout") lines.push(`> ${b.text}`);
    else if (b.type === "divider") lines.push("---");
    else lines.push(b.text);
  }
  return lines.join("\n");
}

export default function PageView({ id }) {
  const { state, actions, toast, today } = useKeel();
  const page = state.pages.find((p) => p.id === id);
  const iconPop = usePopover();
  const menu = usePopover();
  if (!page) {
    return (
      <div className="page">
        <p className="empty-note">This page doesn't exist anymore.</p>
      </div>
    );
  }
  const children = state.pages.filter((p) => p.parentId === page.id);
  const parent = state.pages.find((p) => p.id === page.parentId);

  const addSubpage = async () => {
    const p = await actions.createPage({ title: "", parentId: page.id });
    if (p) navigate(`/page/${p.id}`);
  };

  return (
    <div className="page">
      {parent && (
        <p className="small muted" style={{ margin: "0 0 10px" }}>
          <a href={`#/page/${parent.id}`}>{parent.icon} {parent.title || "Untitled"}</a> /
        </p>
      )}
      <button className="doc-icon" aria-label="Change icon" onClick={iconPop.toggle}>
        {page.icon || "📄"}
      </button>
      {iconPop.open && (
        <Popover anchor={iconPop.anchor} onClose={iconPop.close}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 2, padding: 4 }}>
            {ICONS.map((ic) => (
              <button
                key={ic}
                className="pop-item"
                style={{ justifyContent: "center", fontSize: 20 }}
                onClick={() => {
                  iconPop.close();
                  actions.updatePage(page.id, { icon: ic });
                }}
              >
                {ic}
              </button>
            ))}
          </div>
        </Popover>
      )}
      <LazyInput className="plain-input doc-title" value={page.title} placeholder="Untitled" aria-label="Page title" onSave={(title) => actions.updatePage(page.id, { title })} />
      <div className="doc-meta">
        <span>Serves</span>
        <GoalPicker goals={state.goals} value={page.goalId} onChange={(goalId) => actions.updatePage(page.id, { goalId })} placeholder="Nothing yet" />
        <span className="spacer" />
        <button className="icon-btn" aria-label="Page options" onClick={menu.toggle}>
          <MoreHorizontal size={17} />
        </button>
        {menu.open && (
          <Menu
            anchor={menu.anchor}
            onClose={menu.close}
            items={[
              { label: "Add a page inside", icon: FilePlus, onClick: addSubpage },
              {
                label: "Copy as Markdown",
                icon: ClipboardCopy,
                onClick: async () => (await copyText(toMarkdown(page))) && toast("Copied as Markdown."),
              },
              "sep",
              {
                label: "Delete page",
                icon: Trash2,
                danger: true,
                onClick: async () => {
                  if (!window.confirm(`Delete "${page.title || "Untitled"}"?`)) return;
                  await actions.deletePage(page.id);
                  navigate(parent ? `/page/${parent.id}` : "/today");
                },
              },
            ]}
          />
        )}
      </div>
      <BlockEditor
        key={page.id}
        page={page}
        onSave={(blocks) => actions.updatePage(page.id, { blocks })}
        onAddToToday={async (text) => {
          const t = await actions.capture(text, today);
          if (t?.length) toast(`Added "${t[0].title}" to today.`);
        }}
      />
      {children.length > 0 && (
        <div>
          <div className="section-title">Pages inside</div>
          {children.map((c) => (
            <a key={c.id} className="nav-item" href={`#/page/${c.id}`}>
              <span className="page-icon">{c.icon || "📄"}</span>
              <span className="label">{c.title || "Untitled"}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
