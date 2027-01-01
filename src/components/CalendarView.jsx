import React from 'react';
import { Plus, ChevronLeft, ChevronRight, Dumbbell, Edit3, History, Trash2 } from 'lucide-react';
import { ALL_DAYS, DAY_LABELS } from '../starterTemplates.js';
import { exercisesForDayCard, prescriptionForWeek } from '../workoutPure.js';
import { formatSecondsToTime, formatLocalDate } from '../prEngine.js';

export function CalendarView({
  currentBlock,
  currentWeek,
  setCurrentWeek,
  blockMetadata,
  blocks,
  workoutLogs,
  visibleDays,
  nextUpSlot,
  uncommittedDrafts,
  timeAgo,
  getPlan,
  onLoadDay,
  onDeleteDraft,
  onSetWeek1AsTemplate,
  onNewCycleClick,
  onOpenTemplate,
}) {
  const template = blocks[0]?.template || {};
  const week1HasData = ALL_DAYS.some(
    (day) => workoutLogs[`block${currentBlock}-week1-${day}`]?.exercises?.length > 0
  );
  const maxWeek = Math.max(blocks[0]?.weeks || 4, nextUpSlot.week);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex justify-end gap-2">
          {week1HasData && (
            <button
              type="button"
              onClick={onSetWeek1AsTemplate}
              className="px-3 py-1.5 bg-violet-700 hover:bg-violet-600 text-white rounded-lg text-xs font-medium flex items-center gap-1"
              title="Copy your Week 1 workouts into the template as the baseline"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Set as Template
            </button>
          )}
          <button
            type="button"
            onClick={onNewCycleClick}
            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-medium flex items-center gap-1"
            title="Start a new training cycle and roll your training maxes forward"
          >
            <Plus className="w-3.5 h-3.5" />
            New Cycle
          </button>
        </div>

        {/* Current cycle name only. Past cycles remain stored in logs/exports and PR history. */}
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-400">
            {blockMetadata[currentBlock]?.name || `Training Cycle ${currentBlock}`}
          </h3>
        </div>

        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-gray-100">Week {currentWeek}</h2>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Previous week"
              title="Previous week"
              onClick={() => setCurrentWeek(Math.max(1, currentWeek - 1))}
              className="p-2 rounded-lg hover:bg-gray-700 text-gray-300 disabled:opacity-50"
              disabled={currentWeek === 1}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="px-4 py-2 bg-gray-700 rounded-lg text-gray-300 font-medium">
              Week {currentWeek}
            </span>
            <button
              type="button"
              aria-label="Next week"
              title="Next week"
              onClick={() => setCurrentWeek(currentWeek + 1)}
              disabled={currentWeek >= maxWeek}
              className="p-2 rounded-lg hover:bg-gray-700 text-gray-300 disabled:opacity-30"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {uncommittedDrafts.length > 0 && (
        <div className="p-3 bg-amber-950/30 border border-amber-800/50 rounded-lg space-y-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-sm font-medium text-amber-300">
              {uncommittedDrafts.length === 1
                ? 'You have an unsaved workout'
                : `You have ${uncommittedDrafts.length} unsaved workouts`}
            </span>
          </div>
          <p className="text-xs text-amber-200/70">
            These were autosaved as drafts but never logged: open one and press Save Workout to keep it.
          </p>
          {uncommittedDrafts.slice(0, 5).map((d) => {
            const isCurrentCycle = d.block === currentBlock;
            return (
              <div key={d.key} className="flex items-center justify-between gap-2 p-2 bg-gray-900/40 rounded-lg flex-wrap">
                <div className="min-w-0">
                  <div className="text-sm text-gray-200 truncate">
                    {DAY_LABELS[d.day] || d.day}
                    <span className="text-gray-400"> · Week {d.week}</span>
                    {!isCurrentCycle && <span className="text-gray-500"> · Cycle {d.block}</span>}
                  </div>
                  <div className="text-xs text-gray-500">
                    {d.exercises.length} exercise{d.exercises.length === 1 ? '' : 's'} · saved {timeAgo(d.savedAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isCurrentCycle ? (
                    <button
                      type="button"
                      onClick={() => onLoadDay(d.day, { week: d.week })}
                      className="px-3 py-1.5 bg-amber-700 hover:bg-amber-600 text-white rounded-lg text-xs font-medium"
                      title="Open this draft so you can save it"
                    >
                      Open
                    </button>
                  ) : (
                    <span
                      className="px-2 py-1 bg-gray-800 border border-gray-700 text-gray-400 rounded-lg text-xs"
                      title="This draft belongs to an earlier cycle and cannot be reopened in the current cycle"
                    >
                      Older cycle
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`Discard the unsaved ${DAY_LABELS[d.day] || d.day} draft? This can't be undone.`)) return;
                      onDeleteDraft(d.key);
                    }}
                    className="p-1.5 text-gray-500 hover:text-red-400"
                    title="Discard this draft"
                    aria-label={`Discard unsaved ${DAY_LABELS[d.day] || d.day} draft`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {uncommittedDrafts.length > 5 && (
            <p className="text-xs text-amber-200/60">+{uncommittedDrafts.length - 5} more</p>
          )}
        </div>
      )}

      <div className="grid gap-3">
        {visibleDays.map((day) => {
          const workout = template[day];
          const logKey = `block${currentBlock}-week${currentWeek}-${day}`;
          const log = workoutLogs[logKey];
          const isNextUp = !log && currentWeek === nextUpSlot.week && day === nextUpSlot.day;
          const plan = !log ? getPlan(currentBlock, currentWeek, day) : null;
          const isPlanned = !log && !!plan;
          const savedExercises = log?.exercises?.length ? log.exercises : plan?.exercises;
          const lines = exercisesForDayCard(workout?.exercises, savedExercises);

          return (
            <div
              key={day}
              role="button"
              tabIndex={0}
              onClick={() => onLoadDay(day)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onLoadDay(day);
                }
              }}
              className={`p-4 rounded-lg border transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/60 ${
                log
                  ? 'border-emerald-500 bg-emerald-950/30 hover:bg-emerald-950/50 cursor-pointer'
                  : isNextUp
                    ? 'border-emerald-500/60 bg-gray-800 ring-1 ring-emerald-500/40 hover:bg-gray-750 cursor-pointer'
                    : 'border-gray-700 bg-gray-800 hover:bg-gray-750 hover:border-gray-600 cursor-pointer'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-1 flex-wrap">
                    <h3 className="font-semibold text-gray-100">{DAY_LABELS[day]}</h3>
                    {isNextUp && (
                      <span
                        className="text-xs font-medium text-emerald-300 bg-emerald-900/40 border border-emerald-700/50 px-2 py-0.5 rounded"
                        title="Picks up where your last saved workout left off"
                      >
                        Next up
                      </span>
                    )}
                    {isPlanned && (
                      <span
                        className="text-xs font-medium text-purple-300 bg-purple-900/40 border border-purple-700/50 px-2 py-0.5 rounded"
                        title="Weights are planned for this day: open it to review or log it as a completed workout"
                      >
                        Planned
                      </span>
                    )}
                    {log?.date && (
                      <span className="text-xs text-gray-400 bg-gray-700/50 px-2 py-1 rounded shrink-0">
                        {formatLocalDate(log.date)}
                      </span>
                    )}
                    {log && typeof log.durationSeconds === 'number' && log.durationSeconds > 0 && (
                      <span
                        className="text-xs text-gray-400 bg-gray-700/50 px-2 py-0.5 rounded shrink-0"
                        title="Session time"
                      >
                        {formatSecondsToTime(log.durationSeconds)}
                      </span>
                    )}
                    {log && log.prsHit > 0 && (
                      <span
                        className="text-xs px-2 py-0.5 bg-yellow-900/50 text-yellow-400 rounded shrink-0"
                        title={`${log.prsHit} personal record${log.prsHit !== 1 ? 's' : ''} hit`}
                      >
                        {log.prsHit === 1 ? '1 PR' : `${log.prsHit} PRs`}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-400">
                    {workout?.name || <span className="italic text-gray-500">No workout planned</span>}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    {lines.length === 0 ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onOpenTemplate(); }}
                        className="text-emerald-400 hover:underline"
                        title="Add exercises to this day in the Template tab"
                      >
                        Set up in Template &rarr;
                      </button>
                    ) : (
                      <span className="block space-y-0.5">
                        {lines.map((line, i) => {
                          const rx = line.templateExercise
                            ? prescriptionForWeek(line.templateExercise, currentWeek)
                            : null;
                          return (
                            <span key={`${line.name}-${i}`} className="block truncate" title={rx?.label || undefined}>
                              {line.name}{rx?.label ? ` · ${rx.label}` : ''}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </p>
                </div>
                {log && <Dumbbell className="w-5 h-5 text-emerald-400" />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
