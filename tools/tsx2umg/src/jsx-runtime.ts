/**
 * Restricted JSX runtime for TSX2UMG.
 *
 * This is *not* React. There is no virtual DOM, no components, no state, no effects. A JSX
 * element is just a literal description of one UMG widget (plus its panel slot), and `jsx()`
 * returns a plain object. The whole "runtime" is a pure data constructor, so `tsx -> IR` is a
 * pure function of the source and diffs byte for byte.
 *
 * What guarantees correctness: `JSX.IntrinsicElements` (below) is the whitelist. A tag UMG
 * cannot bake, or a prop the baker rejects, is a TypeScript compile error instead of a bake
 * failure.
 *
 * Tags are lowercase on purpose: TypeScript only consults `JSX.IntrinsicElements` for lowercase
 * names; a capitalized `<Text>` is read as a component value reference (and collides with the
 * DOM global `Text`), which silently bypasses the whitelist. The IR keeps the real UMG class
 * names, and the node shape matches TSX2UMGBuilder.cpp exactly:
 *
 *   widget     = { type, name, style?, brush?, text?, control?, variable?, children?: childEntry[] }
 *   childEntry = { slot?, widget }
 *   root       = widget                      (no slot: it fills the page)
 *
 * `control` holds the per-widget scalar properties that are not visual style and not text:
 * percent for a progress bar, value/min/max for a slider, index for a switcher, padding for a
 * border, and so on. CONTROL_SPECS below is the single table that decides which prop lands on
 * which key, so the C++ side knows exactly what to expect.
 */

export type Tag =
	| 'wbp'
	| 'canvas'
	| 'vbox'
	| 'hbox'
	| 'overlay'
	| 'sizebox'
	| 'scalebox'
	| 'border'
	| 'grid'
	| 'uniformgrid'
	| 'wrap'
	| 'scroll'
	| 'switcher'
	| 'button'
	| 'image'
	| 'text'
	| 'richtext'
	| 'progress'
	| 'checkbox'
	| 'slider'
	| 'spinbox'
	| 'spacer';

/** Exactly the classes TSX2UMGBuilder::ResolveWidgetClass knows. Anything else must be added there first. */
export type NodeType =
	/**
	 * An instance of another baked Widget Blueprint. The class is not a UMG component: it is
	 * `/Game/Generated/UI/Components/WBP_<ref>`, i.e. one page from `examples/components/` that the
	 * CLI bakes before the referencing page (see docs/web-to-umg-design.md §4.6). The IR string is
	 * `UserWidgetRef` because it is not a UUserWidget class of its own.
	 */
	| 'UserWidgetRef'
	| 'CanvasPanel'
	| 'VerticalBox'
	| 'HorizontalBox'
	| 'Overlay'
	| 'SizeBox'
	| 'ScaleBox'
	| 'Border'
	| 'GridPanel'
	| 'UniformGridPanel'
	| 'WrapBox'
	| 'ScrollBox'
	| 'WidgetSwitcher'
	| 'Button'
	| 'Image'
	| 'TextBlock'
	| 'RichTextBlock'
	| 'ProgressBar'
	| 'CheckBox'
	| 'Slider'
	| 'SpinBox'
	| 'Spacer';

/** The single mapping point between author-facing tags and UMG class names. */
export const TAG_TO_TYPE: Record<Tag, NodeType> = {
	wbp: 'UserWidgetRef',
	canvas: 'CanvasPanel',
	vbox: 'VerticalBox',
	hbox: 'HorizontalBox',
	overlay: 'Overlay',
	sizebox: 'SizeBox',
	scalebox: 'ScaleBox',
	border: 'Border',
	grid: 'GridPanel',
	uniformgrid: 'UniformGridPanel',
	wrap: 'WrapBox',
	scroll: 'ScrollBox',
	switcher: 'WidgetSwitcher',
	button: 'Button',
	image: 'Image',
	text: 'TextBlock',
	richtext: 'RichTextBlock',
	progress: 'ProgressBar',
	checkbox: 'CheckBox',
	slider: 'Slider',
	spinbox: 'SpinBox',
	spacer: 'Spacer',
};

