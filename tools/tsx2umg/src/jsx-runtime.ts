/**
 * Restricted JSX runtime for TSX2UMG.
 *
 * This is *not* React. There is no virtual DOM, no components, no state, no effects. A JSX
 * element is just a literal description of one UMG widget (plus its panel slot), and `jsx()`
 * returns a plain object. The whole "runtime" is a pure data constructor, so `tsx -> IR` is a
 * pure function of the source and diffs byte for byte.
 *
 * What guarantees correctness: `JSX.IntrinsicElements` (jsx.d.ts) is the whitelist. A tag UMG
 * cannot bake, or a prop the baker rejects, is a TypeScript compile error instead of a bake
 * failure.
 *
 * Tags are lowercase on purpose: TypeScript only consults `JSX.IntrinsicElements` for lowercase
 * names; a capitalized `<Text>` is read as a component value reference (and collides with the
 * DOM global `Text`), which silently bypasses the whitelist. The IR keeps the real UMG class
 * names, and the node shape matches TSX2UMGBuilder.cpp exactly:
 *
 *   widget     = { type, name, style?, brush?, text?, variable?, children?: childEntry[] }
 *   childEntry = { slot?, widget }
 *   root       = widget                      (no slot: it fills the page)
 */

export type Tag = 'canvas' | 'vbox' | 'hbox' | 'overlay' | 'sizebox' | 'button' | 'image' | 'text' | 'spacer';

/** Exactly the classes TSX2UMGBuilder::ResolveWidgetClass knows. Anything else must be added there first. */
export type NodeType =
	| 'CanvasPanel'
	| 'VerticalBox'
	| 'HorizontalBox'
	| 'Overlay'
	| 'SizeBox'
	| 'Button'
	| 'Image'
	| 'TextBlock'
	| 'Spacer';

/** The single mapping point between author-facing tags and UMG class names. */
export const TAG_TO_TYPE: Record<Tag, NodeType> = {
	canvas: 'CanvasPanel',
	vbox: 'VerticalBox',
	hbox: 'HorizontalBox',
	overlay: 'Overlay',
	sizebox: 'SizeBox',
	button: 'Button',
	image: 'Image',
	text: 'TextBlock',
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

/** Box slot: how a child behaves inside vbox / hbox / overlay. */
export interface BoxSlot {
	/** [Left, Top, Right, Bottom] padding in design pixels. */
	padding?: [number, number, number, number];
	/** Cross-axis alignment. */
	align?: 'start' | 'center' | 'end' | 'fill';
	/** Main-axis alignment override. */
	vAlign?: 'start' | 'center' | 'end' | 'fill';
	/** 'auto' sizes to content, 'fill' takes the leftover space. */
	size?: 'auto' | 'fill';
	/** Weight used when size is 'fill'. */
	fillWeight?: number;
}

export type Slot = CanvasSlot & BoxSlot;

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

export interface WidgetNode {
	type: NodeType;
	name: string;
	style?: Record<string, unknown>;
	brush?: Record<string, unknown>;
	text?: Record<string, unknown>;
	variable?: boolean;
	children?: ChildEntry[];
}

/** One child as the baker sees it: the panel slot and the widget it holds. */
export interface ChildEntry {
	slot?: Record<string, unknown>;
	widget: WidgetNode;
}

type AnyProps = Record<string, unknown>;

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
	if (type !== 'Image') {
		return undefined;
	}
	const brush: AnyProps = {};
	if (typeof props.src === 'string') brush.image = props.src;
	if (typeof props.drawAs === 'string') brush.drawAs = props.drawAs;
	if (Array.isArray(props.margin)) brush.margin = [...props.margin];
	return Object.keys(brush).length ? brush : undefined;
}

function toText(type: NodeType, props: AnyProps): Record<string, unknown> | undefined {
	if (type !== 'TextBlock') {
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

	const style = toStyle(props);
	if (style) widget.style = style;
	const brush = toBrush(type, props);
	if (brush) widget.brush = brush;
	const text = toText(type, props);
	if (text) widget.text = text;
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
		/** CanvasPanel — absolute anchors. The usual page root. */
		canvas: ContainerProps;
		/** VerticalBox — children stack top to bottom. */
		vbox: ContainerProps;
		/** HorizontalBox — children run left to right. */
		hbox: ContainerProps;
		/** Overlay — children stack on top of each other. */
		overlay: ContainerProps;
		/** SizeBox — constrains the wrapped child. */
		sizebox: ContainerProps;
		/** Button — no events; gameplay binds by widget name. At most one child. */
		button: ButtonProps;
		/** Image — texture from the assets manifest, stretch / box / border. */
		image: ImageProps;
		/** TextBlock — static or localizable string with an imported font. */
		text: TextProps;
		/** Spacer — fixed-size gap inside a box. */
		spacer: SpacerProps;
	}
}
