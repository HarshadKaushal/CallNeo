import { useState } from 'react'
import { errorText } from '../lib/api'

// shared busy/error handling for forms and buttons that call the backend
export function useAsyncAction() {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<void>) {
    setMessage('')
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setMessage(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return { message, setMessage, busy, run }
}
