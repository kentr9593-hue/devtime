// Stats → Personal bests: your streaks and records, so working alone still has something to beat.
import { w } from '../../words';
import { Trophy } from 'lucide-react';
import { useGoals } from '../../goals';
import { personalBests, streaks, STREAK_MIN_MS } from '../../insights';
import { currentProjectId, useStore } from '../../store';
import { Panel } from '../../ui';
import { dur } from '../../util';

const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function BestsPanel({ now }: { now: number }) {
  const st = useStore();
  const mine = st.sessions.filter((s) => s.user_id === st.user?.id);
  // A streak day meets your daily goal (one for any work), or has 15 minutes without one.
  const daily = useGoals(currentProjectId()).goals?.find((g) => g.period === 'day' && !g.category);
  const dayTarget = daily ? daily.target_min * 60_000 : STREAK_MIN_MS;
  const { current, longest } = streaks(mine, now, dayTarget);
  const b = personalBests(mine, st.tasks, now);
  const vs = b.avg8 > 0 ? Math.round((b.thisWeek / b.avg8) * 100) : null;
  const rows: [string, string][] = [
    ['Current streak', `${current} day${current === 1 ? '' : 's'}`],
    ['Longest streak', `${longest} day${longest === 1 ? '' : 's'}`],
    ['Best day', b.bestDay ? `${dur(b.bestDay.ms)} (${day(b.bestDay.day)})` : '—'],
    ['Best week', b.bestWeek ? `${dur(b.bestWeek.ms)} (week of ${day(b.bestWeek.week)})` : '—'],
    ['This week vs your usual', vs === null ? '—' : `${dur(b.thisWeek)}, ${vs}% of your 8-week average`],
    ['Most tasks finished in a week', b.bestTasksWeek ? `${b.bestTasksWeek.n} (week of ${day(b.bestTasksWeek.week)})` : '—'],
  ];
  return (
    <Panel icon={<Trophy size={18} />} title={w('bests')}>
      {rows.map(([k, v]) => (
        <div key={k} className="row between" style={{ fontSize: 13.5, marginBottom: 7 }}>
          <span className="muted">{k}</span>
          <b>{v}</b>
        </div>
      ))}
      <p className="desc" style={{ marginBottom: 0 }}>
        From the last 120 days. A streak day needs {daily ? `your daily goal (${dur(dayTarget)})` : '15 minutes or more'}.
      </p>
    </Panel>
  );
}
