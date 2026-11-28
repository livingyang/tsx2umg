/**
 * A small Markdown renderer for the docs that already live in this repo.
 *
 * Scope is intentionally narrow — headings, fenced code, tables, lists, blockquotes, rules,
 * paragraphs, and inline `code` / **bold** / *italic* / [links](url). That is exactly what
 * `docs/*.md` uses, and it keeps the Pages site dependency-free (no Jekyll, no npm package).
 * Anything fancier than that should be written as HTML in the source doc instead of extended here.
 */

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text: string): string {
	let out = escapeHtml(text);
	// `code` first so its contents are not re-processed
	out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
	out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
	out = out.replace(/<([a-z]+:\/\/[^>]+)>/gi, '<a href="$1">$1</a>');
	out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
	out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
	return out;
}

function isTableRow(line: string): boolean {
	return /^\s*\|.*\|\s*$/.test(line);
}

function splitRow(line: string): string[] {
	return line
		.trim()
		.replace(/^\|/, '')
		.replace(/\|$/, '')
		.split('|')
		.map((cell) => cell.trim());
}

export function renderMarkdown(source: string): string {
	const lines = source.replace(/\r\n/g, '\n').split('\n');
	const html: string[] = [];
	let index = 0;

	const flushParagraph = (buffer: string[]): void => {
		if (!buffer.length) return;
		html.push(`<p>${inline(buffer.join(' '))}</p>`);
		buffer.length = 0;
	};
	const paragraph: string[] = [];

	while (index < lines.length) {
		const line = lines[index]!;

		// fenced code
		const fence = /^```([\w-]*)$/.exec(line);
		if (fence) {
			flushParagraph(paragraph);
			const language = fence[1] ? ` class="lang-${fence[1]}"` : '';
			const body: string[] = [];
			index += 1;
			while (index < lines.length && !/^```/.test(lines[index]!)) {
				body.push(lines[index]!);
				index += 1;
			}
			index += 1; // closing fence
			html.push(`<pre><code${language}>${escapeHtml(body.join('\n'))}</code></pre>`);
			continue;
		}

		// heading
		const heading = /^(#{1,6})\s+(.*)$/.exec(line);
		if (heading) {
			flushParagraph(paragraph);
			const level = heading[1]!.length;
			html.push(`<h${level}>${inline(heading[2]!.trim())}</h${level}>`);
			index += 1;
			continue;
		}

		// horizontal rule
		if (/^---+$/.test(line.trim())) {
			flushParagraph(paragraph);
			html.push('<hr>');
			index += 1;
			continue;
		}

		// table: header row + alignment row
		if (isTableRow(line) && isTableRow(lines[index + 1] ?? '') && /^[\s|:-]+$/.test(lines[index + 1]!)) {
			flushParagraph(paragraph);
			const head = splitRow(line);
			index += 2;
			const rows: string[][] = [];
			while (index < lines.length && isTableRow(lines[index]!)) {
				rows.push(splitRow(lines[index]!));
				index += 1;
			}
			const alignments = splitRow(lines[index - 1] ?? ''); // unused; kept for clarity
			void alignments;
			const thead = `<thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead>`;
			const tbody = rows.length
				? `<tbody>${rows.map((row) => `<tr>${head.map((_, cellIndex) => `<td>${inline(row[cellIndex] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`
				: '';
			html.push(`<table>${thead}${tbody}</table>`);
			continue;
		}

		// blockquote
		if (/^>\s?/.test(line)) {
			flushParagraph(paragraph);
			const body: string[] = [];
			while (index < lines.length && /^>\s?/.test(lines[index]!)) {
				body.push(lines[index]!.replace(/^>\s?/, ''));
				index += 1;
			}
			html.push(`<blockquote>${inline(body.join(' '))}</blockquote>`);
			continue;
		}

		// list (single level: the docs use bullets, not nesting)
		const bullet = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
		if (bullet) {
			flushParagraph(paragraph);
			const ordered = /\d+\./.test(bullet[2]!);
			const items: string[] = [];
			while (index < lines.length) {
				const next = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[index]!);
				if (!next) break;
				let text = next[3]!;
				index += 1;
				// continuation lines indented under the bullet
				while (index < lines.length && /^\s{2,}\S/.test(lines[index]!) && !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[index]!)) {
					text += ` ${lines[index]!.trim()}`;
					index += 1;
				}
				items.push(`<li>${inline(text)}</li>`);
			}
			html.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
			continue;
		}

		// blank line ends a paragraph
		if (!line.trim()) {
			flushParagraph(paragraph);
			index += 1;
			continue;
		}

		paragraph.push(line.trim());
		index += 1;
	}

	flushParagraph(paragraph);
	return html.join('\n');
}

export interface DocPage {
	/** Doc file name without extension, used as the output file name. */
	slug: string;
	title: string;
	/** One-line description shown in the site's doc list. */
	note?: string;
}

/** Title = first `# ` heading, or the file name. */
export function docTitle(source: string, fallback: string): string {
	const match = /^#\s+(.*)$/m.exec(source);
	return match ? match[1]!.trim() : fallback;
}
