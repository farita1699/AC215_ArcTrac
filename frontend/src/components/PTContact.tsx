import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { inputClass } from './format'
import { Button, Card, Field } from './ui'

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
    <Card title="Reports by email">
      <form onSubmit={submit} className="space-y-3">
        <Field
          label="Your physical therapist's email address"
          hint="“Send report to my PT” on a session emails that report here. A report includes your measurements, the recommendation and your medical history."
        >
          <input type="email" maxLength={254} value={email ?? me.data?.pt_email ?? ''}
            onChange={(event) => { setEmail(event.target.value); save.reset() }}
            placeholder="therapist@example.org" disabled={!me.data}
            className={inputClass} />
        </Field>
        <Button type="submit" variant="secondary" disabled={save.isPending || !me.data}>
          {save.isPending ? 'Saving…' : 'Save email address'}
        </Button>
        {save.isSuccess && <p role="status" className="text-xs text-green-700">Email address saved.</p>}
        {(save.isError || me.isError) && <p role="alert" className="text-xs text-red-700">{(save.error ?? me.error)?.message}</p>}
      </form>
    </Card>
  )
}
