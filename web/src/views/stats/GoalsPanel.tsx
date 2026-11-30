// Stats → Goals: the weekly hours goal plus your own day/week/month goals for this project.
import { w } from '../../words';
import { Plus, Target, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { goalLabel, useGoals } from '../../goals';
import { goalProgress, type Goal } from '../../insights';
import { currentProjectId, updateMe, useStore } from '../../store';
import { NumField, Panel, Seg } from '../../ui';
import { CATEGORIES, catColor, dur, type Category } from '../../util';

function Bar({ done, target, color }: { done: number; target: number; color?: string }) {
  return (
    <div className="hbar" style={{ height: 10 }}>
      <div style={{ width: `${target ? Math.min(100, (done / target) * 100) : 0}%`, background: color ?? 'var(--accent)' }} />
    </div>
  );
}

function GoalRow({ label, done, target, color, right }: { label: string; done: number; target: number; color?: string; right?: React.ReactNode }) {
  const pct = target ? Math.round((done / target) * 100) : 0;
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="row between" style={{ marginBottom: 4, fontSize: 13.5 }}>
        <span>{label}</span>
        <span className="row" style={{ gap: 8 }}>
          <span className="muted">{done >= target && target > 0 ? '✓ done' : `${dur(done)} · ${pct}%`}</span>
          {right}
        </span>
      </div>
      <Bar done={done} target={target} color={color} />
    </div>
  );
}

export function GoalsPanel({ now }: { now: number }) {
  const st = useStore();
  const pid = currentProjectId();
  const { goals, add, remove } = useGoals(pid);
  const [adding, setAdding] = useState(false);
  const [period, setPeriod] = useState<Goal['period']>('day');
  const [category, setCategory] = useState<Category | ''>('');
  const [hrs, setHrs] = useState(2);
  const [err, setErr] = useState('');
  const me = st.user?.id;
  const mine = st.sessions.filter((s) => s.user_id === me);
  const weeklyMin = st.user?.weekly_goal_min ?? 600;
  const weekly = goalProgress({ period: 'week', category: null, target_min: weeklyMin }, mine, now);

  const save = () =>
    add({ period, category: category || null, target_min: Math.round(hrs * 60) }).then(
      () => {
        setAdding(false);
        setErr('');
      },
      (e) => setErr((e as Error).message),
    );

  return (
    <Panel
      icon={<Target size={18} />}
      title={w('goals')}
      right={<NumField value={Math.round(weeklyMin / 60)} unit="h / week" min={0} max={168} onChange={(h) => updateMe({ weekly_goal_min: h * 60 })} />}
    >
      <GoalRow label={weeklyMin > 0 ? `${dur(weeklyMin * 60_000)} a week` : 'No weekly goal'} done={weekly.done} target={weekly.target} />
      {goals?.map((g) => {
        const p = goalProgress(g, mine, now);
        return (
          <GoalRow
            key={g.id}
            label={goalLabel(g)}
            done={p.done}
            target={p.target}
            color={g.category ? catColor(g.category) : undefined}
            right={
              <button className="iconbtn" title="Delete goal" onClick={() => void remove(g.id)}>
                <Trash2 size={13} />
              </button>
            }
          />
        );
      })}
      {goals !== null &&
        (adding ? (
          <div className="stack" style={{ gap: 8 }}>
            <Seg<Goal['period']> small value={period} onChange={setPeriod} options={[{ v: 'day', label: 'Day' }, { v: 'week', label: 'Week' }, { v: 'month', label: 'Month' }]} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <NumField value={hrs} min={0.25} max={period === 'day' ? 24 : period === 'week' ? 168 : 744} step={0.25} unit="hours of" onChange={setHrs} />
              <select className="field" value={category} onChange={(e) => setCategory(e.target.value as Category | '')}>
                <option value="">any work</option>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label.toLowerCase()}
                  </option>
                ))}
              </select>
              <button className="btn primary" onClick={() => void save()}>
                Add
              </button>
              <button className="btn" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
            {err && <p className="err">{err}</p>}
          </div>
        ) : (
          <button className="btn" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add goal
          </button>
        ))}
    </Panel>
  );
}
