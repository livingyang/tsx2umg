/**
 * Page envelope: `definePage()` turns one TSX root element into the `umg-ir/1` document the C++
 * baker consumes (docs/web-to-umg-design.md §5.1).
 */

import type { ChildEntry, WidgetNode } from './jsx-runtime.ts';

export interface PageDesign {
	width: number;
	height: number;
}

export interface PageDefinition {
	/** Page name; becomes WBP_<name> and the asset sub-folder. */
	name: string;
	/**
	 * Marks this page as a component: it is baked into /Game/Generated/UI/Components and can be
	 * instantiated by other pages with `<wbp ref="<name>" />`. Only files under
	 * `examples/components/` are read, and they must set this flag.
	 */
	component?: boolean;
	/** Design resolution. Anchors are relative to this size. */
	design: PageDesign;
	/** Root element; must be a container. The root has no panel slot: it fills the page. */
	root: ChildEntry;
}

export interface UmgIr {
	schema: 'umg-ir/1';
	name: string;
	design: [number, number];
	root: WidgetNode;
	texts: Array<{ key: string; default: string; namespace?: string }>;
}

export interface PageEnvelope extends PageDefinition {}

export function definePage(page: PageDefinition): PageEnvelope {
	return page;
}

function collectTexts(node: WidgetNode, into: Array<{ key: string; default: string; namespace?: string }>): void {
	if (node.text && typeof node.text.key === 'string') {
		into.push({
			key: node.text.key,
			default: typeof node.text.default === 'string' ? node.text.default : '',
			namespace: typeof node.text.namespace === 'string' ? node.text.namespace : undefined,
		});
	}
	for (const entry of node.children ?? []) {
		collectTexts(entry.widget, into);
	}
}

/** Deterministic: the same page definition always produces byte-identical IR. */
export function toIr(page: PageDefinition): UmgIr {
	const texts: Array<{ key: string; default: string; namespace?: string }> = [];
	collectTexts(page.root.widget, texts);
	return {
		schema: 'umg-ir/1',
		name: page.name,
		design: [page.design.width, page.design.height],
		root: page.root.widget,
		texts,
	};
}
