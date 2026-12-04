import { serializeJsonLd } from "@/lib/seo";

export interface JsonLdProps {
  readonly data: unknown;
}

/**
 * Renders a JSON-LD `<script type="application/ld+json">` tag without `dangerouslySetInnerHTML`.
 *
 * @param props - Component props containing the JSON-LD payload.
 */
export function JsonLd({ data }: JsonLdProps) {
  return <script type="application/ld+json">{serializeJsonLd(data)}</script>;
}
