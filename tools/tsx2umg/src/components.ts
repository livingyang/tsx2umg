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

/** FNV-1a over the canonical props JSON: short, stable, and dependency-free. */
function stableHash(text: string): string {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

function findWidget(node: WidgetNode, name: string): WidgetNode | undefined {
	if (node.name === name) return node;
	for (const entry of node.children ?? []) {
		const hit = findWidget(entry.widget, name);
		if (hit) return hit;
	}
	return undefined;
}

/**
 * Turns `<wbp ref="Card" props={{ Title: { text: 'Hi' } }} />` into a reference to a *baked
 * variant* of that component (`Card__<hash>`), registering it in the registry so the DAG walk,
 * the preview and the baker all see an ordinary component.
 *
 * This is the offline form of instance parameters: nothing executes at runtime, so a blueprint
 * variable default that a graph applies is impossible. A variant is a second WBP asset with the
 * overrides applied to the named children; identical props collapse to one asset via the hash.
 *
 * The rewrite happens on a deep copy: `toIr` hands back node objects that also live in the page
 * module's JSX tree, so mutating them in place would leak the rewritten ref into the next call
 * (`check` -> `preview` -> `bake` all re-prepare the same page in one process).
 */
export function expandVariants(ir: UmgIr, registry: ComponentRegistry): { ir: UmgIr; issues: Issue[] } {
	const issues: Issue[] = [];
	const copy: UmgIr = JSON.parse(JSON.stringify(ir)) as UmgIr;
	const rewrite = (node: WidgetNode): void => {
		if (node.type === 'UserWidgetRef' && node.props && Object.keys(node.props).length) {
			const baseRef = node.ref ?? '';
			const base = registry.byName.get(baseRef);
			if (!base) {
				// planComponents reports the missing ref with the author-facing message.
				return;
			}
			const overrideFor = node.props;
			const variantName = `${baseRef}__${stableHash(JSON.stringify(overrideFor))}`;
			let variant = registry.byName.get(variantName);
			if (!variant) {
				const clone: UmgIr = JSON.parse(JSON.stringify(base.ir)) as UmgIr;
				for (const [target, overrides] of Object.entries(overrideFor)) {
					const targetNode = findWidget(clone.root, target);
					if (!targetNode) {
						issues.push({
							code: 'E_IR_REF',
							path: `${baseRef}.${target}`,
							message: `<wbp ref="${baseRef}"> props target '${target}' is not a widget name in that component`,
						});
						continue;
					}
					if (overrides.text !== undefined) {
						if (targetNode.type !== 'TextBlock' && targetNode.type !== 'RichTextBlock') {
							issues.push({
								code: 'E_IR_SCHEMA',
								path: `${baseRef}.${target}`,
								message: `props.${target}.text needs a text widget, got ${targetNode.type}`,
							});
							continue;
						}
						targetNode.text = { ...(targetNode.text ?? {}), default: String(overrides.text) };
					}
					if (overrides.color !== undefined) {
						targetNode.style = { ...(targetNode.style ?? {}), color: String(overrides.color) };
					}
				}
				variant = { name: variantName, file: base.file, ir: { ...clone, name: variantName } };
				registry.byName.set(variantName, variant);
			}
			node.ref = variantName;
			delete node.props;
		}
		for (const entry of node.children ?? []) rewrite(entry.widget);
	};
	rewrite(copy.root);
	return { ir: copy, issues };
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