/** Canvas slot: how a child is placed inside a canvas. Mirrors FAnchorData. */
export interface CanvasSlot {
	/** [MinX, MinY, MaxX, MaxY] in 0..1 of the parent. Omit for a fixed-offset slot. */
	anchors?: [number, number, number, number];
	/** [Left, Top, Right, Bottom] in design pixels. For stretch slots these are insets. */
	offsets?: [number, number, number, number];
	/** [X, Y] pivot of the widget relative to its own size, 0..1. */
	align?: [number, number];
	/** Shrink the slot to the child's desired size. */
	autoSize?: boolean;
	/** Draw order inside the canvas (higher is on top). */
	z?: number;
}

/** Box slot: how a child behaves inside vbox / hbox / overlay / content widgets. */
export interface BoxSlot {
	/** [Left, Top, Right, Bottom] padding in design pixels. */
	padding?: [number, number, number, number];
	/** Cross-axis alignment. */
	align?: 'start' | 'center' | 'end' | 'fill';
	/** Main-axis alignment override. */
	vAlign?: 'start' | 'center' | 'end' | 'fill';
	/** 'auto' sizes to content, 'fill' takes the leftover space. Only vbox/hbox honour it. */
	size?: 'auto' | 'fill';
	/** Weight used when size is 'fill'. */
	fillWeight?: number;
}

/** GridPanel slot: explicit cell placement (UGridSlot). */
export interface GridSlotFields {
	row?: number;
	column?: number;
	layer?: number;
	rowSpan?: number;
	columnSpan?: number;
}

/** UniformGridPanel slot: cells are filled in order, row/column are optional overrides. */
export interface UniformGridSlotFields {
	row?: number;
	column?: number;
}

/** WrapBox slot: per-child wrapping behaviour (UWrapBoxSlot). */
export interface WrapSlotFields {
	/** Take the remaining space on the line. */
	fill?: boolean;
	/** Fill when the line has less than this many pixels left. */
	fillSpanWhenLessThan?: number;
}

/**
 * `align` is one prop with two meanings, told apart by its value: a [x, y] pivot in a canvas slot,
 * a keyword for the cross axis of a box slot. toSlot() splits it into `alignment` / `hAlign` so the
 * IR never has to guess (CanvasSlot.align and BoxSlot.align would otherwise be an impossible
 * intersection - a tuple cannot also be 'center').
 */
export type Slot = Omit<CanvasSlot, 'align'> &
	Omit<BoxSlot, 'align'> & { align?: CanvasSlot['align'] | BoxSlot['align'] } &
	GridSlotFields &
	UniformGridSlotFields &
	WrapSlotFields;

export interface CommonProps {
	/** Widget name in the blueprint; also the variable name when `variable` is true. */
	name?: string;
	/** Expose as a blueprint variable so gameplay code can find it by name. */
	variable?: boolean;
	/** Panel slot: anchors inside a canvas, padding/align inside a box. */
	slot?: Slot;
	/** Hex tint, e.g. '#2D6CDFFF'. */
	color?: string;
	/** 0..1 render opacity. */
	opacity?: number;
	/** false collapses the widget. */
	visible?: boolean;
}

export interface ContainerProps extends CommonProps {
	children?: unknown;
}

export interface TextProps extends CommonProps {
	/** Literal display text. */
	text?: string;
	/** Localization key. NOT spelled `key`: JSX reserves `key` and strips it from props. */
	textKey?: string;
	/** Localization namespace, defaults to UMGGen. */
	ns?: string;
	/** Font size in design pixels. */
	size?: number;
	/** Imported font asset name from the assets manifest. */
	font?: string;
	/** Typeface name inside a composite font. */
	typeface?: string;
	justify?: 'left' | 'center' | 'right';
}

export interface ImageProps extends CommonProps {
	/** Imported texture asset name from the assets manifest. */
	src?: string;
	/** Stretch (default), 9-slice box, or 9-slice border. */
	drawAs?: 'image' | 'box' | 'border';
	/** [Left, Top, Right, Bottom] slice margins for box/border. */
	margin?: [number, number, number, number];
}

export interface ButtonProps extends CommonProps {
	/** At most one child: usually a `<text>` or an `<overlay>` holding an icon plus a label. */
	children?: unknown;
}

