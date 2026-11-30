// Pirate wording (Settings → Appearance): the main words and short phrases only; help text stays plain.
import { getSettings } from './settings';

const v = (normal: string, pirate: string) => ({ normal, pirate });

export const WORDS = {
  // tabs
  settings: v('Settings', "Captain's cabin"),
  timer: v('Timer', 'Hourglass'),
  devlog: v('Devlog', "Captain's log"),
  tasks: v('Tasks', 'Quests'),
  stats: v('Stats', "Ship's ledger"),
  team: v('Team & projects', 'Crew & voyages'),
  recordings: v('Recordings', 'Tall tales'),
  screenTime: v('Screen time', 'Time at the helm'),
  // panels and buttons
  start: v('Start', 'Set sail'),
  stop: v('Stop', 'Drop anchor'),
  startTracking: v('Start tracking', 'Set sail'),
  stopTracking: v('Stop tracking', 'Drop anchor'),
  notTracking: v('Not tracking', 'Anchored'),
  autoTracking: v('Auto tracking', 'Autopilot'),
  workingOn: v('Working on', 'Swabbing'),
  task: v('Task', 'Quest'),
  noTask: v('No task', 'No quest'),
  openApp: v('Open Logbook', 'Open the logbook'),
  quitApp: v('Quit Logbook', 'Abandon ship'),
  clipThat: v('Clip that', 'Paint that'),
  addMarker: v('Add marker', 'Mark the map'),
  workingNow: v('Working right now', 'On deck right now'),
  projects: v('Projects', 'Voyages'),
  goals: v('Goals', 'Bounties'),
  bests: v('Personal bests', 'Finest hauls'),
  takeCare: v('Take care', 'Mind yer health'),
  wishlists: v('Steam wishlists', 'Eyes on the treasure'),
  timePerDay: v('Time per day', 'Leagues per day'),
  activity: v('Activity', 'Tides'),
  topTasks: v('Top tasks', 'Greatest quests'),
  bestHours: v('Best hours', 'Fairest winds'),
  teamPanel: v('Team', 'Crew'),
  weekGoals: v("This week's goals", "This week's bounties"),
  share: v('Share', 'Hoist the colors'),
  streak: v('Streak (15m+ a day)', 'Days at sea'),
  total: v('Total', 'All hauled'),
  dailyAverage: v('Daily average', 'Daily haul'),
  longestSession: v('Longest session', 'Longest watch'),
  // notifications
  goalReached: v('Goal reached 🎯', 'Bounty claimed 🏴‍☠️'),
  breakTime: v('Time for a break', 'Shore leave'),
  timerOff: v('Your timer is off', 'Ye forgot to set sail'),
  backToIt: v('Back to it', 'Back on deck'),
  clipSaved: v('Clip saved', 'Portrait saved'),
  // wrapped and the stats card
  wrappedYear: v('Your year', 'Yer voyage'),
  busiestMonth: v('Busiest month', 'Stormiest month'),
  topTask: v('Top task', 'Greatest quest'),
  finished: v('Finished', 'Plundered'),
  shareIt: v('Share it', 'Tell the tavern'),
  tracked: v('tracked', 'at sea'),
};

export type WordKey = keyof typeof WORDS;

export function w(key: WordKey): string {
  return WORDS[key][getSettings().pirate ? 'pirate' : 'normal'];
}
