import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  Save,
  X,
  History,
  GripVertical,
  Timer,
  Check,
} from 'lucide-react';
import { findTemplateExercise } from '../prefillWeek.js';
import {
  prescriptionForWeek,
  parseRestSeconds,
  performedSets,
  todayLocalISO,
  paceUnitLabel,
  calculateBarbellPlates,
} from '../workoutPure.js';
import {
  formatSecondsToTime,
  formatLocalDate,
  parseTimeToSeconds,
  calculatePace,
  calculateTotalDistance,
  calculateTotalDuration,
  calculateVolume,
} from '../prEngine.js';
import {
  ExerciseTypeBadge,
  NumberField,
  RestTimerBar,
  SessionClockDisplay,
  DraftStatusLabel,
} from './SharedUI.jsx';

// Returns true if exercise sets contain any entered data (guards type-switch data loss).
function setsHaveData(sets, type) {
  if (!sets || sets.length === 0) return false;
  return sets.some((s) => {
    if (type === 'cardio') return (s.distance && String(s.distance).trim()) || (s.time && String(s.time).trim());
    if (type === 'tabata') return s.rounds && String(s.rounds).trim();
    if (type === 'bodyweight') return (s.reps && String(s.reps).trim()) || (s.holdTime && String(s.holdTime).trim());
    return (s.weight && String(s.weight).trim()) || (s.reps && String(s.reps).trim());
  });
}

function compareSetToPrevious(currentSet, previousSets, setIndex) {
  if (!previousSets || !previousSets[setIndex]) return null;
  const prevSet = previousSets[setIndex];
  const currWeight = parseFloat(currentSet.weight) || 0;
  const currReps = parseFloat(currentSet.reps) || 0;
  const prevWeight = parseFloat(prevSet.weight) || 0;
  const prevReps = parseFloat(prevSet.reps) || 0;

  if (!currWeight || !currReps) return null;
  const currVolume = currWeight * currReps;
  const prevVolume = prevWeight * prevReps;
  if (currVolume > prevVolume) return 'improved';
  if (currVolume === prevVolume && currWeight === prevWeight && currReps === prevReps) return 'matched';
  if (currWeight > prevWeight || currReps > prevReps) return 'improved';
  return 'decreased';
}

function mapPreviousSetForType(prevType, s) {
  if (prevType === 'cardio') {
    return { distance: s.distance || '', time: s.time || '', unit: s.unit || 'miles' };
  }
  if (prevType === 'tabata') {
    return { rounds: s.rounds || '', workSeconds: s.workSeconds || '20', restSeconds: s.restSeconds || '10', calories: s.calories || '' };
  }
  if (prevType === 'bodyweight') {
    return { reps: s.reps || '', holdTime: s.holdTime || '' };
  }
  return { weight: s.weight || '', reps: s.reps || '' };
}

function emptySetForType(type) {
  if (type === 'cardio') return { distance: '', time: '', unit: 'miles' };
  if (type === 'tabata') return { rounds: '', workSeconds: '20', restSeconds: '10', calories: '' };
  if (type === 'bodyweight') return { reps: '', holdTime: '' };
  return { weight: '', reps: '' };
}

function remapIndexMapAfterMove(map, fromIdx, toIdx) {
  const next = {};
  Object.entries(map).forEach(([k, v]) => {
    if (!v) return;
    const i = Number(k);
    if (i === fromIdx) next[toIdx] = v;
    else if (fromIdx < i && toIdx >= i) next[i - 1] = v;
    else if (fromIdx > i && toIdx <= i) next[i + 1] = v;
    else next[i] = v;
  });
  return next;
}

function remapIndexMapAfterRemove(map, removeIdx) {
  const next = {};
  Object.entries(map).forEach(([k, v]) => {
    if (!v) return;
    const i = Number(k);
    if (i === removeIdx) return;
    next[i > removeIdx ? i - 1 : i] = v;
  });
  return next;
}

