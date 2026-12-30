import { describe, expect, it } from "vitest";

import {
  filterComboboxOptions,
  getNextOptionIndex,
  getTriggerSummary,
  type MultiSelectOption,
} from "./multi-select-combobox-helpers";

const OPTIONS: readonly MultiSelectOption[] = [
  { value: "home", label: "Storefront home", description: "shop.example.com/" },
  { value: "checkout", label: "Checkout", description: "/checkout" },
  { value: "docs", label: "Docs" },
];

describe("multi-select-combobox-helpers", () => {
  it("computes roving option focus indices with wrap-around", () => {
    expect(getNextOptionIndex("ArrowDown", 0, 3)).toBe(1);
    expect(getNextOptionIndex("ArrowDown", 2, 3)).toBe(0);
    expect(getNextOptionIndex("ArrowUp", 0, 3)).toBe(2);
    expect(getNextOptionIndex("ArrowUp", 2, 3)).toBe(1);
    expect(getNextOptionIndex("Home", 2, 3)).toBe(0);
    expect(getNextOptionIndex("End", 0, 3)).toBe(2);
    expect(getNextOptionIndex("Escape", 1, 3)).toBeNull();
  });

  it("summarizes trigger text for empty, single, unknown, and multi selection", () => {
    expect(getTriggerSummary(OPTIONS, [], "Select pages")).toBe("Select pages");
    expect(getTriggerSummary(OPTIONS, ["home"], "Select pages")).toBe(
      "Storefront home",
    );
    expect(getTriggerSummary(OPTIONS, ["unknown-id"], "Select pages")).toBe(
      "unknown-id",
    );
    expect(getTriggerSummary(OPTIONS, ["home", "docs"], "Select pages")).toBe(
      "2 selected",
    );
  });

  it("filters options by label, value, or description case-insensitively", () => {
    expect(filterComboboxOptions(OPTIONS, "   ")).toBe(OPTIONS);
    expect(filterComboboxOptions(OPTIONS, "SHOP").map((o) => o.value)).toEqual([
      "home",
    ]);
    expect(
      filterComboboxOptions(OPTIONS, "checkout").map((o) => o.value),
    ).toEqual(["checkout"]);
    expect(filterComboboxOptions(OPTIONS, "docs").map((o) => o.value)).toEqual([
      "docs",
    ]);
    expect(filterComboboxOptions(OPTIONS, "zzzz-missing")).toEqual([]);
  });
});
