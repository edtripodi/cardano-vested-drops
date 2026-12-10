export function ProgressBar({ claimed, total }: { claimed: number; total: number }) {
  const percent = total > 0 ? Math.min(100, (claimed / total) * 100) : 0
  return (
    <div className="bar" role="img" aria-label={`${claimed} of ${total} allocations claimed`}>
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}
