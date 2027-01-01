import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot, desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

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

const LONG_OPTIONS: readonly MultiSelectOption[] = Array.from(
  { length: 15 },
  (_, index) => ({
    value: `https://app.example.com/route-${index + 1}`,
    label: `app.example.com/route-${index + 1}`,
    description: `Route description ${index + 1}`,
    count: index + 1,
  }),
);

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

const meta = preview.meta({
  title: "Shared/Blocks/MultiSelectCombobox",
  component: MultiSelectCombobox,
  args: {
    options: SAMPLE_OPTIONS,
    selectedValues: [],
    onSelectedValuesChange: () => {},
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <ComboboxHarness
      initialSelected={["https://shop.example.com/", "unknown-id"]}
    />
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });

    await step("Open popover and toggle checkout option", async () => {
      await expect(trigger).toHaveTextContent("2 selected");
      await userEvent.click(trigger);
      const checkout = await body.findByRole("checkbox", {
        name: /shop\.example\.com\/checkout/i,
      });
      await expect(checkout).toHaveAttribute("aria-checked", "false");
      await userEvent.click(checkout);
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("3 selected");
      });
      await expect(
        body.getByRole("checkbox", { name: /shop\.example\.com\/checkout/i }),
      ).toHaveAttribute("aria-checked", "true");
    });

    await step(
      "Keep Select all enabled when unknown ID is selected",
      async () => {
        await expect(
          body.getByRole("button", { name: "Select all" }),
        ).toBeEnabled();
        await expect(
          body.getByRole("button", { name: "Clear all" }),
        ).toBeEnabled();
      },
    );

    await step("Use Only action via keyboard Enter", async () => {
      const onlyButtons = await body.findAllByRole("button", { name: "Only" });
      const firstOnlyButton = onlyButtons[0];
      if (!firstOnlyButton) {
        throw new Error("Expected Only action button");
      }
      firstOnlyButton.focus();
      await expect(firstOnlyButton).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("shop.example.com/");
      });
    });

    await step("Toggle Select all and Clear all disabled states", async () => {
      await userEvent.click(body.getByRole("button", { name: "Select all" }));
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("3 selected");
        await expect(
          body.getByRole("button", { name: "Select all" }),
        ).toBeDisabled();
      });

      const clearAllButton = body.getByRole("button", { name: "Clear all" });
      clearAllButton.focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("All items included");
        await expect(
          body.getByRole("button", { name: "Clear all" }),
        ).toBeDisabled();
      });
    });

    await step(
      "Filter options, show empty state, and reset on reopen",
      async () => {
        const searchInput = body.getByPlaceholderText("Filter options...");
        searchInput.focus();
        await userEvent.type(searchInput, "docs");
        await expect(
          await body.findByText("docs.example.com/start"),
        ).toBeVisible();
        await expect(
          body.queryByText("shop.example.com/checkout"),
        ).not.toBeInTheDocument();

        await userEvent.clear(searchInput);
        await userEvent.type(searchInput, "zzzz-missing");
        await expect(await body.findByText("No matching items.")).toBeVisible();

        await userEvent.keyboard("{Escape}");
        await waitFor(
          async () => {
            await expect(
              body.queryByText("No matching items."),
            ).not.toBeInTheDocument();
          },
          { timeout: 3000 },
        );

        await userEvent.click(trigger);
        await waitFor(
          async () => {
            await expect(
              body.getByPlaceholderText("Filter options..."),
            ).toHaveValue("");
          },
          { timeout: 3000 },
        );
        await waitFor(
          async () => {
            await expect(
              body.getByText("shop.example.com/checkout"),
            ).toBeVisible();
          },
          { timeout: 3000 },
        );
      },
    );

    await step("Dismiss popover on click outside", async () => {
      await userEvent.click(canvasElement);
      await waitFor(async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      });
    });
  },
});

export const Open = meta.story({
  render: () => (
    <ComboboxHarness initialSelected={["https://shop.example.com/"]} />
  ),
  // oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- MultiSelectCombobox owns internal Popover open state
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Filter items" }),
    );
    await waitFor(
      async () => {
        await expect(body.getByRole("list", { name: "Options" })).toBeVisible();
      },
      { timeout: 3000 },
    );
    if (canvasElement.ownerDocument.activeElement instanceof HTMLElement) {
      canvasElement.ownerDocument.activeElement.blur();
    }
  },
});

