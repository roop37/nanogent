import { Braces, Check, FileCode2, FlaskConical, GitBranch, PencilLine } from "lucide-react";
import type { CSSProperties } from "react";

const steps = [
  { icon: Braces, action: "Read", target: "src/activity.ts" },
  { icon: PencilLine, action: "Edit", target: "Add an ID tie-breaker to the cursor" },
  { icon: FlaskConical, action: "Run", target: "pnpm test activity" },
];

export function TerminalDemo() {
  return (
    <aside className="auth-demo" aria-label="Example task">
      <div className="auth-preview">
        <h2>Hand over a task. Review the change.</h2>
        <p>Follow the work from the first edit to the final check.</p>
        <article className="terminal-demo">
          <header className="terminal-demo-header">
            <span>
              <GitBranch size={14} aria-hidden /> acme/platform
            </span>
            <h3>Fix pagination in the activity feed</h3>
          </header>
          <ul className="terminal-demo-steps">
            {steps.map(({ icon: Icon, action, target }, index) => (
              <li
                key={action}
                className="terminal-line"
                style={{ "--delay": `${index * 260}ms` } as CSSProperties}
              >
                <Icon size={16} aria-hidden />
                <span>{action}</span>
                <code>{target}</code>
              </li>
            ))}
          </ul>
          <figure className="terminal-demo-diff terminal-line">
            <figcaption>
              <FileCode2 size={15} aria-hidden /> src/activity.ts
            </figcaption>
            <div className="demo-code">
              <div>
                <span>18</span>
                <code>
                  <b>const</b> cursor = decode(after);
                </code>
              </div>
              <div className="demo-code-delete">
                <span>19 −</span>
                <code>
                  orderBy: <i>{'{ timestamp: "desc" }'}</i>,
                </code>
              </div>
              <div className="demo-code-add">
                <span>19 +</span>
                <code>
                  orderBy: [<i>{'{ timestamp: "desc" }'}</i>,
                </code>
              </div>
              <div className="demo-code-add">
                <span>20 +</span>
                <code>
                  {"          "}
                  <i>{'{ id: "desc" }'}</i>],
                  <span className="demo-cursor" aria-hidden />
                </code>
              </div>
            </div>
          </figure>
          <footer className="terminal-demo-footer terminal-line">
            <span className="demo-verified">
              <Check size={16} aria-hidden /> Verified
            </span>
            <span>12 checks passed</span>
            <span className="demo-cost">$0.04</span>
          </footer>
        </article>
      </div>
    </aside>
  );
}
