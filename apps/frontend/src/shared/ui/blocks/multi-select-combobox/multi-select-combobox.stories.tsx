import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  MultiSelectCombobox,
  type MultiSelectOption,
} from "./multi-select-combobox";

const SAMPLE_OPTIONS: readonly MultiSelectOption[] = [
  {
    value: "https://shop.example.com/",
    label: "shop.example.com/",
    description: "Storefront home",
    count: 6,
  },
  {
    value: "https://shop.example.com/checkout",
    label: "shop.example.com/checkout",
    description: "Checkout flow",
    count: 3,
  },
  {
    value: "https://docs.example.com/start",
    label: "docs.example.com/start",
    count: 2,
  },
];

function ComboboxHarness({
  initialSelected,
  options = SAMPLE_OPTIONS,
  withFooter = true,
}: {
  initialSelected: string[];
  options?: readonly MultiSelectOption[];
  withFooter?: boolean;
}) {
  const [selected, setSelected] = useState<string[]>(initialSelected);

  return (
    <div className="w-72">
      <MultiSelectCombobox
        options={options}
        selectedValues={selected}
        onSelectedValuesChange={setSelected}
        placeholder="All items included"
        searchPlaceholder="Filter options..."
        selectAllLabel="Select all"
        clearAllLabel="Clear all"
        onlyActionLabel="Only"
        footerText={withFooter ? `${selected.length} active` : undefined}
        ariaLabel="Filter items"
      />
    </div>
  );
}