export type SpacerProps = CommonProps;

/**
 * SizeBox: one child plus its own size overrides. This is the only way the whitelist can pin a
 * cell to a fixed size (GridPanel/UniformGridPanel tracks follow content in Slate, so "40 x 28
 * swatch" has to be said by a SizeBox, not by a grid prop).
 */
export interface SizeBoxProps extends CommonProps {
	children?: unknown;
	/** Fixed width; maps to WidthOverride. */
	width?: number;
	/** Fixed height; maps to HeightOverride. */
	height?: number;
	/** Lower bound; maps to MinDesiredWidth. */
	minWidth?: number;
	/** Lower bound; maps to MinDesiredHeight. */
	minHeight?: number;
}

/**
 * One instance of a component page (`examples/components/<slug>.umg.tsx`). `ref` names the page,
 * never an asset path: the baker owns where the WBP lives.
 *
 * v1 takes no children — a sub-widget instance cannot host designer-time content (its NamedSlots
 * are filled at runtime by SetContentForSlot).
 *
 * `props` is the offline form of "instance parameters": because nothing runs at runtime, per-instance
 * values cannot be blueprint defaults that a graph applies later. Instead the CLI bakes a *variant*
 * of the component (`WBP_StatCard__<hash>`) with the overrides applied to the named children, so
 * every instance still points at one plain WBP asset (see docs/web-to-umg-design.md §4.6.1).
 */
export interface WbpProps extends CommonProps {
	/** Component page name, e.g. "Card". Resolves to /Game/Generated/UI/Components/WBP_Card. */
	ref: string;
	/**
	 * Widget name → overrides inside the component. `text` replaces the child's text (TextBlock /
	 * RichTextBlock only), `color` replaces its tint. Only the values that differ from the
	 * component page need to be listed; the variant is deduplicated by content hash.
	 */
	props?: Record<string, { text?: string; color?: string }>;
	/** Rejected by check.ts and by the baker; declared here so `tsc` explains why. */
	children?: never;
}

/** Border: one child plus its own brush / padding / content alignment (UBorderSlot). */
export interface BorderProps extends CommonProps {
	children?: unknown;
	/** Imported texture asset name, painted as the border brush. */
	src?: string;
	/** Stretch (default), 9-slice box, or 9-slice border. */
	drawAs?: 'image' | 'box' | 'border';
	/** [Left, Top, Right, Bottom] slice margins for box/border. */
	margin?: [number, number, number, number];
	/** The border's own padding (distinct from `slot.padding`, which belongs to the parent). */
	padding?: number | [number, number, number, number];
	/** Content alignment inside the border. */
	halign?: 'left' | 'center' | 'right';
	/** Content alignment inside the border. */
	valign?: 'top' | 'center' | 'bottom';
}

/** GridPanel: children place themselves with slot.row / slot.column / slot.layer. */
export interface GridProps extends CommonProps {
	children?: unknown;
}

/** UniformGridPanel: cells flow row by row; slot.row / slot.column override the position. */
export interface UniformGridProps extends CommonProps {
	children?: unknown;
	/** Gap between cells, applies to all four edges. */
	slotPadding?: number;
	/** Minimum cell width before the columns are recomputed. */
	minSlotWidth?: number;
	/** Minimum cell height before the rows are recomputed. */
	minSlotHeight?: number;
}

/** WrapBox: children flow left to right and wrap to a new line. */
export interface WrapProps extends CommonProps {
	children?: unknown;
	/** [X, Y] gap between wrapped items. */
	innerPadding?: [number, number];
}

/** ScrollBox: one child, scrolls along its orientation. */
export interface ScrollProps extends CommonProps {
	children?: unknown;
	orientation?: 'vertical' | 'horizontal';
}

/** WidgetSwitcher: children stack; `index` selects the visible one. */
export interface SwitcherProps extends CommonProps {
	children?: unknown;
	/** Active child index, 0-based. */
	index?: number;
}

/** ScaleBox: one child, scaled to fit or to a user scale. */
export interface ScaleBoxProps extends CommonProps {
	children?: unknown;
	stretch?: 'none' | 'fill' | 'scaleToFit' | 'scaleToFitX' | 'scaleToFitY' | 'scaleToFill' | 'userSpecified';
	/** Scale used when stretch is 'userSpecified'. */
	userScale?: number;
}

