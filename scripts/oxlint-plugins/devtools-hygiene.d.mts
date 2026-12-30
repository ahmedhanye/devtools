export interface DevtoolsOxlintRule {
  meta: {
    type: string;
    docs: {
      description: string;
    };
    messages: Record<string, string>;
  };
  create(context: unknown): Record<string, (node: unknown) => void>;
}

declare const plugin: {
  meta: {
    name: string;
  };
  rules: Record<string, DevtoolsOxlintRule>;
};

export default plugin;
