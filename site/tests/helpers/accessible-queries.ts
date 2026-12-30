export type QueryRoot = Pick<Element, "getElementsByTagName">;

const IMPLICIT_ROLE_TAGS: Readonly<Record<string, readonly string[]>> = {
  button: ["button"],
  link: ["a"],
  navigation: ["nav"],
  banner: ["header"],
  dialog: ["dialog"],
};

function getAccessibleName(el: Element): string {
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel !== null && ariaLabel.trim().length > 0) {
    return ariaLabel.trim();
  }
  return el.textContent.trim();
}

function matchesRole(
  el: Element,
  role: string,
  name?: string | RegExp,
): boolean {
  const explicit = el.getAttribute("role");
  const tag = el.tagName.toLowerCase();
  const roleOk =
    explicit !== null
      ? explicit === role
      : role === "link"
        ? tag === "a" && el.hasAttribute("href")
        : (IMPLICIT_ROLE_TAGS[role]?.includes(tag) ?? false);
  if (!roleOk || name === undefined) return roleOk;
  const actual = getAccessibleName(el);
  return typeof name === "string" ? actual === name : name.test(actual);
}

export function findAllByTag<T extends Element = HTMLElement>(
  root: QueryRoot,
  tag: string,
  predicate?: (el: T) => boolean,
): T[] {
  const nodes = Array.from(root.getElementsByTagName(tag)) as unknown as T[];
  return predicate ? nodes.filter(predicate) : nodes;
}

export function findByTag<T extends Element = HTMLElement>(
  root: QueryRoot,
  tag: string,
  predicate?: (el: T) => boolean,
): T | null {
  return findAllByTag<T>(root, tag, predicate)[0] ?? null;
}

export const findByRole = (
  root: QueryRoot,
  role: string,
  options?: { name?: string | RegExp },
): HTMLElement | null =>
  findByTag(root, "*", (el) => matchesRole(el, role, options?.name));

export const findById = (root: QueryRoot, id: string): HTMLElement | null =>
  findByTag(root, "*", (el) => el.id === id);

export const findByClass = (
  root: QueryRoot,
  className: string,
): HTMLElement | null =>
  findByTag(root, "*", (el) => el.classList.contains(className));

export const findAllByAttribute = (
  root: QueryRoot,
  attr: string,
  value?: string,
): HTMLElement[] =>
  findAllByTag(root, "*", (el) =>
    value === undefined
      ? el.hasAttribute(attr)
      : el.getAttribute(attr) === value,
  );

export const findByAttribute = (
  root: QueryRoot,
  attr: string,
  value?: string,
): HTMLElement | null => findAllByAttribute(root, attr, value)[0] ?? null;
