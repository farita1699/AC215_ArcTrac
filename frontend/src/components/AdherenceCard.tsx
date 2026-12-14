import type { Adherence, AdherenceDay } from '../api/types'
import { fmtDay, plural } from './format'
import { Badge, Card } from './ui'

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

// One hue, light to dark: no practice, one session, two or more.
const shade = (sessions: number) => (sessions === 0 ? 'bg-neutral-100' : sessions === 1 ? 'bg-brand/45' : 'bg-brand')

const cellTitle = (d: AdherenceDay) =>
  `${fmtDay(d.date, false)}: ${d.sessions === 0 ? 'no practice' : plural(d.sessions, 'session')}`

/** Practice days: this week against the goal, the streak, and the last 12 weeks.
 *  A practice day is a day with at least one analysed recording. */
export default function AdherenceCard({ data, whose = 'your' }: { data: Adherence; whose?: string }) {
  const thisWeek = data.days.filter((d) => d.date >= data.week_start)
  const today = data.days.at(-1)?.date
  const practised = data.days.filter((d) => d.sessions > 0).length
  const met = data.days_this_week >= data.weekly_goal
  const pct = Math.min(100, Math.round((data.days_this_week / data.weekly_goal) * 100))

  return (
    <Card title="Practice days" className="@container">
      <div className="grid gap-6 @xl:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">{data.days_this_week}</span>
            <span className="text-sm text-neutral-600">of {data.weekly_goal} days this week</span>
            {met && <Badge tone="ok">Goal met</Badge>}
          </div>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-neutral-100"
            role="progressbar"
            aria-label="Practice days this week against the weekly goal"
            aria-valuemin={0}
            aria-valuemax={data.weekly_goal}
            aria-valuenow={Math.min(data.days_this_week, data.weekly_goal)}
          >
            <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
          </div>

          <ol className="mt-4 flex gap-2" aria-label="This week, Monday to Sunday">
            {DAY_LETTERS.map((letter, i) => {
              const day = thisWeek[i]
              const done = !!day && day.sessions > 0
              return (
                <li key={i} className="flex flex-col items-center gap-1" title={day ? cellTitle(day) : 'Still to come'}>
                  <span
                    className={`h-6 w-6 rounded-full border ${
                      done ? 'border-brand bg-brand' : day ? 'border-neutral-300 bg-white' : 'border-dashed border-neutral-300 bg-white'
                    } ${day?.date === today ? 'ring-2 ring-neutral-300 ring-offset-1' : ''}`}
                  />
                  <span className="text-xs text-neutral-500">{letter}</span>
                  <span className="sr-only">{day ? (done ? 'practised' : 'no practice') : 'still to come'}</span>
                </li>
              )
            })}
          </ol>

          <p className="mt-4 text-sm text-neutral-700">
            {data.streak_days > 0
              ? `Current streak: ${plural(data.streak_days, 'day')} in a row.`
              : `No streak at the moment. A recording today starts one.`}
          </p>
        </div>

        <div>
          <div
            className="grid grid-flow-col grid-rows-7 gap-1"
            role="img"
            aria-label={`Practice on ${plural(practised, 'day')} in the last 12 weeks`}
          >
            {data.days.map((d) => (
              <span
                key={d.date}
                title={cellTitle(d)}
                className={`h-3.5 w-3.5 rounded-[3px] ${shade(d.sessions)} ${d.date === today ? 'ring-1 ring-neutral-500' : ''}`}
              />
            ))}
          </div>
          <div className="mt-2 flex items-center gap-3 text-xs text-neutral-500">
            <span>Last 12 weeks</span>
            <span className="flex items-center gap-1"><span className={`h-3 w-3 rounded-[3px] ${shade(0)}`} />none</span>
            <span className="flex items-center gap-1"><span className={`h-3 w-3 rounded-[3px] ${shade(1)}`} />1</span>
            <span className="flex items-center gap-1"><span className={`h-3 w-3 rounded-[3px] ${shade(2)}`} />2 or more</span>
          </div>
        </div>
      </div>
      <p className="mt-4 text-xs text-neutral-500">
        A practice day is a day with at least one analysed recording. The goal is {whose} weekly number of practice days.
      </p>
    </Card>
  )
}
