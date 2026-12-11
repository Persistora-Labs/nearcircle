import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * A deliberately tiny Markdown renderer for our own static documents (legal drafts, guidelines).
 * It builds React elements — never innerHTML — and supports only what those documents use:
 * headings, paragraphs, bullet/numbered lists, blockquotes, **bold**, `code` and [links](/path).
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={i++}>{m[1]}</strong>);
    else if (m[2]) out.push(<code key={i++} className="rounded bg-sunken px-1 py-0.5 text-[0.9em]">{m[2]}</code>);
    else if (m[3] && m[4]) {
      const href = m[4];
      out.push(
        href.startsWith('/') ? (
          <Link key={i++} to={href} className="font-semibold text-brand underline">
            {m[3]}
          </Link>
        ) : /^(https:|mailto:)/.test(href) ? (
          <a key={i++} href={href} className="font-semibold text-brand underline" rel="noopener noreferrer" target="_blank">
            {m[3]}
          </a>
        ) : (
          m[3]
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let k = 0;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const cls = level === 1 ? 'text-3xl font-extrabold tracking-tight mb-4' : level === 2 ? 'text-xl font-extrabold mt-8 mb-2' : 'text-[17px] font-bold mt-5 mb-1.5';
      const Tag = (`h${level}` as 'h1' | 'h2' | 'h3');
      blocks.push(<Tag key={k++} className={cls}>{inline(h[2]!)}</Tag>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, ''));
        i++;
      }
      const List = ordered ? 'ol' : 'ul';
      blocks.push(
        <List key={k++} className={`${ordered ? 'list-decimal' : 'list-disc'} my-3 space-y-1.5 pl-6`}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (line.startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i]!.startsWith('>')) {
        quote.push(lines[i]!.replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={k++} className="my-4 rounded-2xl border border-accent bg-accent/10 px-4 py-3 text-[14px]">
          {inline(quote.join(' '))}
        </blockquote>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,3}\s|>|\s*([-*]|\d+\.)\s)/.test(lines[i]!)) {
      para.push(lines[i]!.trim());
      i++;
    }
    blocks.push(
      <p key={k++} className="my-3 leading-relaxed">
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && ' '}
            {inline(p)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="text-[15px]">{blocks}</div>;
}
