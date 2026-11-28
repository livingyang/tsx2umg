/**
 * StatCard — a component page, i.e. a WBP that other pages instantiate with `<wbp ref="StatCard" />`.
 *
 * A component is an ordinary page with `component: true`. The CLI bakes it into
 * /Game/Generated/UI/Components/WBP_StatCard before baking anything that references it, and the
 * preview inlines this tree at the instance's rect (docs/web-to-umg-design.md §4.6).
 *
 * Design size is the component's *own* canvas: percentage anchors inside resolve against it, not
 * against the rect the parent gives the instance. Keep it equal to the slot size you intend to use.
 */

import { definePage } from '../../src/page.ts';

const TEXT = '#F2F2F5FF';
const DIM = '#A7A7B4FF';
const CARD = '#26262EFF';

export default definePage({
	name: 'StatCard',
	component: true,
	design: { width: 560, height: 260 },
	root: (
		<canvas name="CardRoot">
			<border name="CardBg" color={CARD} padding={20} halign="left" valign="top" slot={{ anchors: [0, 0, 1, 1], offsets: [0, 0, 0, 0] }}>
				<vbox name="CardBody">
					<text name="CardLabel" text="COMPONENT / 组件" size={22} color={DIM} slot={{ padding: [0, 0, 0, 10] }} />
					<text name="CardValue" text="7.2k" size={54} color={TEXT} slot={{ padding: [0, 0, 0, 8] }} />
					<text name="CardNote" text="WBP_StatCard baked from stat-card.umg.tsx" size={18} color={DIM} slot={{ padding: [0, 0, 0, 14] }} />
					<progress name="CardBar" percent={0.72} fillColor="#6FB3FFFF" />
				</vbox>
			</border>
		</canvas>
	),
});
