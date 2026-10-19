import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { Button, Card } from './ui'

export default function PTContact() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const [email, setEmail] = useState<string | null>(null)
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: () => api.updatePTContact((email ?? me.data?.pt_email ?? '').trim() || null),
    onSuccess: (patient) => {
      qc.setQueryData(['me'], patient)
      setEmail(null)
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }

  return (
    <Card title="Your physical therapist">
      <form onSubmit={submit} className="space-y-2">
        <label className="block text-sm">
          PT email address
          <input type="email" maxLength={254} value={email ?? me.data?.pt_email ?? ''}
            onChange={(event) => { setEmail(event.target.value); save.reset() }}
            placeholder="therapist@example.org" disabled={!me.data}
            className="mt-1 block w-full rounded border border-neutral-300 p-2" />
        </label>
        <p className="text-xs text-neutral-500">Session reports include your measurements, recommendation and medical history. Use “Send report to my PT” to share a report with this address.</p>
        <Button type="submit" variant="secondary" disabled={save.isPending || !me.data}>
          {save.isPending ? 'Saving…' : 'Save PT contact'}
        </Button>
        {save.isSuccess && <p role="status" className="text-xs text-green-700">PT contact saved.</p>}
        {(save.isError || me.isError) && <p role="alert" className="text-xs text-red-700">{(save.error ?? me.error)?.message}</p>}
      </form>
    </Card>
  )
}
