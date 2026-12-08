import { previewBlocks } from '../format';

type CommentPreviewProps = { text: string; labelledBy: string };

/**
 * The comment as readers will see it: bold where the markdown says bold, the
 * hot take as a quote. The text that is actually posted is not touched.
 */
export const CommentPreview = ({ text, labelledBy }: CommentPreviewProps) => (
  <div className="preview" role="group" aria-labelledby={labelledBy}>
    {previewBlocks(text).map((block, i) =>
      block.quote ? (
        <blockquote key={i}>{renderSpans(block.spans)}</blockquote>
      ) : (
        <p key={i}>{renderSpans(block.spans)}</p>
      )
    )}
  </div>
);

const renderSpans = (spans: { text: string; bold: boolean }[]) =>
  spans.map((span, i) =>
    span.bold ? <strong key={i}>{span.text}</strong> : span.text
  );
