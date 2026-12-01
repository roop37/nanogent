import { Check, Terminal } from "lucide-react";
import type { CSSProperties } from "react";

const lines = [
  { id: "test", text: "$ pnpm test activity", color: "text-link" },
  {
    id: "failure",
    text: "Pagination skips records with the same timestamp",
    color: "text-destructive",
  },
  { id: "patch", text: "Updated src/api/activity.ts", color: "text-muted-foreground" },
  { id: "retest", text: "$ pnpm test activity", color: "text-link" },
  { id: "passed", text: "12 tests passed", color: "text-success" },
];

export function TerminalDemo() {
  return (
    <aside className="auth-demo" aria-hidden="true">
      <div className="auth-preview">
        <div className="terminal-demo">
          <div className="terminal-demo-header">
            <Terminal size={15} /> Task activity
          </div>
          <div className="terminal-demo-code">
            <p className="mb-1 text-foreground">Fix pagination in the activity feed</p>
            {lines.map(({ id, text, color }, index) => (
              <p
                key={id}
                className={`terminal-line ${color}`}
                style={{ "--delay": `${(index + 1) * 300}ms` } as CSSProperties}
              >
                {text}
              </p>
            ))}
          </div>
          <div className="terminal-demo-footer">
            <Check size={14} className="text-success" /> Change ready for review
            <span className="ml-auto tabular-nums">$0.04</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
