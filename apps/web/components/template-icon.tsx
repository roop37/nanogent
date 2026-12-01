import {
  ArrowUpCircle,
  BookOpen,
  FileText,
  FlaskConical,
  ListChecks,
  ScanLine,
  ShieldCheck,
} from "lucide-react";

const icons = new Map([
  ["fix-tests", FlaskConical],
  ["add-tests", ListChecks],
  ["refactor", ScanLine],
  ["explain", BookOpen],
  ["upgrade-dependency", ArrowUpCircle],
  ["security-review", ShieldCheck],
  ["write-docs", FileText],
]);
export function TemplateIcon({ id }: { id: string }) {
  const Icon = icons.get(id) ?? FileText;
  return (
    <span className="template-icon" aria-hidden>
      <Icon size={17} strokeWidth={1.7} />
    </span>
  );
}