const meta = {
  title: "Shared/Blocks/MultiSelectCombobox",
  component: MultiSelectCombobox,
  args: {
    options: [],
    selectedValues: [],
    onSelectedValuesChange: () => {},
  },
} satisfies Meta<typeof MultiSelectCombobox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InteractiveSelection: Story = {
  render: () => (
    <ComboboxHarness
      initialSelected={["https://shop.example.com/", "unknown-id"]}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });
    await expect(trigger).toHaveTextContent("2 selected");

    await userEvent.click(trigger);
    const body = within(canvasElement.ownerDocument.body);

    const checkoutOption = await body.findByRole("checkbox", {
      name: /shop\.example\.com\/checkout/i,
    });
    await expect(checkoutOption).toHaveAttribute("aria-checked", "false");

    await userEvent.click(checkoutOption);
    await expect(trigger).toHaveTextContent("3 selected");
    await expect(checkoutOption).toHaveAttribute("aria-checked", "true");

    // 2 known options + 1 unknown value equals options.length, but docs is still unselected
    const selectAllStillVisible = body.getByRole("button", {
      name: "Select all",
    });
    await waitFor(
      async () => {
        await expect(selectAllStillVisible).toBeVisible();
        await expect(
          body.getByRole("button", { name: "Clear all" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );

    const onlyButtons = await body.findAllByRole("button", { name: "Only" });
    const firstOnlyButton = onlyButtons[0];
    if (!firstOnlyButton) {
      throw new Error("Expected Only action button");
    }
    firstOnlyButton.focus();
    await expect(firstOnlyButton).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(
      async () => {
        await expect(trigger).toHaveTextContent("shop.example.com/");
      },
      { timeout: 3000 },
    );

    await userEvent.click(checkoutOption);
    await expect(trigger).toHaveTextContent("2 selected");

    await userEvent.click(checkoutOption);
    await expect(trigger).toHaveTextContent("shop.example.com/");

    const selectAllButton = body.getByRole("button", { name: "Select all" });
    await userEvent.click(selectAllButton);
    await waitFor(
      async () => {
        await expect(trigger).toHaveTextContent("3 selected");
        await expect(
          body.queryByRole("button", { name: "Select all" }),
        ).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    const clearAllButton = body.getByRole("button", { name: "Clear all" });
    await expect(clearAllButton).toBeVisible();
    clearAllButton.focus();
    await expect(clearAllButton).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(
      async () => {
        await expect(trigger).toHaveTextContent("All items included");
        await expect(
          body.queryByRole("button", { name: "Clear all" }),
        ).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    await userEvent.click(body.getByRole("button", { name: "Select all" }));
    await waitFor(
      async () => {
        await expect(trigger).toHaveTextContent("3 selected");
      },
      { timeout: 3000 },
    );

    const searchInput = body.getByPlaceholderText("Filter options...");
    searchInput.focus();
    await userEvent.type(searchInput, "docs");
    await waitFor(
      async () => {
        await expect(searchInput).toHaveValue("docs");
        await expect(body.getByText("docs.example.com/start")).toBeVisible();
        await expect(
          body.queryByText("shop.example.com/checkout"),
        ).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    await userEvent.clear(searchInput);
    await userEvent.type(searchInput, "zzzz-missing");
    await waitFor(
      async () => {
        await expect(searchInput).toHaveValue("zzzz-missing");
        await expect(body.getByText("No matching items.")).toBeVisible();
      },
      { timeout: 3000 },
    );

    await userEvent.keyboard("{Escape}");
    await waitFor(
      async () => {
        await expect(
          body.queryByText("No matching items."),
        ).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    await userEvent.click(trigger);
    const reopenedSearch =
      await body.findByPlaceholderText("Filter options...");
    await expect(reopenedSearch).toHaveValue("");
    await waitFor(
      async () => {
        await expect(body.getByText("shop.example.com/checkout")).toBeVisible();
      },
      { timeout: 3000 },
    );

    await userEvent.keyboard("{Escape}");
    await waitFor(
      async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  },
};

export const Open: Story = {
  render: () => (
    <ComboboxHarness initialSelected={["https://shop.example.com/"]} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });
    await userEvent.click(trigger);
    await waitFor(
      async () => {
        await expect(body.getByRole("list", { name: "Options" })).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
};

export const EmptyAndUnknownFallback: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <ComboboxHarness initialSelected={[]} withFooter={false} />
      <MultiSelectCombobox
        options={SAMPLE_OPTIONS}
        selectedValues={[]}
        onSelectedValuesChange={() => {}}
        ariaLabel="Minimal combobox"
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });
    await expect(trigger).toHaveTextContent("All items included");
    await userEvent.click(trigger);
    const body = within(canvasElement.ownerDocument.body);
    const selectAllButton = await body.findByRole("button", {
      name: "Select all",
    });
    await userEvent.click(selectAllButton);
    await expect(trigger).toHaveTextContent("3 selected");
    await userEvent.keyboard("{Escape}");
    await waitFor(
      async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    await userEvent.click(
      canvas.getByRole("combobox", { name: "Minimal combobox" }),
    );
    await waitFor(
      async () => {
        await expect(body.getByRole("list", { name: "Options" })).toBeVisible();
      },
      { timeout: 3000 },
    );
    await expect(
      body.queryByRole("button", { name: "Select all" }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(
      async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  },
};

const LONG_OPTIONS: readonly MultiSelectOption[] = Array.from(
  { length: 15 },
  (_, index) => ({
    value: `https://app.example.com/route-${index + 1}`,
    label: `app.example.com/route-${index + 1}`,
    description: `Route description ${index + 1}`,
    count: index + 1,
  }),
);

export const LongListScrolling: Story = {
  render: () => <ComboboxHarness initialSelected={[]} options={LONG_OPTIONS} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });
    await userEvent.click(trigger);

    const list = await body.findByRole("list", { name: "Options" });
    const viewport = list.closest<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    if (!viewport) {
      throw new Error("Expected scroll area viewport");
    }

    await waitFor(
      async () => {
        await expect(viewport.clientHeight).toBeLessThanOrEqual(250);
        await expect(viewport.scrollHeight).toBeGreaterThan(
          viewport.clientHeight,
        );
      },
      { timeout: 3000 },
    );

    viewport.scrollTop = viewport.scrollHeight;
    await expect(viewport.scrollTop).toBeGreaterThan(0);

    const lastOption = body.getByRole("checkbox", {
      name: /app\.example\.com\/route-15\b/i,
    });
    await userEvent.click(lastOption);
    await expect(trigger).toHaveTextContent("app.example.com/route-15");
  },
};

export const KeyboardNavigation: Story = {
  render: () => <ComboboxHarness initialSelected={[]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });
    await userEvent.click(trigger);

    const searchInput = await body.findByPlaceholderText("Filter options...");
    searchInput.focus();
    await userEvent.type(searchInput, "shop");

    const homeCheckbox = body.getByRole("checkbox", {
      name: /Storefront home/i,
    });
    const checkoutCheckbox = body.getByRole("checkbox", {
      name: /Checkout flow/i,
    });

    await userEvent.keyboard("{ArrowDown}");
    await expect(homeCheckbox).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect(trigger).toHaveTextContent("shop.example.com/");

    await userEvent.keyboard("{ArrowDown}");
    await expect(checkoutCheckbox).toHaveFocus();

    await userEvent.keyboard("{ArrowUp}");
    await expect(homeCheckbox).toHaveFocus();

    await userEvent.keyboard("{End}");
    await expect(checkoutCheckbox).toHaveFocus();

    await userEvent.keyboard("{Home}");
    await expect(homeCheckbox).toHaveFocus();

    await userEvent.keyboard(" ");
    await expect(trigger).toHaveTextContent("All items included");

    await userEvent.clear(searchInput);
    searchInput.focus();
    await userEvent.keyboard("{ArrowUp}");
    const docsCheckbox = body.getByRole("checkbox", {
      name: /docs\.example\.com\/start/i,
    });
    await expect(docsCheckbox).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(trigger).toHaveTextContent("docs.example.com/start");
  },
};
