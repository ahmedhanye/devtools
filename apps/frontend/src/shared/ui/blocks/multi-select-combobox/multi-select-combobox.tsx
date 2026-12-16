"use client";

import * as React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { ChevronsUpDown, SearchIcon } from "lucide-react";
import { cn } from "@/shared/lib";
import { Button } from "@/shared/ui/shadcn/button";
import { Checkbox } from "@/shared/ui/shadcn/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/shared/ui/shadcn/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/shared/ui/shadcn/popover";
import { ScrollArea } from "@/shared/ui/shadcn/scroll-area";

/**
 * Single selectable entry inside {@link MultiSelectCombobox}.
 */
export interface MultiSelectOption {
  value: string;
  label: string;
  description?: string;
  count?: number;
}

function handleActionButtonKeyDown(
  event: React.KeyboardEvent<HTMLButtonElement>,
) {
  if (event.key === "Enter") {
    event.stopPropagation();
  }
}

function getNextOptionIndex(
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

interface ComboboxOptionRowProps {
  option: MultiSelectOption;
  index: number;
  optionCount: number;
  selected: boolean;
  onlyActionLabel?: string;
  onToggle: (value: string) => void;
  onSelectOnly?: (value: string) => void;
  onFocusOption: (index: number) => void;
}

function ComboboxOptionRow({
  option,
  index,
  optionCount,
  selected,
  onlyActionLabel,
  onToggle,
  onSelectOnly,
  onFocusOption,
}: ComboboxOptionRowProps) {
  const handleSelect = useCallback(() => {
    onToggle(option.value);
  }, [onToggle, option.value]);

  const handleCheckboxKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        onToggle(option.value);
        return;
      }
      const nextIndex = getNextOptionIndex(event.key, index, optionCount);
      if (nextIndex !== null) {
        event.preventDefault();
        onFocusOption(nextIndex);
      }
    },
    [index, onFocusOption, onToggle, option.value, optionCount],
  );

  const handleOnlyClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      onSelectOnly?.(option.value);
    },
    [onSelectOnly, option.value],
  );

  return (
    <div role="listitem" className="group/row flex w-full items-center gap-1">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm select-none hover:bg-accent hover:text-accent-foreground has-focus-visible:bg-accent has-focus-visible:text-accent-foreground">
        <Checkbox
          checked={selected}
          onCheckedChange={handleSelect}
          onKeyDown={handleCheckboxKeyDown}
        />
        <div className="flex w-full min-w-0 items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{option.label}</div>
            {option.description ? (
              <div className="truncate text-xs text-muted-foreground">
                {option.description}
              </div>
            ) : null}
          </div>
          {option.count !== undefined ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {option.count}
            </span>
          ) : null}
        </div>
      </label>
      {onlyActionLabel && onSelectOnly ? (
        <button
          type="button"
          onClick={handleOnlyClick}
          onKeyDown={handleActionButtonKeyDown}
          className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
        >
          {onlyActionLabel}
        </button>
      ) : null}
    </div>
  );
}

