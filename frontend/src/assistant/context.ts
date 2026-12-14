import { createContext, useContext } from 'react'

export interface Assistant {
  /** Opens the assistant panel in the corner of the page. */
  open: () => void
}

export const AssistantContext = createContext<Assistant | null>(null)

/** The assistant of the patient's pages; null where there is none (the therapist's pages). */
export const useAssistant = () => useContext(AssistantContext)
