import { useState, type ReactNode } from 'react';

type FoldProps = {
  /** An id other code can find the fold by, to open it from elsewhere on the page. */
  id?: string;
  title: string;
  hint?: string;
  open?: boolean;
  children: ReactNode;
};

/**
 * A collapsed section, so the result stays one card with details on demand.
 *
 * A closed `<details>` only hides its contents; React would still mount them.
 * That would build the charts and fetch their lazy chunk for a section nobody
 * has opened. So the children are rendered the first time the fold opens, and
 * stay mounted after that, so closing and reopening keeps their state.
 *
 * The open state is read from the element's `toggle` event, not from a click,
 * so it also catches a fold opened from code (`details.open = true`), by
 * keyboard, or by the browser.
 */
export const Fold = ({ id, title, hint, open, children }: FoldProps) => {
  const [opened, setOpened] = useState(Boolean(open));
  return (
    <details
      className="fold"
      id={id}
      open={open}
      onToggle={(e) => {
        if (e.currentTarget.open) {
          setOpened(true);
        }
      }}
    >
      <summary>
        <span className="fold-title">{title}</span>
        {hint ? <span className="fold-hint">{hint}</span> : null}
      </summary>
      <div className="fold-body">{opened ? children : null}</div>
    </details>
  );
};