function getTriggerSummary(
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

function FooterActionButton({
  label,
  disabled,
  onClick,
  className,
}: {
  label?: string;
  disabled?: boolean;
  onClick: () => void;
  className: string;
}) {
  if (!label) {
    return null;
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onKeyDown={handleActionButtonKeyDown}
      className={cn(
        className,
        "disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      {label}
    </button>
  );
}

interface ComboboxFooterProps {
  footerText?: string;
  clearLabel?: string;
  clearDisabled?: boolean;
  selectAllLabel?: string;
  selectAllDisabled?: boolean;
  onSelectAll: () => void;
  onClearAll: () => void;
}

function ComboboxFooter({
  footerText,
  clearLabel,
  clearDisabled,
  selectAllLabel,
  selectAllDisabled,
  onSelectAll,
  onClearAll,
}: ComboboxFooterProps) {
  if (!selectAllLabel && !clearLabel && !footerText) {
    return null;
  }
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-2 text-xs">
      <span className="truncate text-muted-foreground">{footerText ?? ""}</span>
      <div className="flex shrink-0 items-center gap-2">
        <FooterActionButton
          label={clearLabel}
          disabled={clearDisabled}
          onClick={onClearAll}
          className="shrink-0 font-medium text-muted-foreground hover:text-foreground"
        />
        <FooterActionButton
          label={selectAllLabel}
          disabled={selectAllDisabled}
          onClick={onSelectAll}
          className="shrink-0 font-medium text-primary hover:text-primary/80"
        />
      </div>
    </div>
  );
}

function useComboboxHandlers({
  options,
  selectedValues,
  selectedSet,
  onSelectedValuesChange,
}: {
  options: readonly MultiSelectOption[];
  selectedValues: readonly string[];
  selectedSet: ReadonlySet<string>;
  onSelectedValuesChange: (nextValues: string[]) => void;
}) {
  const handleToggle = useCallback(
    (value: string) => {
      const next = selectedSet.has(value)
        ? selectedValues.filter((existing) => existing !== value)
        : [...selectedValues, value];
      onSelectedValuesChange(next);
    },
    [onSelectedValuesChange, selectedSet, selectedValues],
  );

  const handleSelectOnly = useCallback(
    (value: string) => {
      onSelectedValuesChange([value]);
    },
    [onSelectedValuesChange],
  );

  const handleSelectAll = useCallback(() => {
    onSelectedValuesChange(options.map((option) => option.value));
  }, [onSelectedValuesChange, options]);

  const handleClearAll = useCallback(() => {
    onSelectedValuesChange([]);
  }, [onSelectedValuesChange]);

  return { handleToggle, handleSelectOnly, handleSelectAll, handleClearAll };
}

function filterComboboxOptions(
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

interface ComboboxPopoverBodyProps extends ComboboxFooterProps {
  options: readonly MultiSelectOption[];
  selectedSet: ReadonlySet<string>;
  searchPlaceholder: string;
  emptyText: string;
  onlyActionLabel?: string;
  onToggle: (value: string) => void;
  onSelectOnly: (value: string) => void;
}

function useComboboxSearchNavigation(optionCount: number) {
  const listRef = useRef<HTMLDivElement>(null);

  const focusOptionAt = useCallback((index: number) => {
    const checkboxes =
      listRef.current?.querySelectorAll<HTMLElement>('[role="checkbox"]');
    checkboxes?.[index]?.focus();
  }, []);

  const handleSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        focusOptionAt(0);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        focusOptionAt(optionCount - 1);
      }
    },
    [focusOptionAt, optionCount],
  );

  return { listRef, focusOptionAt, handleSearchKeyDown };
}

function ComboboxPopoverBody({
  options,
  selectedSet,
  searchPlaceholder,
  emptyText,
  onlyActionLabel,
  footerText,
  clearLabel,
  clearDisabled,
  selectAllLabel,
  selectAllDisabled,
  onToggle,
  onSelectOnly,
  onSelectAll,
  onClearAll,
}: ComboboxPopoverBodyProps) {
  const [search, setSearch] = useState("");
  const filteredOptions = useMemo(
    () => filterComboboxOptions(options, search),
    [options, search],
  );
  const { listRef, focusOptionAt, handleSearchKeyDown } =
    useComboboxSearchNavigation(filteredOptions.length);

  return (
    <div className="flex size-full flex-col overflow-hidden rounded-xl bg-popover p-1 text-popover-foreground">
      <div className="p-1 pb-0">
        <InputGroup>
          <InputGroupInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
          <InputGroupAddon>
            <SearchIcon className="size-4 shrink-0 opacity-50" />
          </InputGroupAddon>
        </InputGroup>
      </div>
      <ScrollArea className="max-h-60 **:data-[slot=scroll-area-viewport]:max-h-60">
        <div className="p-1">
          {filteredOptions.length === 0 ? (
            <div className="py-6 text-center text-sm">{emptyText}</div>
          ) : (
            <div
              ref={listRef}
              role="list"
              aria-label="Options"
              className="flex flex-col"
            >
              {filteredOptions.map((option, index) => (
                <ComboboxOptionRow
                  key={option.value}
                  option={option}
                  index={index}
                  optionCount={filteredOptions.length}
                  selected={selectedSet.has(option.value)}
                  onlyActionLabel={onlyActionLabel}
                  onToggle={onToggle}
                  onSelectOnly={onlyActionLabel ? onSelectOnly : undefined}
                  onFocusOption={focusOptionAt}
                />
              ))}
            </div>
          )}
        </div>
      </ScrollArea>
      <ComboboxFooter
        footerText={footerText}
        clearLabel={clearLabel}
        clearDisabled={clearDisabled}
        selectAllLabel={selectAllLabel}
        selectAllDisabled={selectAllDisabled}
        onSelectAll={onSelectAll}
        onClearAll={onClearAll}
      />
    </div>
  );
}