function ExerciseSummary({ exercise, currentVolume, volumeChange }) {
  const exerciseType = exercise.type || 'strength';

  if (exerciseType === 'bodyweight') {
    const totalReps = exercise.sets.reduce((sum, s) => sum + (parseInt(s.reps, 10) || 0), 0);
    const maxHold = Math.max(0, ...exercise.sets.map((s) => parseInt(s.holdTime, 10) || 0));
    if (totalReps <= 0 && maxHold <= 0) return null;
    return (
      <div className="mt-3 p-2 bg-gray-750 rounded border border-gray-600">
        <div className="grid grid-cols-2 gap-2 text-sm">
          {totalReps > 0 && (
            <div>
              <span className="text-gray-400">Total Reps:</span>
              <span className="text-violet-400 font-medium ml-2">{totalReps}</span>
            </div>
          )}
          {maxHold > 0 && (
            <div>
              <span className="text-gray-400">Max Hold:</span>
              <span className="text-violet-400 font-medium ml-2">{maxHold}s</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (exerciseType === 'cardio') {
    const totalDistance = calculateTotalDistance(exercise.sets);
    const totalDuration = calculateTotalDuration(exercise.sets);
    const avgPace = totalDistance > 0 ? calculatePace(totalDuration, totalDistance) : null;
    if (totalDistance <= 0 && totalDuration <= 0) return null;
    const unit = exercise.sets[0]?.unit || 'miles';
    return (
      <div className="mt-3 p-2 bg-gray-750 rounded border border-gray-600">
        <div className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <span className="text-gray-400">Total Distance:</span>
            <span className="text-gray-200 font-medium ml-2">
              {totalDistance.toFixed(2)} {paceUnitLabel(unit)}
            </span>
          </div>
          <div>
            <span className="text-gray-400">Total Time:</span>
            <span className="text-gray-200 font-medium ml-2">
              {formatSecondsToTime(totalDuration)}
            </span>
          </div>
          {avgPace && (
            <div>
              <span className="text-gray-400">Avg Pace:</span>
              <span className="text-cyan-400 font-medium ml-2">
                {avgPace}/{paceUnitLabel(unit)}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (exerciseType === 'tabata') {
    const totalRounds = exercise.sets.reduce((sum, s) => sum + (parseInt(s.rounds, 10) || 0), 0);
    const totalSets = exercise.sets.filter((s) => parseInt(s.rounds, 10) > 0).length;
    const totalCalories = exercise.sets.reduce((sum, s) => sum + (parseInt(s.calories, 10) || 0), 0);
    if (totalRounds <= 0 && totalCalories <= 0) return null;
    return (
      <div className="mt-3 p-2 bg-gray-750 rounded border border-gray-600">
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <span className="text-gray-400">Total:</span>
            <span className="text-orange-400 font-medium ml-2">
              {totalRounds} rounds / {totalSets} set{totalSets !== 1 ? 's' : ''}
            </span>
          </div>
          {totalCalories > 0 && (
            <div className="text-right">
              <span className="text-gray-400">Calories:</span>
              <span className="text-orange-400 font-medium ml-2">
                {totalCalories} kcal
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (currentVolume <= 0) return null;
  return (
    <div className="mt-3 p-2 bg-gray-750 rounded border border-gray-600">
      <div className="flex items-center justify-between text-sm">
        <span className="text-gray-400" title="Total weight × reps for this exercise">Current Volume:</span>
        <div className="flex items-center gap-2">
          <span className="text-gray-200 font-medium">
            {currentVolume.toLocaleString()} lb
          </span>
          {volumeChange !== null && (
            <span className={`text-xs font-medium ${
              parseFloat(volumeChange) > 0
                ? 'text-emerald-400'
                : parseFloat(volumeChange) < 0
                  ? 'text-red-400'
                  : 'text-gray-400'
            }`}>
              {parseFloat(volumeChange) > 0 ? '+' : ''}{volumeChange}%
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function LogView({
  selectedDay,
  currentBlock,
  currentWeek,
  template,
  workoutLogs,
  currentLogKey,
  logDate,
  setLogDate,
  exercises,
  setExercises,
  expandedExIdx,
  setExpandedExIdx,
  prefilled,
  setPrefilled,
  draftBanner,
  setDraftBanner,
  draftSavedAt,
  setDraftSavedAt,
  draftSaving,
  planBanner,
  setPlanBanner,
  sessionTimer,
  pauseResumeSession,
  resetSession,
  restTimer,
  restDuration,
  restMuted,
  setRestMuted,
  startRestTimer,
  pauseResumeRestTimer,
  stopRestTimer,
  adjustRestTimer,
  adjustRestDuration,
  fuse,
  exerciseSuggestions,
  setExerciseSuggestions,
  activeSuggestionIndex,
  setActiveSuggestionIndex,
  draggedExIdx,
  setDraggedExIdx,
  dragOverExIdx,
  setDragOverExIdx,
  similarExerciseByName,
  isPlanningDay,
  hasSaveableExercise,
  getPreviousSession,
  lookupTrainingMax,
  parseTargetReps,
  buildExercisesFromTemplate,
  updateExercise,
  updateExerciseSet,
  moveExercise,
  toggleSetCompleted,
  deleteDraft,
  deletePlan,
  loadDayIntoLogView,
  handleSaveWorkout,
  handleSavePlan,
  timeAgo,
  onRequestClose,
}) {
  const [plateCalcOpen, setPlateCalcOpen] = useState({});
  const [openNotesMap, setOpenNotesMap] = useState({});
  const copiedNoteOriginRef = useRef({});

  useEffect(() => {
    setPlateCalcOpen({});
    setOpenNotesMap({});
    copiedNoteOriginRef.current = {};
  }, [currentLogKey]);

  const handleMoveExercise = (exIdx, delta) => {
    const toIdx = exIdx + delta;
    if (toIdx < 0 || toIdx >= exercises.length) return;
    moveExercise(exIdx, delta);
    setPlateCalcOpen((prev) => remapIndexMapAfterMove(prev, exIdx, toIdx));
    setOpenNotesMap((prev) => remapIndexMapAfterMove(prev, exIdx, toIdx));
    copiedNoteOriginRef.current = remapIndexMapAfterMove(copiedNoteOriginRef.current, exIdx, toIdx);
  };

  const applyExerciseNameChange = (exIdx, nextName) => {
    const copiedOrigin = copiedNoteOriginRef.current[exIdx];
    const nextNorm = nextName.trim().toLowerCase();
    updateExercise(exIdx, (ex) => {
      if (copiedOrigin && copiedOrigin.name !== nextNorm && ex.notes === copiedOrigin.note) {
        ex.notes = '';
        delete copiedNoteOriginRef.current[exIdx];
      }
      ex.name = nextName;
    });
  };

  const prevWeekKey = currentWeek > 1 ? `block${currentBlock}-week${currentWeek - 1}-${selectedDay}` : null;
  const prevWeekLog = prevWeekKey ? workoutLogs[prevWeekKey] : null;
  const templateExercises = template[selectedDay]?.exercises || [];
  const showFooterRestTimer = !!(restTimer && (restTimer.exIdx !== expandedExIdx || restTimer.setIdx == null));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-100">
            {template[selectedDay]?.name || 'Workout'}
          </h2>
          <p className="text-gray-400">
            Week {currentWeek} - {selectedDay.charAt(0).toUpperCase() + selectedDay.slice(1)}
          </p>
        </div>
        <button
          type="button"
          onClick={onRequestClose}
          className="p-2 rounded-lg hover:bg-gray-700 text-gray-300"
          title="Close (draft autosaves)"
          aria-label="Close workout log"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {draftBanner && (
        <div className="flex items-center justify-between p-3 bg-blue-950/30 border border-blue-800/50 rounded-lg flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-400" />
            <span className="text-sm text-blue-300">
              Restored unsaved draft from {timeAgo(draftBanner.savedAt)}: press Save Workout to log it
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              deleteDraft(currentLogKey);
              setDraftBanner(null);
              setDraftSavedAt(null);
              loadDayIntoLogView(selectedDay, { skipDraft: true });
            }}
            className="text-xs text-blue-400 hover:text-blue-300 underline shrink-0"
            title="Discard the draft and reload from the template"
          >
            Start fresh
          </button>
        </div>
      )}

      {planBanner && (
        <div className="flex items-center justify-between p-3 bg-purple-950/30 border border-purple-800/50 rounded-lg flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-purple-400" />
            <span className="text-sm text-purple-300">
              Loaded your plan from {timeAgo(planBanner.savedAt)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              deletePlan(currentBlock, currentWeek, selectedDay);
              setPlanBanner(null);
              loadDayIntoLogView(selectedDay, { skipDraft: true, skipPlan: true });
            }}
            className="text-xs text-purple-400 hover:text-purple-300 underline shrink-0"
            title="Discard the plan and reload from the template"
          >
            Reset to template
          </button>
        </div>
      )}

      <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
        <h3 className="text-sm font-medium text-gray-300 mb-3">Session Info</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs text-gray-400 block mb-2">Workout Date</label>
            <input
              type="date"
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              className="px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 w-full"
            />
            {draftBanner && logDate && logDate !== todayLocalISO() && (
              <p className="text-xs text-amber-400 mt-1.5">
                This draft is dated {formatLocalDate(logDate)}, not today: change it above if that's wrong.
              </p>
            )}
          </div>
          {sessionTimer && sessionTimer.logKey === currentLogKey && (
            <SessionClockDisplay
              timer={sessionTimer}
              onPauseResume={pauseResumeSession}
              onReset={resetSession}
            />
          )}
        </div>
      </div>

      {prefilled && (
        <div className="flex items-center justify-between p-3 bg-purple-950/30 border border-purple-800/50 rounded-lg">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-purple-400" />
            <span className="text-sm text-purple-300">
              Pre-filled from Week {currentWeek - 1} {selectedDay.charAt(0).toUpperCase() + selectedDay.slice(1)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const workout = template[selectedDay];
              setExercises(buildExercisesFromTemplate(workout, currentWeek));
              setPrefilled(false);
            }}
            className="text-xs text-purple-400 hover:text-purple-300 underline"
            title="Clear pre-filled data and start from template"
          >
            Use Template
          </button>
        </div>
      )}

      {!prefilled && prevWeekLog && prevWeekLog.exercises?.length > 0 && (
        <div className="flex items-center justify-between p-3 bg-blue-950/30 border border-blue-800/50 rounded-lg">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-400" />
            <span className="text-sm text-blue-300">
              Last week available: load Week {currentWeek - 1} sets?
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setExercises(prevWeekLog.exercises.map((ex) => {
                const exType = ex.type || 'strength';
                const tmplEx = findTemplateExercise(templateExercises, ex.name);
                const rx = tmplEx ? prescriptionForWeek(tmplEx, currentWeek) : null;
                return {
                  name: ex.name,
                  type: exType,
                  technique: ex.technique,
                  templateTarget: rx?.label || null,
                  templatePercentage: rx?.pct || null,
                  templateReps: rx?.reps || null,
                  templateRest: tmplEx?.rest || null,
                  tmLink: tmplEx?.tmLink || null,
                  sets: (ex.sets || []).map((s) => mapPreviousSetForType(exType, s)),
                  notes: ex.notes || '',
                };
              }));
              setPrefilled(true);
            }}
            className="text-xs text-blue-400 hover:text-blue-300 underline shrink-0"
            title="Load exact sets and weights from last week"
          >
            Load Last Week
          </button>
        </div>
      )}

      <div className="space-y-4">
        {exercises.map((exercise, exIdx) => {
          const previousSession = getPreviousSession(exercise.name);
          const currentVolume = calculateVolume(performedSets(exercise));
          const previousVolume = previousSession ? calculateVolume(performedSets(previousSession)) : 0;
          const volumeChange = previousVolume > 0
            ? ((currentVolume - previousVolume) / previousVolume * 100).toFixed(1)
            : null;

          const isExpanded = expandedExIdx === exIdx;
          const exType = exercise.type || 'strength';
          const completedCount = exercise.sets.filter((s) => s.completed).length;

          return (
            <div
              key={exIdx}
              className={`bg-gray-800 rounded-lg border transition-all overflow-hidden ${
                draggedExIdx === exIdx
                  ? 'opacity-40 border-gray-500'
                  : dragOverExIdx === exIdx
                    ? 'border-blue-500'
                    : 'border-gray-700'
              }`}
              draggable
              onDragStart={() => setDraggedExIdx(exIdx)}
              onDragOver={(e) => { e.preventDefault(); setDragOverExIdx(exIdx); }}
              onDragLeave={() => setDragOverExIdx(null)}
              onDrop={() => {
                if (draggedExIdx === null || draggedExIdx === exIdx) {
                  setDraggedExIdx(null);
                  setDragOverExIdx(null);
                  return;
                }
                const fromIdx = draggedExIdx;
                setExercises((prev) => {
                  const next = [...prev];
                  const [moved] = next.splice(fromIdx, 1);
                  next.splice(exIdx, 0, moved);
                  return next;
                });
                setExpandedExIdx((prev) => {
                  if (prev === null) return prev;
                  if (prev === fromIdx) return exIdx;
                  if (fromIdx < prev && exIdx >= prev) return prev - 1;
                  if (fromIdx > prev && exIdx <= prev) return prev + 1;
                  return prev;
                });
                setPlateCalcOpen((prev) => remapIndexMapAfterMove(prev, fromIdx, exIdx));
                setOpenNotesMap((prev) => remapIndexMapAfterMove(prev, fromIdx, exIdx));
                copiedNoteOriginRef.current = remapIndexMapAfterMove(copiedNoteOriginRef.current, fromIdx, exIdx);
                setDraggedExIdx(null);
                setDragOverExIdx(null);
              }}
              onDragEnd={() => { setDraggedExIdx(null); setDragOverExIdx(null); }}
            >
              <div className="flex items-center gap-1.5 p-3">
                <GripVertical size={16} className="hidden md:block text-gray-500 cursor-grab flex-shrink-0" title="Drag to reorder" />
                <div className="flex flex-col shrink-0 md:hidden">
                  <button
                    type="button"
                    onClick={() => handleMoveExercise(exIdx, -1)}
                    disabled={exIdx === 0}
                    className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                    title="Move up"
                    aria-label={`Move ${exercise.name || 'exercise'} up`}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveExercise(exIdx, 1)}
                    disabled={exIdx === exercises.length - 1}
                    className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                    title="Move down"
                    aria-label={`Move ${exercise.name || 'exercise'} down`}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedExIdx(isExpanded ? null : exIdx)}
                  className="flex-1 min-w-0 flex items-center gap-2 text-left"
                >
                  <span className="font-semibold text-gray-100 truncate">{exercise.name || 'New Exercise'}</span>
                  <ExerciseTypeBadge type={exType} />
                  {exercise.templateTarget && (
                    <span className="text-xs text-gray-500 shrink-0 hidden sm:inline">{exercise.templateTarget}</span>
                  )}
                  {exercise.sets.length > 0 && (
                    <span className="text-xs text-gray-500 shrink-0 ml-auto">{completedCount}/{exercise.sets.length}</span>
                  )}
                  <ChevronDown className={`w-4 h-4 text-gray-500 shrink-0 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>

              {isExpanded && (
                <div className="px-3 pb-3 pt-1 border-t border-gray-700/70">
                  <div className="relative mb-2 mt-2">
                    <input
                      type="text"
                      value={exercise.name}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        applyExerciseNameChange(exIdx, nextName);

                        if (nextName.length >= 2) {
                          const results = fuse.search(nextName).slice(0, 5);
                          setExerciseSuggestions(results.map((r) => r.item));
                          setActiveSuggestionIndex(-1);
                        } else {
                          setExerciseSuggestions([]);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (exerciseSuggestions.length === 0) return;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setActiveSuggestionIndex((prev) => Math.min(prev + 1, exerciseSuggestions.length - 1));
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setActiveSuggestionIndex((prev) => Math.max(prev - 1, -1));
                        } else if (e.key === 'Enter' && activeSuggestionIndex >= 0) {
                          e.preventDefault();
                          const pick = exerciseSuggestions[activeSuggestionIndex];
                          applyExerciseNameChange(exIdx, pick);
                          setExerciseSuggestions([]);
                        } else if (e.key === 'Escape') {
                          setExerciseSuggestions([]);
                        }
                      }}
                      onBlur={() => {
                        setTimeout(() => setExerciseSuggestions([]), 150);
                      }}
                      className="w-full min-w-0 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg font-semibold text-gray-100"
                      aria-label="Exercise name"
                    />

                    {exerciseSuggestions.length > 0 && (
                      <div className="absolute z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                        {exerciseSuggestions.map((suggestion, idx) => (
                          <button
                            key={suggestion}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyExerciseNameChange(exIdx, suggestion);
                              setExerciseSuggestions([]);
                            }}
                            className={`w-full text-left px-3 py-2 text-gray-100 hover:bg-gray-700 ${
                              idx === activeSuggestionIndex ? 'bg-gray-700' : ''
                            }`}
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (previousSession && previousSession.sets) {
                          const prevType = previousSession.type || 'strength';
                          const copiedNote = previousSession.notes || '';
                          if (copiedNote) {
                            copiedNoteOriginRef.current[exIdx] = {
                              name: String(exercise.name || '').trim().toLowerCase(),
                              note: copiedNote,
                            };
                          } else {
                            delete copiedNoteOriginRef.current[exIdx];
                          }
                          updateExercise(exIdx, (ex) => {
                            ex.type = prevType;
                            ex.sets = previousSession.sets.map((s) => mapPreviousSetForType(prevType, s));
                            ex.notes = copiedNote;
                          });
                        }
                      }}
                      disabled={!previousSession}
                      className="px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs rounded-lg transition-colors whitespace-nowrap"
                      title="Load your previous workout data"
                    >
                      Copy Last
                    </button>
                    {exType === 'strength' && (
                      <button
                        type="button"
                        onClick={() => setPlateCalcOpen((prev) => ({ ...prev, [exIdx]: !prev[exIdx] }))}
                        aria-pressed={!!plateCalcOpen[exIdx]}
                        data-testid="toggle-plates"
                        title="Toggle 45 lb barbell plate breakdown per side"
                        className={`px-3 py-2 text-xs rounded-lg transition-colors whitespace-nowrap border ${
                          plateCalcOpen[exIdx]
                            ? 'bg-emerald-700/40 border-emerald-500 text-emerald-200'
                            : 'bg-gray-700 hover:bg-gray-600 border-gray-600 text-gray-300'
                        }`}
                      >
                        Plates
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Remove ${exercise.name}?`)) {
                          const newExercises = exercises.filter((_, idx) => idx !== exIdx);
                          setExercises(newExercises);
                          setExpandedExIdx((prev) => {
                            if (prev === null) return prev;
                            if (prev === exIdx) return newExercises.length > 0 ? Math.min(exIdx, newExercises.length - 1) : null;
                            if (prev > exIdx) return prev - 1;
                            return prev;
                          });
                          setPlateCalcOpen((prev) => remapIndexMapAfterRemove(prev, exIdx));
                          setOpenNotesMap((prev) => remapIndexMapAfterRemove(prev, exIdx));
                          copiedNoteOriginRef.current = remapIndexMapAfterRemove(copiedNoteOriginRef.current, exIdx);
                        }
                      }}
                      className="p-2 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg transition-colors"
                      title="Remove exercise"
                      aria-label={`Remove ${exercise.name || 'exercise'}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {(() => {
                    const trimmed = String(exercise.name || '').trim();
                    if (trimmed.length < 3) return null;
                    const similar = similarExerciseByName.get(trimmed.toLowerCase());
                    if (!similar) return null;
                    return (
                      <div className="mb-2 flex items-center gap-2 flex-wrap p-2 bg-amber-900/30 border border-amber-700/50 rounded-lg text-xs">
                        <span className="text-amber-300">
                          Similar to existing <span className="font-semibold">"{similar.name}"</span>: same exercise?
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            applyExerciseNameChange(exIdx, similar.name);
                            setExerciseSuggestions([]);
                          }}
                          className="px-2 py-0.5 bg-amber-600 hover:bg-amber-500 text-white rounded font-medium"
                          title={`Rename this exercise to "${similar.name}"`}
                        >
                          Use "{similar.name}"
                        </button>
                      </div>
                    );
                  })()}

                  <div className="flex items-center gap-1.5 flex-wrap mb-1">
                    <span className="text-xs text-gray-400 hidden sm:inline">Type:</span>
                    {[
                      { key: 'strength', label: 'Strength', activeClass: 'bg-emerald-600 text-white', title: 'Track weight and reps' },
                      { key: 'cardio', label: 'Cardio', activeClass: 'bg-blue-600 text-white', title: 'Track distance and time' },
                      { key: 'tabata', label: 'Tabata', activeClass: 'bg-orange-600 text-white', title: 'Track interval rounds' },
                      { key: 'bodyweight', label: 'Bodyweight', activeClass: 'bg-violet-600 text-white', title: 'Track reps and hold time' },
                    ].map(({ key, label, activeClass, title }) => {
                      const currentType = exercise.type || 'strength';
                      const isActive = currentType === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            if (isActive) return;
                            if (setsHaveData(exercise.sets, currentType)) {
                              updateExercise(exIdx, (ex) => { ex.pendingTypeChange = key; });
                            } else {
                              updateExercise(exIdx, (ex) => {
                                ex.type = key;
                                ex.pendingTypeChange = null;
                                ex.sets = [emptySetForType(key)];
                              });
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${isActive ? activeClass : 'bg-gray-600 text-gray-300 hover:bg-gray-500'}`}
                          title={title}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {exercise.pendingTypeChange && (
                    <div className="mb-3 mt-2 p-2 bg-orange-950/40 border border-orange-700/50 rounded-lg flex items-center justify-between gap-3 flex-wrap">
                      <span className="text-xs text-orange-300">Switching type will clear {exercise.sets.length} set{exercise.sets.length !== 1 ? 's' : ''}. Continue?</span>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const newType = exercise.pendingTypeChange;
                            updateExercise(exIdx, (ex) => {
                              ex.type = newType;
                              ex.pendingTypeChange = null;
                              ex.sets = [emptySetForType(newType)];
                            });
                          }}
                          className="text-xs px-2 py-1 bg-orange-700 hover:bg-orange-600 text-white rounded-lg"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateExercise(exIdx, (ex) => { ex.pendingTypeChange = null; });
                          }}
                          className="text-xs px-2 py-1 bg-gray-600 hover:bg-gray-500 text-gray-300 rounded-lg"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {!exercise.pendingTypeChange && <div className="mb-3" />}

                  {previousSession && (
                    <div className="mb-3 p-3 bg-blue-950/30 border border-blue-900/50 rounded-lg">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-blue-400">Last Session ({formatLocalDate(previousSession.date)})</span>
                        <ExerciseTypeBadge type={previousSession.type || 'strength'} />
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        {(previousSession.sets || []).map((prevSet, idx) => {
                          const prevType = previousSession.type || 'strength';
                          let label = '';
                          if (prevType === 'cardio') {
                            const dist = prevSet.distance && String(prevSet.distance).trim();
                            const time = prevSet.time && String(prevSet.time).trim();
                            if (dist && time) label = `${dist} ${paceUnitLabel(prevSet.unit)} in ${time}`;
                            else if (dist) label = `${dist} ${paceUnitLabel(prevSet.unit)}`;
                            else if (time) label = time;
                          } else if (prevType === 'tabata') {
                            if (prevSet.rounds && String(prevSet.rounds).trim()) {
                              label = `${prevSet.rounds} rounds @ ${prevSet.workSeconds || '20'}s/${prevSet.restSeconds || '10'}s${prevSet.calories ? ` • ${prevSet.calories} kcal` : ''}`;
                            }
                          } else if (prevType === 'bodyweight') {
                            const parts = [];
                            if (prevSet.reps && String(prevSet.reps).trim()) parts.push(`${prevSet.reps} reps`);
                            if (prevSet.holdTime && String(prevSet.holdTime).trim()) parts.push(`${prevSet.holdTime}s hold`);
                            label = parts.join(' • ');
                          } else {
                            const w = prevSet.weight && String(prevSet.weight).trim();
                            const r = prevSet.reps && String(prevSet.reps).trim();
                            if (w && r) label = `${w}lb × ${r}`;
                            else if (w) label = `${w}lb`;
                            else if (r) label = `${r} reps`;
                          }
                          if (!label) return null;
                          return (
                            <span key={idx} className="text-xs text-gray-300 bg-gray-700/50 px-2 py-1 rounded">
                              {label}
                            </span>
                          );
                        })}
                      </div>
                      {(previousSession.type || 'strength') === 'strength' && (
                        <div className="text-xs text-gray-400 mt-2" title="Total weight × reps for this exercise">
                          Volume: {previousVolume.toLocaleString()} lb
                        </div>
                      )}
                    </div>
                  )}

                  {(exType === 'strength' || exType === 'bodyweight') && (
                    <div className="grid grid-cols-[2.25rem_1fr_1fr_2rem] gap-2 px-0.5 mb-1">
                      <span />
                      <span className="text-[10px] uppercase tracking-wide text-gray-500">{exType === 'bodyweight' ? 'Reps' : 'Weight'}</span>
                      <span className="text-[10px] uppercase tracking-wide text-gray-500">{exType === 'bodyweight' ? 'Hold (s)' : 'Reps'}</span>
                      <span />
                    </div>
                  )}

                  <div className="space-y-2">
                    {exercise.sets.map((set, setIdx) => {
                      const exerciseType = exercise.type || 'strength';
                      const comparison = exerciseType === 'strength' ? compareSetToPrevious(set, previousSession?.sets, setIdx) : null;
                      const warmupRpeControls = (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateExerciseSet(exIdx, setIdx, (s) => { s.warmup = !s.warmup; })}
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded transition-colors ${set.warmup ? 'text-amber-300 bg-amber-900/30' : 'text-gray-500 bg-gray-800 hover:bg-gray-700'}`}
                            title="Mark as warmup set (excluded from volume and PRs)"
                          >
                            W
                          </button>
                          <select
                            value={set.rpe || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateExerciseSet(exIdx, setIdx, (s) => { s.rpe = val; });
                            }}
                            className={`text-[10px] rounded px-1 py-0.5 border-0 ${set.rpe ? 'text-purple-300 bg-purple-900/30' : 'text-gray-500 bg-gray-800'}`}
                            title="RPE (rate of perceived exertion)"
                            aria-label={`Set ${setIdx + 1} RPE`}
                          >
                            <option value="">RPE</option>
                            {['5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10'].map((v) => (
                              <option key={v} value={v}>{v}</option>
                            ))}
                          </select>
                        </div>
                      );

                      const inlineRestBar = restTimer && restTimer.exIdx === exIdx && restTimer.setIdx === setIdx ? (
                        <RestTimerBar
                          endsAt={restTimer.endsAt}
                          remainingMs={restTimer.remainingMs}
                          running={restTimer.running}
                          muted={restMuted}
                          onAdjust={adjustRestTimer}
                          onPauseResume={pauseResumeRestTimer}
                          onToggleMute={() => setRestMuted((m) => !m)}
                          onStop={stopRestTimer}
                        />
                      ) : null;

                      if (exerciseType === 'cardio') {
                        const distNum = parseFloat(set.distance);
                        const timeSec = parseTimeToSeconds(set.time);
                        return (
                          <div key={setIdx} className={`space-y-1.5 ${set.completed ? 'border-l-2 border-emerald-500 pl-1.5 -ml-1.5' : ''}`}>
                            <div className={`grid grid-cols-[2.25rem_1fr_4rem_2rem] gap-2 items-center ${set.completed ? 'opacity-60' : ''}`}>
                              <button
                                type="button"
                                onClick={() => toggleSetCompleted(exIdx, setIdx)}
                                className={`w-9 h-9 rounded-full flex items-center justify-center justify-self-center text-sm font-medium transition-colors ${set.completed ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                                title={set.completed ? 'Mark set incomplete' : 'Mark set complete'}
                              >
                                {set.completed ? <Check className="w-4 h-4" /> : setIdx + 1}
                              </button>
                              <NumberField
                                value={set.distance || ''}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.distance = v; })}
                                step={0.1}
                                placeholder="Dist"
                                ariaLabel={`Entry ${setIdx + 1} distance`}
                              />
                              <select
                                value={set.unit || 'miles'}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateExerciseSet(exIdx, setIdx, (s) => { s.unit = val; });
                                }}
                                className="h-11 px-1.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm min-w-0"
                                aria-label={`Entry ${setIdx + 1} unit`}
                              >
                                <option value="miles">mi</option>
                                <option value="km">km</option>
                                <option value="meters">m</option>
                              </select>
                              {exercise.sets.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                  className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                  title="Remove entry"
                                  aria-label={`Remove entry ${setIdx + 1}`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              ) : <span />}
                            </div>
                            <div className={`pl-11 flex items-center gap-2 flex-wrap ${set.completed ? 'opacity-60' : ''}`}>
                              <input
                                type="text"
                                placeholder="MM:SS"
                                value={set.time || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateExerciseSet(exIdx, setIdx, (s) => { s.time = val; });
                                }}
                                className="h-10 w-28 sm:w-32 px-2.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-center text-sm"
                                aria-label={`Entry ${setIdx + 1} time`}
                              />
                              {distNum > 0 && timeSec > 0 && (
                                <span className="text-xs text-cyan-400 bg-cyan-950/30 px-2 py-1 rounded">
                                  {calculatePace(timeSec, distNum)}/{paceUnitLabel(set.unit)}
                                </span>
                              )}
                            </div>
                            {inlineRestBar}
                          </div>
                        );
                      }

                      if (exerciseType === 'bodyweight') {
                        return (
                          <div key={setIdx} className={`space-y-0.5 ${set.completed ? 'border-l-2 border-emerald-500 pl-1.5 -ml-1.5' : ''}`}>
                            <div className={`grid grid-cols-[2.25rem_1fr_1fr_2rem] gap-2 items-center ${set.completed ? 'opacity-60' : ''}`}>
                              <button
                                type="button"
                                onClick={() => toggleSetCompleted(exIdx, setIdx)}
                                className={`w-9 h-9 rounded-full flex items-center justify-center justify-self-center text-sm font-medium transition-colors ${set.completed ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                                title={set.completed ? 'Mark set incomplete' : 'Mark set complete'}
                              >
                                {set.completed ? <Check className="w-4 h-4" /> : setIdx + 1}
                              </button>
                              <NumberField
                                value={set.reps || ''}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.reps = v; })}
                                step={1}
                                placeholder="Reps"
                                ariaLabel={`Set ${setIdx + 1} reps`}
                              />
                              <NumberField
                                value={set.holdTime || ''}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.holdTime = v; })}
                                step={5}
                                placeholder="Hold"
                                ariaLabel={`Set ${setIdx + 1} hold time in seconds`}
                              />
                              {exercise.sets.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                  className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                  title="Remove set"
                                  aria-label={`Remove set ${setIdx + 1}`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              ) : <span />}
                            </div>
                            <div className="grid grid-cols-[2.25rem_1fr_1fr_2rem] gap-2">
                              <span />
                              <span />
                              {warmupRpeControls}
                              <span />
                            </div>
                            {inlineRestBar}
                          </div>
                        );
                      }

                      if (exerciseType === 'tabata') {
                        const roundsNum = parseInt(set.rounds, 10);
                        const workSec = set.workSeconds === '' ? 0 : parseInt(set.workSeconds ?? '20', 10);
                        const restSec = set.restSeconds === '' ? 0 : parseInt(set.restSeconds ?? '10', 10);
                        const safeRest = Number.isFinite(restSec) ? restSec : 0;
                        const totalSeconds = Number.isFinite(roundsNum) && roundsNum > 0 && Number.isFinite(workSec) && workSec > 0
                          ? (roundsNum * (workSec + safeRest) - safeRest)
                          : null;
                        return (
                          <div key={setIdx} className={`space-y-1.5 p-2 rounded-lg bg-gray-750/50 border ${set.completed ? 'border-emerald-600/50' : 'border-gray-700'}`}>
                            <div className={`grid grid-cols-[2.25rem_1fr_2rem] gap-2 items-center ${set.completed ? 'opacity-60' : ''}`}>
                              <button
                                type="button"
                                onClick={() => toggleSetCompleted(exIdx, setIdx)}
                                className={`w-9 h-9 rounded-full flex items-center justify-center justify-self-center text-sm font-medium transition-colors ${set.completed ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                                title={set.completed ? 'Mark set incomplete' : 'Mark set complete'}
                              >
                                {set.completed ? <Check className="w-4 h-4" /> : setIdx + 1}
                              </button>
                              <NumberField
                                value={set.rounds || ''}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.rounds = v; })}
                                step={1}
                                placeholder="Rounds"
                                ariaLabel={`Set ${setIdx + 1} rounds`}
                              />
                              {exercise.sets.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                  className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                  title="Remove set"
                                  aria-label={`Remove set ${setIdx + 1}`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              ) : <span />}
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pl-11">
                              <NumberField
                                value={set.workSeconds ?? '20'}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.workSeconds = v; })}
                                step={5}
                                placeholder="Work(s)"
                                ariaLabel={`Set ${setIdx + 1} work seconds`}
                              />
                              <NumberField
                                value={set.restSeconds ?? '10'}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.restSeconds = v; })}
                                step={5}
                                placeholder="Rest(s)"
                                ariaLabel={`Set ${setIdx + 1} rest seconds`}
                              />
                              <NumberField
                                value={set.calories || ''}
                                onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.calories = v; })}
                                step={10}
                                placeholder="Cal"
                                ariaLabel={`Set ${setIdx + 1} calories`}
                              />
                            </div>
                            {totalSeconds != null && totalSeconds > 0 && (
                              <div className="pl-11">
                                <span className="text-xs text-orange-400 bg-orange-950/30 px-2 py-1 rounded" title="Total workout time">
                                  {Math.floor(totalSeconds / 60)}:{(totalSeconds % 60).toString().padStart(2, '0')} total
                                </span>
                              </div>
                            )}
                            {inlineRestBar}
                          </div>
                        );
                      }

                      const lookupKey = exercise.tmLink || exercise.name;
                      const tmData = lookupTrainingMax(lookupKey);
                      const tmBase = tmData?.trainingMax;
                      const wNum = parseFloat(set.weight);
                      const pctOfTM = (tmBase && wNum) ? (wNum / tmBase * 100).toFixed(1).replace(/\.0$/, '') : null;
                      const plates = plateCalcOpen[exIdx] && Number.isFinite(wNum) && wNum >= 45
                        ? calculateBarbellPlates(wNum)
                        : null;

                      return (
                        <div key={setIdx} className={`space-y-0.5 ${set.completed ? 'border-l-2 border-emerald-500 pl-1.5 -ml-1.5' : ''}`}>
                          <div className={`grid grid-cols-[2.25rem_1fr_1fr_2rem] gap-2 items-center ${set.completed ? 'opacity-60' : ''}`}>
                            <button
                              type="button"
                              onClick={() => toggleSetCompleted(exIdx, setIdx)}
                              className={`w-9 h-9 rounded-full flex items-center justify-center justify-self-center text-sm font-medium transition-colors ${set.completed ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                              title={set.completed ? 'Mark set incomplete' : 'Mark set complete'}
                            >
                              {set.completed ? <Check className="w-4 h-4" /> : setIdx + 1}
                            </button>
                            <NumberField
                              value={set.weight || ''}
                              onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => {
                                s.weight = v;
                                s.weightSource = 'manual';
                                delete s.tmPct;
                              })}
                              step={5}
                              placeholder="Weight"
                              ariaLabel={`Set ${setIdx + 1} weight`}
                            />
                            <NumberField
                              value={set.reps || ''}
                              onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.reps = v; })}
                              step={1}
                              placeholder="Reps"
                              ariaLabel={`Set ${setIdx + 1} reps`}
                            />
                            {exercise.sets.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                title="Remove set"
                                aria-label={`Remove set ${setIdx + 1}`}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            ) : <span />}
                          </div>
                          <div className="grid grid-cols-[2.25rem_1fr_1fr_2rem] gap-2">
                            <span />
                            <div className="flex items-center gap-2 text-xs">
                              {pctOfTM && (
                                <span className="text-purple-300" title={`${pctOfTM}% of TM (${tmBase} lb)`}>
                                  {pctOfTM}%TM
                                </span>
                              )}
                              {comparison === 'improved' && (
                                <span className="text-emerald-400" title="Improvement over previous session">↑ improved</span>
                              )}
                              {comparison === 'matched' && (
                                <span className="text-blue-400" title="Matched previous session">✓ matched</span>
                              )}
                            </div>
                            {warmupRpeControls}
                            <span />
                          </div>
                          {plates && (
                            <div
                              data-testid="plate-breakdown"
                              className="pl-11 flex items-center gap-1.5 text-[11px] text-gray-400"
                              title={`${plates.barWeight} lb bar`}
                            >
                              <span className="text-emerald-300 font-medium">
                                {plates.barOnly
                                  ? `${plates.barWeight} lb bar only`
                                  : plates.perSide.length > 0
                                    ? `${plates.perSide.join(' + ')} /side${plates.remainder > 0 ? ` (+${plates.remainder} micro)` : ''}`
                                    : `+${plates.remainder} micro /side`}
                              </span>
                              {!plates.barOnly && (
                                <span className="text-gray-500">({plates.barWeight} lb bar)</span>
                              )}
                            </div>
                          )}
                          {inlineRestBar}
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => {
                        updateExercise(exIdx, (ex) => {
                          const exerciseType = ex.type || 'strength';
                          const lastSet = ex.sets[ex.sets.length - 1];
                          const base = emptySetForType(exerciseType);
                          if (exerciseType === 'cardio') {
                            ex.sets.push({ ...base, unit: lastSet?.unit || base.unit });
                          } else if (exerciseType === 'tabata') {
                            ex.sets.push({
                              ...base,
                              workSeconds: lastSet?.workSeconds || base.workSeconds,
                              restSeconds: lastSet?.restSeconds || base.restSeconds,
                            });
                          } else if (exerciseType === 'strength') {
                            ex.sets.push({
                              ...base,
                              weight: lastSet?.weight || '',
                              reps: lastSet?.reps || parseTargetReps(ex.templateReps) || '',
                            });
                          } else {
                            ex.sets.push(base);
                          }
                        });
                      }}
                      className="w-full py-2.5 px-3 bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm rounded-lg transition-colors flex items-center justify-center gap-2"
                    >
                      <Plus className="w-4 h-4" />
                      Add {(exercise.type || 'strength') === 'cardio' ? 'Entry' : 'Set'}
                    </button>
                  </div>

                  <ExerciseSummary
                    exercise={exercise}
                    currentVolume={currentVolume}
                    volumeChange={volumeChange}
                  />

                  {exercise.notes || openNotesMap[exIdx] ? (
                    <textarea
                      placeholder="Notes"
                      autoFocus={!!openNotesMap[exIdx] && !exercise.notes}
                      value={exercise.notes || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        delete copiedNoteOriginRef.current[exIdx];
                        updateExercise(exIdx, (ex) => { ex.notes = val; });
                      }}
                      onBlur={() => {
                        if (!exercise.notes) {
                          setOpenNotesMap((prev) => {
                            if (!prev[exIdx]) return prev;
                            const next = { ...prev };
                            delete next[exIdx];
                            return next;
                          });
                        }
                      }}
                      className="w-full mt-3 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-sm text-gray-100"
                      rows={2}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setOpenNotesMap((prev) => ({ ...prev, [exIdx]: true }))}
                      className="mt-3 text-xs text-gray-500 hover:text-gray-300 transition-colors"
                    >
                      + Add note
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            const nextIdx = exercises.length;
            setExercises((prev) => [
              ...prev,
              {
                name: 'New Exercise',
                type: 'strength',
                technique: '',
                sets: [emptySetForType('strength'), emptySetForType('strength'), emptySetForType('strength')],
                notes: '',
              },
            ]);
            setExpandedExIdx(nextIdx);
          }}
          className="w-full py-3 px-4 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium flex items-center justify-center gap-2"
        >
          <Plus className="w-5 h-5" />
          Add Exercise
        </button>
      </div>

      {!restTimer && expandedExIdx != null && exercises[expandedExIdx] && (
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => startRestTimer(
              expandedExIdx,
              null,
              exercises[expandedExIdx].name,
              parseRestSeconds(exercises[expandedExIdx].templateRest) || restDuration
            )}
            className="flex items-center gap-2 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm rounded-lg transition-colors"
            title={`Start ${restDuration}s rest timer`}
          >
            <Timer className="w-4 h-4" />
            Start Rest ({restDuration}s)
          </button>
          <button
            type="button"
            onClick={() => adjustRestDuration(-15)}
            className="px-2 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
            title="Decrease default rest duration"
          >
            -15s
          </button>
          <button
            type="button"
            onClick={() => adjustRestDuration(15)}
            className="px-2 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
            title="Increase default rest duration"
          >
            +15s
          </button>
        </div>
      )}

      <div
        className={`sticky bottom-0 -mx-4 md:-mx-6 px-4 md:px-6 py-3 bg-gray-900/95 backdrop-blur border-t border-gray-700 flex ${
          showFooterRestTimer ? 'flex-col sm:flex-row sm:items-center gap-2 sm:gap-3' : 'items-center gap-3'
        }`}
        style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
      >
        <div className={showFooterRestTimer ? 'flex items-center justify-between gap-2 sm:contents' : 'contents'}>
          <div className="flex flex-col text-[10px] sm:text-xs text-gray-500 shrink-0 min-w-0 leading-tight">
            <span>
              {(() => {
                const totalSets = exercises.reduce((sum, ex) => sum + ex.sets.length, 0);
                const doneSets = exercises.reduce((sum, ex) => sum + ex.sets.filter((s) => s.completed).length, 0);
                return totalSets > 0 ? `${doneSets}/${totalSets} sets` : null;
              })()}
            </span>
            <DraftStatusLabel
              draftSaving={draftSaving}
              draftSavedAt={draftSavedAt}
              timeAgo={timeAgo}
            />
          </div>

          {showFooterRestTimer && (
            <div className="min-w-0">
              <RestTimerBar
                minimal
                endsAt={restTimer.endsAt}
                remainingMs={restTimer.remainingMs}
                running={restTimer.running}
                label={restTimer.exName}
                muted={restMuted}
                onAdjust={adjustRestTimer}
                onPauseResume={pauseResumeRestTimer}
                onToggleMute={() => setRestMuted((m) => !m)}
                onStop={stopRestTimer}
              />
            </div>
          )}
        </div>

        <div className="flex-1 w-full sm:w-auto flex flex-col gap-1.5">
          {isPlanningDay ? (
            <>
              <button
                type="button"
                onClick={handleSavePlan}
                disabled={!hasSaveableExercise}
                title={hasSaveableExercise ? "Save these planned exercises: doesn't count as a workout" : 'Add an exercise before saving'}
                className="w-full bg-purple-600 text-white py-3 rounded-lg font-medium hover:bg-purple-700 flex items-center justify-center gap-2 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed"
              >
                <Save className="w-5 h-5" />
                Save Plan
              </button>
              <button
                type="button"
                onClick={handleSaveWorkout}
                disabled={!hasSaveableExercise}
                title="Already did this today? Log it as a completed workout instead of a plan."
                className="text-xs text-gray-400 hover:text-gray-200 underline disabled:text-gray-600 disabled:no-underline disabled:cursor-not-allowed"
              >
                Log as completed workout
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSaveWorkout}
                disabled={!hasSaveableExercise}
                title={hasSaveableExercise ? 'Log this workout' : 'Add an exercise before saving'}
                className="w-full bg-emerald-600 text-white py-3 rounded-lg font-medium hover:bg-emerald-700 flex items-center justify-center gap-2 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed"
              >
                <Save className="w-5 h-5" />
                Save Workout
              </button>
              {!workoutLogs[currentLogKey] && (
                <button
                  type="button"
                  onClick={handleSavePlan}
                  disabled={!hasSaveableExercise}
                  title="Set this up as a plan for later, without logging a workout"
                  className="text-xs text-purple-400 hover:text-purple-300 underline disabled:text-gray-600 disabled:no-underline disabled:cursor-not-allowed"
                >
                  Save as plan
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default LogView;