export interface ProgressProps extends CommonProps {
	/** 0..1 fill amount. */
	percent?: number;
	/** Hex fill color; defaults to the widget tint. */
	fillColor?: string;
	/** Hex track color; defaults to #2A2A33 (the baker writes it as a flat brush). */
	trackColor?: string;
}

/** CheckBox: at most one child, used as the label next to the box. */
export interface CheckBoxProps extends CommonProps {
	children?: unknown;
	checked?: boolean;
}

export interface SliderProps extends CommonProps {
	value?: number;
	min?: number;
	max?: number;
}

export interface SpinBoxProps extends CommonProps {
	value?: number;
	min?: number;
	max?: number;
	/** Digits after the decimal point. 0 renders "12" instead of the USpinBox default "12.0". */
	fractionalDigits?: number;
}

export interface RichTextProps extends CommonProps {
	/** Literal text. Inline markup (`<red>..</red>`) needs a style row set and is out of scope. */
	text?: string;
	textKey?: string;
	ns?: string;
	size?: number;
	/**
	 * Imported font asset. Strongly recommended: a URichTextBlock with no style row set has no
	 * Slate fallback face, so text without a real font renders as one missing-glyph box per
	 * character instead of silently using the engine default.
	 */
	font?: string;
	justify?: 'left' | 'center' | 'right';
}

export interface WidgetNode {
	type: NodeType;
	name: string;
	/** Component page name; only set on UserWidgetRef. */
	ref?: string;
	/** Per-instance overrides; only set on UserWidgetRef, resolved to a baked variant before IR. */
	props?: Record<string, Record<string, unknown>>;
	style?: Record<string, unknown>;
	brush?: Record<string, unknown>;
	text?: Record<string, unknown>;
	control?: Record<string, unknown>;
	variable?: boolean;
	children?: ChildEntry[];
}

/** One child as the baker sees it: the panel slot and the widget it holds. */
export interface ChildEntry {
	slot?: Record<string, unknown>;
	widget: WidgetNode;
}

type AnyProps = Record<string, unknown>;
type ControlKind = 'number' | 'bool' | 'string' | 'vec2' | 'vec4';

/**
 * Per-widget scalar props. [jsx prop, IR key, kind]. Anything not listed here never reaches the
 * IR, and check.ts rejects a `control` key that is not in this table for that widget type.
 */
export const CONTROL_SPECS: Partial<Record<NodeType, Array<[string, string, ControlKind]>>> = {
	Border: [
		['padding', 'padding', 'vec4'],
		['halign', 'hAlign', 'string'],
		['valign', 'vAlign', 'string'],
	],
	UniformGridPanel: [
		['slotPadding', 'slotPadding', 'number'],
		['minSlotWidth', 'minSlotWidth', 'number'],
		['minSlotHeight', 'minSlotHeight', 'number'],
	],
	WrapBox: [['innerPadding', 'innerPadding', 'vec2']],
	WidgetSwitcher: [['index', 'index', 'number']],
	ScrollBox: [['orientation', 'orientation', 'string']],
	ScaleBox: [
		['stretch', 'stretch', 'string'],
		['userScale', 'userScale', 'number'],
	],
	ProgressBar: [
		['percent', 'percent', 'number'],
		['fillColor', 'fillColor', 'string'],
		['trackColor', 'trackColor', 'string'],
	],
	CheckBox: [['checked', 'checked', 'bool']],
	Slider: [
		['value', 'value', 'number'],
		['min', 'min', 'number'],
		['max', 'max', 'number'],
	],
	SpinBox: [
		['value', 'value', 'number'],
		['min', 'min', 'number'],
		['max', 'max', 'number'],
		/** 0 renders "12" instead of the USpinBox default "12.0". */
		['fractionalDigits', 'fractionalDigits', 'number'],
	],
	SizeBox: [
		['width', 'widthOverride', 'number'],
		['height', 'heightOverride', 'number'],
		['minWidth', 'minWidthOverride', 'number'],
		['minHeight', 'minHeightOverride', 'number'],
	],
};

