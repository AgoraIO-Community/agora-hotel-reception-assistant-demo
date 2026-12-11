// Render only transcript formatting. All provider content stays in React text nodes.
type Block = { type: 'paragraph' | 'list'; lines: string[] };

function transcriptBlocks(text: string) {
  const lines = text
    .replace(/\r\n?/g, '\n')
    // Keep compacted sentences readable while retaining URLs, email and paragraph breaks.
    .replace(/\S+/g, word => {
      if (word.includes('://') || word.startsWith('www.') || word.includes('@')) return word;
      return word.replace(/[,!?](?=[A-Za-z])|\.(?=[A-Z][a-z])/g, '$& ');
    })
    // The speech provider can concatenate labeled bullets with the previous value.
    .replace(/(\S)[ \t]*-[ \t]+(?=\*\*)/g, '$1\n- ')
    .split('\n');
  const blocks: Block[] = [];
  let current: Block | undefined;

  function append(type: Block['type'], line: string) {
    if (current?.type !== type) {
      current = { type, lines: [] };
      blocks.push(current);
    }
    current.lines.push(line);
  }

  for (const line of lines) {
    const bullet = /^\s*[-*+]\s+(.+)/.exec(line);
    if (bullet) {
      // The same stream can join the final price or reservation ID to the closing sentence.
      const [item, closing] = bullet[1]
        .replace(/(\$\d[\d,]*\.\d{2}|SB-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})(?=[A-Z][a-z])/, '$1\n')
        .split('\n');
      append('list', item);
      if (closing) append('paragraph', closing);
    } else if (line.trim()) {
      append('paragraph', line);
    } else {
      current = undefined;
    }
  }
  return blocks;
}

function inlineText(line: string, streaming: boolean) {
  // Keep partial bold labels readable while the closing delimiter is still in flight.
  const parts = line.split('**');
  return parts.map((part, i) => {
    const partial = i === parts.length - 1 && (streaming || i % 2 === 1);
    const visible = partial ? part.replace(/\*$/, '') : part;
    return i % 2 ? <strong key={i}>{visible}</strong> : visible;
  });
}

export function AgentTranscriptText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const blocks = transcriptBlocks(text);
  return (
    <div className="demo-agent-transcript">
      {blocks.map((block, i) => block.type === 'list' ? (
        <ul key={i}>
          {block.lines.map((line, j) => <li key={j}>{inlineText(line, streaming)}</li>)}
        </ul>
      ) : (
        <p key={i}>{inlineText(block.lines.join('\n'), streaming)}</p>
      ))}
    </div>
  );
}
