import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { timeLabel } from '@/lib/appointments'

// Drop-down list of free times, drawn by the site (a native <select> may open upwards and cannot take the theme).
// Always opens below the button. Keyboard: arrows to move, Enter or Space to pick, Escape to close.
export function TimeDropdown({ times, value, onChange }: { times: string[]; value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  useEffect(() => {
    if (!open) return
    listRef.current?.focus()
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  function toggle() {
    setActive(Math.max(0, times.indexOf(value)))
    setOpen(!open)
  }

  function pick(iso: string) {
    onChange(iso)
    setOpen(false)
    buttonRef.current?.focus()
  }

  function onListKey(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((i) => Math.min(times.length - 1, i + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (event.key === 'Home') { event.preventDefault(); setActive(0) }
    else if (event.key === 'End') { event.preventDefault(); setActive(times.length - 1) }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(times[active]) }
    else if (event.key === 'Escape' || event.key === 'Tab') { setOpen(false); if (event.key === 'Escape') buttonRef.current?.focus() }
  }

  return <div className="tdd" ref={rootRef}>
    <span className="tdd-label" id={`${id}-label`}>Heure</span>
    <button ref={buttonRef} type="button" className={`tdd-button${value ? ' has-value' : ''}`} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} onClick={toggle}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(Math.max(0, times.indexOf(value))); setOpen(true) } }}>
      <span id={`${id}-value`}>{value ? timeLabel(value) : `Choisir une heure (${times.length} libre${times.length > 1 ? 's' : ''})`}</span>
      <ChevronDown className={`tdd-chevron${open ? ' is-open' : ''}`} aria-hidden="true" />
    </button>
    {open && <ul ref={listRef} className="tdd-list" role="listbox" tabIndex={-1} aria-labelledby={`${id}-label`} aria-activedescendant={`${id}-opt-${active}`} onKeyDown={onListKey}>
      {times.map((iso, index) => <li key={iso} id={`${id}-opt-${index}`} role="option" aria-selected={iso === value} className={`tdd-option${index === active ? ' is-active' : ''}${iso === value ? ' is-selected' : ''}`}
        onPointerEnter={() => setActive(index)} onClick={() => pick(iso)}>{timeLabel(iso)}</li>)}
    </ul>}
  </div>
}
