/**
 * Single selectable entry inside `MultiSelectCombobox`.
 */
export interface MultiSelectOption {
  value: string;
  label: string;
  description?: string;
  count?: number;
}

export function getNextOptionIndex(
  key: string,
  index: number,
  optionCount: number,
): number | null {
  switch (key) {
    case "ArrowDown":
      return (index + 1) % optionCount;
    case "ArrowUp":
      return (index - 1 + optionCount) % optionCount;
    case "Home":
      return 0;
    case "End":
      return optionCount - 1;
    default:
      return null;
  }
}

export function getTriggerSummary(
  options: readonly MultiSelectOption[],
  selectedValues: readonly string[],
  placeholder: string,
): string {
  if (selectedValues.length === 0) {
    return placeholder;
  }
  if (selectedValues.length === 1) {
    const matched = options.find((opt) => opt.value === selectedValues[0]);
    return matched ? matched.label : (selectedValues[0] ?? placeholder);
  }
  return `${selectedValues.length} selected`;
}

export function filterComboboxOptions(
  options: readonly MultiSelectOption[],
  search: string,
): readonly MultiSelectOption[] {
  const normalizedSearch = search.trim().toLowerCase();
  if (!normalizedSearch) {
    return options;
  }
  return options.filter((option) =>
    `${option.label} ${option.value} ${option.description ?? ""}`
      .toLowerCase()
      .includes(normalizedSearch),
  );
}
