/**
 * StatPair — a component that itself instantiates components.
 *
 * This page exists to prove the dependency order is a real DAG walk: `StatPair` is baked only
 * after `StatCard`, and `component-host` only after both. It also proves the preview inlines
 * components recursively, not one level deep.
 */

import { definePage } from '../../src/page.ts';

export default definePage({
	name: 'StatPair',
	component: true,
	design: { width: 1140, height: 260 },
	root: (
		<hbox name="PairRoot">
			{/* A sub-widget has no desired size, so every instance in a box has to be sized explicitly. */}
			<sizebox name="PairLeftSlot" width={560} height={260} slot={{ padding: [0, 0, 20, 0] }}>
				<wbp name="PairLeft" ref="StatCard" />
			</sizebox>
			<sizebox name="PairRightSlot" width={560} height={260}>
				<wbp name="PairRight" ref="StatCard" />
			</sizebox>
		</hbox>
	),
});
