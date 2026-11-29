import { Compass } from "lucide-react";
import { Popover, usePopover } from "./ui.jsx";
import { cx } from "../lib.js";

/**
 * Chip that shows which long-term desire (or goal) something serves, with a picker.
 * variant="icon" renders a compact compass button (used in a task's hover actions).
 */
export default function GoalPicker({ goals, value, onChange, placeholder = "Link a desire", className, variant = "chip" }) {
  const pop = usePopover();
  const active = goals.filter((g) => !g.archived);
  const visions = active.filter((g) => g.kind === "vision");
  const current = goals.find((g) => g.id === value);
  const parent = current?.kind === "goal" ? goals.find((g) => g.id === current.parentId) : null;
  const color = (current?.kind === "vision" ? current : parent || current)?.color;
  const pick = (id) => {
    pop.close();
    onChange(id);
  };
  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          className={cx("icon-btn", className)}
          onClick={pop.toggle}
          title="Link to a long-term desire"
          aria-label="Link to a long-term desire"
          aria-haspopup="menu"
          aria-expanded={pop.open}
        >
          <Compass size={15} />
        </button>
      ) : (
      <button
        type="button"
        className={cx("chip", !current && "empty", className)}
        onClick={pop.toggle}
        title={current ? `Serves: ${current.title}` : "Link to a long-term desire"}
        aria-haspopup="menu"
        aria-expanded={pop.open}
      >
        {current ? <span className="dot" style={{ "--dot": color }} /> : null}
        <span>{current ? current.title : placeholder}</span>
      </button>
      )}
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close}>
          <div className="pop-label">Serves</div>
          {visions.map((v) => (
            <div key={v.id}>
              <button type="button" className={cx("pop-item", v.id === value && "active")} onClick={() => pick(v.id)}>
                <span className="dot" style={{ "--dot": v.color }} />
                <span>{v.title}</span>
              </button>
              {active
                .filter((g) => g.kind === "goal" && g.parentId === v.id)
                .map((g) => (
                  <button key={g.id} type="button" className={cx("pop-item indent", g.id === value && "active")} onClick={() => pick(g.id)}>
                    <span>{g.title}</span>
                  </button>
                ))}
            </div>
          ))}
          {active
            .filter((g) => g.kind === "goal" && !g.parentId)
            .map((g) => (
              <button key={g.id} type="button" className={cx("pop-item", g.id === value && "active")} onClick={() => pick(g.id)}>
                <span className="dot" />
                <span>{g.title}</span>
              </button>
            ))}
          {!active.length && <div className="pop-label">Add long-term desires on the North Star page.</div>}
          {current && (
            <>
              <div className="pop-sep" />
              <button type="button" className="pop-item" onClick={() => pick(null)}>
                Not linked
              </button>
            </>
          )}
        </Popover>
      )}
    </>
  );
}
