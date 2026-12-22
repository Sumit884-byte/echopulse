import { NumberTicker } from '@/components/ui/number-ticker'

/** Magic UI NumberTicker for the eyes; the exact final value for screen readers (no mid-animation numbers). */
export function Ticker({ value, className }: { value: number; className?: string }) {
  return (
    <>
      <span className="sr-only">{value}</span>
      <NumberTicker aria-hidden="true" value={value} className={className} />
    </>
  )
}
