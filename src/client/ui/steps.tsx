type StepsProps = {
  total: number;
  index: number;
  /** Show "N of M locked in". Off in the reveal, where every pick is already locked. */
  showCount?: boolean;
};

export const Steps = ({ total, index, showCount = true }: StepsProps) => (
  <div className="steps-wrap">
    <ol className="steps" aria-label={`Battle ${index + 1} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <li
          key={i}
          className={i < index ? 'step done' : i === index ? 'step now' : 'step'}
        />
      ))}
    </ol>
    {showCount ? (
      <span className="steps-count">{index} of {total} locked in</span>
    ) : null}
  </div>
);
