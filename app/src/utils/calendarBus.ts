/**
 * calendarBus — "the team's calendar changed", for screens on other routes.
 *
 * Adding or editing a match happens in a sheet; Schedule and Home are tabs
 * underneath it that would otherwise show the old fixture until their next
 * visit. Same shape as useFineBox's and useToDo's listeners.
 */
const listeners = new Set<() => void>();

export function notifyCalendarChanged() {
  listeners.forEach(fn => fn());
}

export function onCalendarChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
