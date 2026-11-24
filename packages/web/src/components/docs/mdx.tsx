import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import { ChipFigure } from "./ChipFigure";
import { Address, ContractTable } from "./Contracts";
import { FreePath } from "./FreePath";
import { LessonTable } from "./LessonTable";
import { Mermaid } from "./Mermaid";

/** What a docs page may use besides plain Markdown. */
export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Mermaid,
    ChipFigure,
    ContractTable,
    Address,
    FreePath,
    LessonTable,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