/** Prop names that carry a brush on a widget whose class can already hold one. */
const BRUSH_TYPES: NodeType[] = ['Image', 'Border'];

/** Widget types whose `text` block is meaningful. */
const TEXT_TYPES: NodeType[] = ['TextBlock', 'RichTextBlock'];

function toSlot(props: AnyProps): Record<string, unknown> | undefined {
	const raw = props.slot;
	if (!raw || typeof raw !== 'object') {
		return undefined;
	}
	const slot: AnyProps = {};
	for (const key of Object.keys(raw)) {
		const value = (raw as AnyProps)[key];
		if (value === undefined) continue;
		slot[key] = Array.isArray(value) ? [...value] : value;
	}
	if (!Object.keys(slot).length) {
		return undefined;
	}
	// 'align' means two floats in a canvas and a keyword in a box. Normalise to distinct names so
	// the IR stays unambiguous; the baker picks the slot class from the parent widget type.
	if (Array.isArray(slot.align)) {
		slot.alignment = slot.align;
		delete slot.align;
	} else if (typeof slot.align === 'string') {
		slot.hAlign = slot.align;
		delete slot.align;
	}
	return slot;
}

function toStyle(props: AnyProps): Record<string, unknown> | undefined {
	const style: AnyProps = {};
	if (typeof props.color === 'string') style.color = props.color;
	if (typeof props.opacity === 'number') style.opacity = props.opacity;
	if (typeof props.visible === 'boolean') style.visible = props.visible;
	return Object.keys(style).length ? style : undefined;
}

function toBrush(type: NodeType, props: AnyProps): Record<string, unknown> | undefined {
	if (!BRUSH_TYPES.includes(type)) {
		return undefined;
	}
	const brush: AnyProps = {};
	if (typeof props.src === 'string') brush.image = props.src;
	if (typeof props.drawAs === 'string') brush.drawAs = props.drawAs;
	if (Array.isArray(props.margin)) brush.margin = [...props.margin];
	return Object.keys(brush).length ? brush : undefined;
}

function toText(type: NodeType, props: AnyProps): Record<string, unknown> | undefined {
	if (!TEXT_TYPES.includes(type)) {
		return undefined;
	}
	const text: AnyProps = {};
	if (typeof props.text === 'string') text.default = props.text;
	if (typeof props.textKey === 'string') text.key = props.textKey;
	if (typeof props.ns === 'string') text.namespace = props.ns;
	if (typeof props.size === 'number') text.size = props.size;
	if (typeof props.font === 'string') text.font = props.font;
	if (typeof props.typeface === 'string') text.typeface = props.typeface;
	if (typeof props.justify === 'string') text.justify = props.justify;
	return Object.keys(text).length ? text : undefined;
}

function toControl(type: NodeType, props: AnyProps): Record<string, unknown> | undefined {
	const spec = CONTROL_SPECS[type];
	if (!spec) {
		return undefined;
	}
	const control: AnyProps = {};
	for (const [prop, key, kind] of spec) {
		const value = props[prop];
		if (value === undefined) continue;
		const valid =
			(kind === 'number' && typeof value === 'number') ||
			(kind === 'bool' && typeof value === 'boolean') ||
			(kind === 'string' && typeof value === 'string') ||
			(kind === 'vec2' && Array.isArray(value) && value.length === 2) ||
			(kind === 'vec4' && Array.isArray(value) && value.length === 4);
		if (!valid) continue;
		control[key] = Array.isArray(value) ? [...value] : value;
	}
	return Object.keys(control).length ? control : undefined;
}

function flattenChildren(children: unknown, out: ChildEntry[]): void {
	if (children === null || children === undefined || children === false || children === true) {
		return;
	}
	if (Array.isArray(children)) {
		for (const child of children) {
			flattenChildren(child, out);
		}
		return;
	}
	if (typeof children === 'object' && 'widget' in (children as AnyProps)) {
		out.push(children as ChildEntry);
		return;
	}
	throw new Error('TSX2UMG: children must be elements. Literal text belongs in <text text="..." />.');
}

let autoNameCounter = 0;

