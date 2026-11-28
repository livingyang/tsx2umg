import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { checkIr } from '../src/check.ts';
import { collectRefs, loadComponentDir, planComponents, COMPONENT_ASSET_ROOT } from '../src/components.ts';
import { loadPage } from '../src/load.ts';
import { toIr, type UmgIr } from '../src/page.ts';
import type { WidgetNode } from '../src/jsx-runtime.ts';

const EXAMPLES = path.join(import.meta.dirname, '..', 'examples');
const COMPONENT_DIR = path.join(EXAMPLES, 'components');
const HOST = path.join(EXAMPLES, 'component-host.umg.tsx');

/** A canvas root holding exactly the given children. */
function canvasIr(name: string, children: Array<{ widget: WidgetNode }>): UmgIr {
	return {
		schema: 'umg-ir/1',
		name,
		design: [1920, 1080],
		root: { type: 'CanvasPanel', name: 'Root', children: children.map(({ widget }) => ({ widget })) },
		texts: [],
	};
}

function wbp(name: string, ref: string): WidgetNode {
	return { type: 'UserWidgetRef', name, ref };
}

describe('component pages', () => {
	test('every page in components/ declares component: true and loads', async () => {
		const registry = await loadComponentDir(COMPONENT_DIR);
		expect(registry.issues).toEqual([]);
		expect([...registry.byName.keys()].sort()).toEqual(['StatCard', 'StatPair']);
		expect(COMPONENT_ASSET_ROOT).toBe('/Game/Generated/UI/Components');
	});

	test('component-host is a clean IR and its refs resolve dependency-first', async () => {
		const { page } = await loadPage(HOST);
		const ir = toIr(page);
		expect(checkIr(ir)).toEqual([]);
		const registry = await loadComponentDir(COMPONENT_DIR);
		const plan = planComponents(ir, registry);
		expect(plan.issues).toEqual([]);
		// StatPair itself uses StatCard, so StatCard must come first or the parent would store a
		// class that was never saved.
		expect(plan.order.map((entry) => entry.name)).toEqual(['StatCard', 'StatPair']);
		expect([...collectRefs(ir.root)].sort()).toEqual(['StatCard', 'StatPair']);
	});

	test('a missing ref is an E_IR_REF, not a late bake failure', async () => {
		const registry = await loadComponentDir(COMPONENT_DIR);
		const ir = canvasIr('Host', [{ widget: wbp('A', 'NoSuchComponent') }]);
		const plan = planComponents(ir, registry);
		expect(plan.order).toEqual([]);
		expect(plan.issues.map((issue) => issue.code)).toEqual(['E_IR_REF']);
	});

	test('a ref cycle is reported once and terminates', async () => {
		const registry = {
			dir: 'components',
			issues: [],
			byName: new Map([
				['A', { name: 'A', file: 'A.umg.tsx', ir: canvasIr('A', [{ widget: wbp('InA', 'B') }]) }],
				['B', { name: 'B', file: 'B.umg.tsx', ir: canvasIr('B', [{ widget: wbp('InB', 'A') }]) }],
			]),
		};
		const ir = canvasIr('Host', [{ widget: wbp('UseA', 'A') }]);
		const plan = planComponents(ir, registry);
		expect(plan.issues.some((issue) => issue.message.includes('component cycle'))).toBe(true);
	});

	test('an instance carries no children and no asset path', () => {
		const withChildren: WidgetNode = {
			type: 'UserWidgetRef',
			name: 'Inst',
			ref: 'StatCard',
			children: [{ widget: { type: 'TextBlock', name: 'T', text: { default: 'x' } } }],
		};
		const withPath: WidgetNode = { type: 'UserWidgetRef', name: 'Inst2', ref: '/Game/Generated/UI/Components/WBP_StatCard' };
		const codes = checkIr(canvasIr('Host', [{ widget: withChildren }, { widget: withPath }])).map((issue) => issue.code);
		expect(codes).toContain('E_IR_SCHEMA');
		expect(codes).toContain('E_IR_REF');
	});
});