export const OnlyActionHover = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    // Portaled popover lives under document.body; target row selector explicitly.
    pseudo: {
      rootSelector: "body",
      hover: '[role="listitem"]',
    },
  },
  render: () => (
    <ComboboxHarness initialSelected={["https://shop.example.com/"]} />
  ),
  // oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- MultiSelectCombobox owns internal Popover open state
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Filter items" }),
    );
    await waitFor(
      async () => {
        await expect(body.getByRole("list", { name: "Options" })).toBeVisible();
      },
      { timeout: 3000 },
    );
    if (canvasElement.ownerDocument.activeElement instanceof HTMLElement) {
      canvasElement.ownerDocument.activeElement.blur();
    }
  },
});

export const EmptyAndMinimalFooter = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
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
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await step("Select all without footer text", async () => {
      const trigger = canvas.getByRole("combobox", { name: "Filter items" });
      await expect(trigger).toHaveTextContent("All items included");
      await userEvent.click(trigger);
      await userEvent.click(
        await body.findByRole("button", { name: "Select all" }),
      );
      await expect(trigger).toHaveTextContent("3 selected");
      await userEvent.keyboard("{Escape}");
      await waitFor(async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      });
    });

    await step("Verify minimal combobox hides footer actions", async () => {
      await userEvent.click(
        canvas.getByRole("combobox", { name: "Minimal combobox" }),
      );
      await waitFor(
        async () => {
          await expect(
            body.getByRole("list", { name: "Options" }),
          ).toBeVisible();
        },
        { timeout: 3000 },
      );
      await expect(
        body.queryByRole("button", { name: "Select all" }),
      ).not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      await waitFor(async () => {
        await expect(body.queryByRole("list")).not.toBeInTheDocument();
      });
    });
  },
});

export const LongListOpen = meta.story({
  render: () => <ComboboxHarness initialSelected={[]} options={LONG_OPTIONS} />,
  // oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- MultiSelectCombobox owns internal Popover open state
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Filter items" }),
    );
    await waitFor(
      async () => {
        await expect(body.getByRole("list", { name: "Options" })).toBeVisible();
      },
      { timeout: 3000 },
    );
    if (canvasElement.ownerDocument.activeElement instanceof HTMLElement) {
      canvasElement.ownerDocument.activeElement.blur();
    }
  },
});

export const LongListScrolling = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <ComboboxHarness initialSelected={[]} options={LONG_OPTIONS} />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });

    await step("Open long list and jump to last item via End key", async () => {
      await userEvent.click(trigger);
      const searchInput = await body.findByPlaceholderText("Filter options...");
      searchInput.focus();
      await userEvent.keyboard("{ArrowDown}");
      await userEvent.keyboard("{End}");
      const lastOption = await body.findByRole("checkbox", {
        name: /app\.example\.com\/route-15\b/i,
      });
      await expect(lastOption).toHaveFocus();
      await userEvent.click(lastOption);
      await expect(trigger).toHaveTextContent("app.example.com/route-15");
    });
  },
});

export const KeyboardNavigation = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <ComboboxHarness initialSelected={[]} />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Filter items" });

    await step("Filter with keyboard and traverse options", async () => {
      await userEvent.click(trigger);
      const searchInput = await body.findByPlaceholderText("Filter options...");
      searchInput.focus();
      await userEvent.type(searchInput, "shop");

      const homeCheckbox = await body.findByRole("checkbox", {
        name: /Storefront home/i,
      });
      const checkoutCheckbox = await body.findByRole("checkbox", {
        name: /Checkout flow/i,
      });

      await userEvent.keyboard("{ArrowDown}");
      await expect(homeCheckbox).toHaveFocus();

      await userEvent.keyboard("{Enter}");
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("shop.example.com/");
      });

      await userEvent.keyboard("{ArrowDown}");
      await expect(checkoutCheckbox).toHaveFocus();

      await userEvent.keyboard("{ArrowUp}");
      await expect(homeCheckbox).toHaveFocus();

      await userEvent.keyboard("{End}");
      await expect(checkoutCheckbox).toHaveFocus();

      await userEvent.keyboard("{Home}");
      await expect(homeCheckbox).toHaveFocus();

      await userEvent.keyboard(" ");
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("All items included");
      });
    });

    await step("ArrowUp from search focuses last option", async () => {
      const searchInput = body.getByPlaceholderText("Filter options...");
      await userEvent.clear(searchInput);
      searchInput.focus();
      await userEvent.keyboard("{ArrowUp}");
      const docsCheckbox = await body.findByRole("checkbox", {
        name: /docs\.example\.com\/start/i,
      });
      await expect(docsCheckbox).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await waitFor(async () => {
        await expect(trigger).toHaveTextContent("docs.example.com/start");
      });
    });
  },
});