/**
 * Called by the TypeScript compiler for every JSX element. Returns the `{slot, widget}` entry,
 * i.e. exactly what a parent's `children` array stores, so no post-processing is needed.
 */
export function jsx(tag: Tag, props: AnyProps, key?: string): ChildEntry {
	const type = TAG_TO_TYPE[tag];
	if (!type) {
		throw new Error(`TSX2UMG: unknown tag <${String(tag)}>`);
	}
	autoNameCounter += 1;
	const widget: WidgetNode = {
		type,
		name: typeof props.name === 'string' ? props.name : `${type}_${autoNameCounter}`,
	};
	if (type === 'UserWidgetRef') {
		// Stored verbatim; check.ts rejects anything that is not a bare identifier, so an asset
		// path can never sneak through as a ref.
		widget.ref = typeof props.ref === 'string' ? props.ref : '';
		if (props.props && typeof props.props === 'object') {
			widget.props = props.props as Record<string, Record<string, unknown>>;
		}
	}

	const style = toStyle(props);
	if (style) widget.style = style;
	const brush = toBrush(type, props);
	if (brush) widget.brush = brush;
	const text = toText(type, props);
	if (text) widget.text = text;
	const control = toControl(type, props);
	if (control) widget.control = control;
	if (props.variable === true) widget.variable = true;

	const children: ChildEntry[] = [];
	flattenChildren(props.children, children);
	if (children.length) widget.children = children;

	const slot = toSlot(props);
	void key;
	return slot ? { slot, widget } : { widget };
}

export const jsxs = jsx;
export const jsxDEV = jsx;
export const Fragment = 'Fragment';

/**
 * The whitelist, exported from the runtime module so `tsc` (react-jsx) and Bun's dev runtime
 * resolve it through the same `tsx2umg/jsx-runtime` specifier. Lowercase keys only: TypeScript
 * consults `JSX.IntrinsicElements` exclusively for lowercase tag names, so `<canvas>` is checked
 * here while `<Canvas>` would be read as a component value and slip past the whitelist.
 */
export namespace JSX {
	export interface Element extends ChildEntry {}
	export interface ElementChildrenAttribute {
		children: {};
	}
	export interface IntrinsicElements {
		/** Sub-widget instance: a recorded component page, baked as its own WBP first. */
		wbp: WbpProps;
		/** CanvasPanel — absolute anchors. The usual page root. */
		canvas: ContainerProps;
		/** VerticalBox — children stack top to bottom. */
		vbox: ContainerProps;
		/** HorizontalBox — children run left to right. */
		hbox: ContainerProps;
		/** Overlay — children stack on top of each other. */
		overlay: ContainerProps;
		/** SizeBox — constrains the wrapped child (width/height overrides). */
		sizebox: SizeBoxProps;
		/** ScaleBox — scales the wrapped child (EStretch). */
		scalebox: ScaleBoxProps;
		/** Border — one child with a brush, its own padding and content alignment. */
		border: BorderProps;
		/** GridPanel — explicit row/column/layer placement per child. */
		grid: GridProps;
		/** UniformGridPanel — cells equal size, flow row by row. */
		uniformgrid: UniformGridProps;
		/** WrapBox — children flow and wrap to the next line. */
		wrap: WrapProps;
		/** ScrollBox — one child, scrollable. */
		scroll: ScrollProps;
		/** WidgetSwitcher — children stack, `index` picks the visible one. */
		switcher: SwitcherProps;
		/** Button — no events; gameplay binds by widget name. At most one child. */
		button: ButtonProps;
		/** Image — texture from the assets manifest, stretch / box / border. */
		image: ImageProps;
		/** TextBlock — static or localizable string with an imported font. */
		text: TextProps;
		/** RichTextBlock — plain text for now; inline markup needs a style row set. */
		richtext: RichTextProps;
		/** ProgressBar — a 0..1 fill bar. */
		progress: ProgressProps;
		/** CheckBox — at most one child used as its label. */
		checkbox: CheckBoxProps;
		/** Slider — a horizontal value slider. */
		slider: SliderProps;
		/** SpinBox — a numeric field with spin buttons. */
		spinbox: SpinBoxProps;
		/** Spacer — fixed-size gap inside a box. */
		spacer: SpacerProps;
	}
}
