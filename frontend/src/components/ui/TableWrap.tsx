import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Lets a wide table scroll sideways, and makes it a keyboard stop only while there is something to scroll to. */
export function TableWrap({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)

  useEffect(() => {
    const wrap = ref.current
    if (!wrap) return
    const observer = new ResizeObserver(() => setScrolls(wrap.scrollWidth > wrap.clientWidth + 1))
    observer.observe(wrap)
    if (wrap.firstElementChild) observer.observe(wrap.firstElementChild)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`bm-table-wrap ${className}`}
      {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
    >
      {children}
    </div>
  )
}
