import { Terminal } from "lucide-react";

export function Brand() {
  return (
    <>
      <span className="brand-mark">
        <Terminal size={16} strokeWidth={2.15} aria-hidden />
      </span>
      <span>Nanogent</span>
    </>
  );
}
