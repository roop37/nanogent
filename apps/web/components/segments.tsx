"use client";

import type { LucideIcon } from "lucide-react";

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
  return (
    <fieldset className="segmented" aria-label={label}>
      {options.map(({ value: option, label: text, icon: Icon }) => (
        <label key={option}>
          <input
            type="radio"
            name={label}
            checked={value === option}
            onChange={() => onChange(option)}
          />
          <span>
            {Icon && <Icon size={14} aria-hidden />}
            {text}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
