"use client";

import type { LucideIcon } from "lucide-react";
import { useId } from "react";

export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string; icon?: LucideIcon }[];
}) {
  const groupName = useId();
  return (
    <fieldset className="segmented" aria-label={label}>
      {options.map(({ value: option, label: text, icon: Icon }) => (
        <label key={option} title={text}>
          <input
            type="radio"
            name={groupName}
            checked={value === option}
            onChange={() => onChange(option)}
          />
          <span>
            {Icon && <Icon size={14} aria-hidden />}
            <span className="segment-label">{text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