export interface MultiSelectComboboxProps {
  options: readonly MultiSelectOption[];
  selectedValues: readonly string[];
  onSelectedValuesChange: (nextValues: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  selectAllLabel?: string;
  clearAllLabel?: string;
  onlyActionLabel?: string;
  footerText?: string;
  ariaLabel?: string;
  className?: string;
}

function useComboboxState({
  options,
  selectedValues,
  placeholder = "Select items",
  onSelectedValuesChange,
}: Pick<
  MultiSelectComboboxProps,
  "options" | "selectedValues" | "placeholder" | "onSelectedValuesChange"
>) {
  const selectedSet = useMemo(() => new Set(selectedValues), [selectedValues]);
  const handlers = useComboboxHandlers({
    options,
    selectedValues,
    selectedSet,
    onSelectedValuesChange,
  });
  const triggerSummary = useMemo(
    () => getTriggerSummary(options, selectedValues, placeholder),
    [options, placeholder, selectedValues],
  );
  const hasUnselected = options.some(
    (option) => !selectedSet.has(option.value),
  );
  const selectAllDisabled = !hasUnselected;
  const clearDisabled = selectedValues.length === 0;

  return {
    selectedSet,
    triggerSummary,
    selectAllDisabled,
    clearDisabled,
    ...handlers,
  };
}

/**
 * Searchable multi-select popover combobox built on Base UI Popover.
 */
export function MultiSelectCombobox({
  options,
  selectedValues,
  onSelectedValuesChange,
  placeholder = "Select items",
  searchPlaceholder = "Filter items...",
  emptyText = "No matching items.",
  selectAllLabel,
  clearAllLabel,
  onlyActionLabel,
  footerText,
  ariaLabel,
  className,
}: MultiSelectComboboxProps) {
  const [open, setOpen] = useState(false);

  const state = useComboboxState({
    options,
    selectedValues,
    placeholder,
    onSelectedValuesChange,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={ariaLabel ?? placeholder}
            className={cn("w-full justify-between", className)}
          />
        }
      >
        <span className="truncate font-normal">{state.triggerSummary}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" padding="none" className="w-80">
        <ComboboxPopoverBody
          options={options}
          selectedSet={state.selectedSet}
          searchPlaceholder={searchPlaceholder}
          emptyText={emptyText}
          onlyActionLabel={onlyActionLabel}
          footerText={footerText}
          clearLabel={clearAllLabel}
          clearDisabled={state.clearDisabled}
          selectAllLabel={selectAllLabel}
          selectAllDisabled={state.selectAllDisabled}
          onToggle={state.handleToggle}
          onSelectOnly={state.handleSelectOnly}
          onSelectAll={state.handleSelectAll}
          onClearAll={state.handleClearAll}
        />
      </PopoverContent>
    </Popover>
  );
}
