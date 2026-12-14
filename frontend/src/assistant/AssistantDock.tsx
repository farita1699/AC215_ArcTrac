import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LogoMark } from '../components/Logo'
import { AssistantContext } from './context'
import Conversation from './Conversation'

/** The assistant, on every one of the patient's pages: a button in the bottom-right
 *  corner, with the ArcTrac figure on it (it waves when the pointer or the keyboard
 *  is on the button), that opens the conversation in a panel over the page. The panel stays open
 *  while the patient moves between pages, and once opened it keeps its draft and its
 *  place in the conversation when it is put away. On a phone it fills the screen. */
export default function AssistantDock({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false) // the conversation loads on first opening
  const launcher = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const wasOpen = useRef(false)

  const value = useMemo(
    () => ({
      open: () => {
        setOpened(true)
        setOpen(true)
      },
    }),
    [],
  )

  // Opening puts the cursor in the question box; closing gives focus back to the button.
  useEffect(() => {
    if (open) input.current?.focus()
    else if (wasOpen.current) launcher.current?.focus()
    wasOpen.current = open
  }, [open])

  return (
    <AssistantContext.Provider value={value}>
      {children}

      {opened && (
        <div
          id="assistant-panel"
          role="dialog"
          aria-label="ArcTrac assistant"
          hidden={!open} // put away, not taken away: the draft and the scroll stay
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-white sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(42rem,calc(100vh-3rem))] sm:w-[25rem] sm:rounded-2xl sm:border sm:border-line sm:shadow-raised"
        >
          <Conversation onClose={() => setOpen(false)} inputRef={input} />
        </div>
      )}

      {!open && (
        <button
          ref={launcher}
          type="button"
          onClick={value.open}
          aria-expanded={false}
          aria-controls={opened ? 'assistant-panel' : undefined}
          className="group fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-frame py-2 pl-3 pr-3 font-ui text-[0.85rem] font-semibold text-white shadow-raised ring-1 ring-white/10 transition-colors hover:bg-frame-soft sm:bottom-6 sm:right-6 sm:pr-5"
        >
          <LogoMark size={32} onDark waves />
          {/* On a phone only the figure shows; the name is still read out. */}
          <span className="sr-only sm:not-sr-only">Ask the assistant</span>
        </button>
      )}
    </AssistantContext.Provider>
  )
}
