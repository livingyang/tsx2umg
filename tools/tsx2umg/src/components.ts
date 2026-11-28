/**
 * Component pages: `<wbp ref="Card" />` instances one page from `examples/components/`.
 *
 * A component is an ordinary `.umg.tsx` page with `component: true`; the only thing that makes it
 * special is that the CLI bakes it into `/Game/Generated/UI/Components/WBP_<name>` *before* any
 * page that references it (docs/web-to-umg-design.md §4.6). That ordering is a DAG walk, not a
 * convention: a component may reference other components, cycles are an author error, and absent
 * refs fail before an editor launch.
 *
 * What a component deliberately does NOT support in v1:
 *  - children — a sub-widget instance holds its tree inside the component blueprint; designer-time
 *    content would have to go into a NamedSlot, which is a runtime bind (SetContentForSlot).
 *  - props — those are blueprint variable defaults on the *instance*, which needs a
 *    FBPVariableDescription on the parent's sub-widget entry.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { checkIr, type Issue } from './check.ts';
import type { WidgetNode } from './jsx-runtime.ts';
import { toIr, type PageDefinition, type UmgIr } from './page.ts';
import { loadPage } from './load.ts';

export interface ComponentEntry {
	/** Page name, i.e. the value of `<wbp ref>` and the suffix of the baked asset. */
	name: string;
	file: string;
	ir: UmgIr;
}

export interface ComponentRegistry {
	dir: string;
	byName: Map<string, ComponentEntry>;
	issues: Issue[];
}

/** `/Game/Generated/UI/Components` — owned by the baker, never author-visible. */
export const COMPONENT_ASSET_ROOT = '/Game/Generated/UI/Components';

export function componentAssetPath(name: string): string {
	return `${COMPONENT_ASSET_ROOT}/WBP_${name}`;
}

/** Loads every `*.umg.tsx` under `dir`. A missing directory is an empty registry, not an error. */
export async function loadComponentDir(dir: string): Promise<ComponentRegistry> {
	const registry: ComponentRegistry = { dir, byName: new Map(), issues: [] };
	let names: string[];
	try {
		names = readdirSync(dir).filter((name) => name.endsWith('.umg.tsx'));
	} catch {
		return registry;
	}
	names.sort();
	for (const name of names) {
		const file = path.join(dir, name);
		let page: PageDefinition;
		try {
			({ page } = await loadPage(file));
		} catch (error) {
			registry.issues.push({ code: 'E_COMPONENT', path: name, message: (error as Error).message });
			continue;
		}
		if (page.component !== true) {
			registry.issues.push({
				code: 'E_COMPONENT',
				path: name,
				message: `${name} lives in components/ but its definePage() is missing component: true`,
			});
			continue;
		}
		if (registry.byName.has(page.name)) {
			registry.issues.push({ code: 'E_COMPONENT', path: name, message: `duplicate component name '${page.name}'` });
			continue;
		}
		const ir = toIr(page);
		registry.byName.set(page.name, { name: page.name, file, ir });
	}
	return registry;
}

/** Every `<wbp ref>` in the tree, in document order, without duplicates. */
export function collectRefs(node: WidgetNode, into = new Set<string>()): Set<string> {
	if (node.type === 'UserWidgetRef' && typeof node.ref === 'string' && node.ref) {
		into.add(node.ref);
	}
	for (const entry of node.children ?? []) {
		collectRefs(entry.widget, into);
	}
	return into;
}

export interface ComponentPlan {
	/** Dependency-first bake order (a component appears after everything it references). */
	order: ComponentEntry[];
	issues: Issue[];
}

/**
 * Walks the reference graph breadth-first, then emits a post-order list: baking `A` that uses `B`
 * requires `B`'s asset to exist first, because the parent stores the component's *class*, and
 * loading a class that was never saved silently yields a null class.
 */
export function planComponents(ir: UmgIr, registry: ComponentRegistry): ComponentPlan {
	const issues: Issue[] = [...registry.issues];
	const order: ComponentEntry[] = [];
	const done = new Set<string>();
	const stack: string[] = [];

	const visit = (node: WidgetNode, owner: string): void => {
		for (const ref of collectRefs(node)) {
			if (done.has(ref)) continue;
			if (stack.includes(ref)) {
				issues.push({
					code: 'E_IR_REF',
					path: `${owner} -> ${ref}`,
					message: `component cycle: ${[...stack, ref].join(' -> ')}`,
				});
				continue;
			}
			const entry = registry.byName.get(ref);
			if (!entry) {
				issues.push({
					code: 'E_IR_REF',
					path: owner,
					message: `<wbp ref="${ref}"> has no page in ${path.basename(registry.dir)}/ (expected ${ref}.umg.tsx with name '${ref}')`,
				});
				continue;
			}
			stack.push(ref);
			visit(entry.ir.root, ref);
			stack.pop();
			done.add(ref);
			order.push(entry);
		}
	};

	visit(ir.root, ir.name);

	for (const entry of order) {
		issues.push(...checkIr(entry.ir).map((issue) => ({ ...issue, path: `${entry.name}${issue.path === '$' ? '' : issue.path.slice(1)}` })));
	}
	return { order, issues };
}
