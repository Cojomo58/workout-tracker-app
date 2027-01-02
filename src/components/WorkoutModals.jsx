import React from 'react';
import { Dumbbell, TrendingUp } from 'lucide-react';
import { ModalHeader, AuthFeedback } from './SharedUI.jsx';
import { formatSecondsToTime } from '../prEngine.js';
import {
  DEFAULT_TM_PERCENT,
  deriveTrainingMax,
  estimate1RM,
  roundToNearest2_5,
  paceUnitLabel,
} from '../workoutPure.js';
import { STARTER_TEMPLATES } from '../starterTemplates.js';

const AUTH_INPUT_CLASS = 'w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm focus:outline-none focus:border-blue-500';
const AUTH_SUBMIT_CLASS = 'w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors';

export function ExitConfirmModal({
  isPlanningDay,
  onClose,
  onSavePlan,
  onLeaveKeepDraft,
  onDiscardDraft,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
      <div role="dialog" aria-modal="true" aria-label="Unsaved changes" className="bg-gray-800 rounded-lg border border-gray-700 p-6 max-w-sm w-full">
        <ModalHeader title="Unsaved changes" onClose={onClose} />
        <p className="text-sm text-gray-300 mb-5">
          {isPlanningDay
            ? "You've set up exercises for a day you haven't trained yet. Your draft is autosaved, so it's safe to leave: but Save Plan is what keeps these weights for when you get there. A plan doesn't count as a workout."
            : "You have edits that haven't been saved as a workout yet. Your draft is autosaved, so it's safe to leave: but Save Workout is what actually logs it for PRs and progress."}
        </p>
        <div className="flex flex-col gap-2">
          {isPlanningDay ? (
            <button
              type="button"
              onClick={onSavePlan}
              className="w-full py-2.5 px-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium"
            >
              Save Plan
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"
            >
              Stay and Save Workout
            </button>
          )}
          <button
            type="button"
            onClick={onLeaveKeepDraft}
            className="w-full py-2.5 px-4 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium"
            title="The draft stays saved: you can reopen this day to pick up where you left off"
          >
            Leave (keep draft)
          </button>
          <button
            type="button"
            onClick={onDiscardDraft}
            className="w-full py-2.5 px-4 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg font-medium"
          >
            Discard draft
          </button>
        </div>
      </div>
    </div>
  );
}

export function PRCelebrationModal({
  newPRs,
  trainingMaxes,
  prTMSaved,
  onSavePRAsTM,
  onContinue,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
      <div role="dialog" aria-modal="true" aria-label="New Personal Records" className="bg-gray-800 rounded-lg border-2 border-yellow-500 p-8 max-w-lg w-full">
        <div className="text-center mb-6">
          <div className="text-6xl mb-4" aria-hidden="true">🎉</div>
          <h2 className="text-3xl font-bold text-yellow-400 mb-2">
            New Personal Record{newPRs.length > 1 ? 's' : ''}!
          </h2>
          <p className="text-gray-300">
            You hit {newPRs.length} PR{newPRs.length > 1 ? 's' : ''} today!
          </p>
        </div>

        <div className="space-y-4 mb-6 max-h-96 overflow-y-auto">
          {newPRs.map((pr, idx) => (
            <div key={idx} className="bg-gray-900/50 border border-yellow-600/30 rounded-lg p-4">
              <h3 className="font-semibold text-yellow-400 mb-2">{pr.exerciseName}</h3>
              <div className="text-sm text-gray-300">
                {pr.type === 'maxWeight' && (
                  <>
                    <p className="font-medium">Heaviest Weight!</p>
                    <p className="text-gray-400">
                      {pr.value} lb × {pr.reps} reps
                      {pr.previous > 0 && ` (previous: ${pr.previous} lb)`}
                    </p>
                  </>
                )}
                {pr.type === 'maxVolume' && (
                  <>
                    <p className="font-medium">Highest Volume (Single Set)!</p>
                    <p className="text-gray-400">
                      {pr.value.toLocaleString()} lb ({pr.weight} lb × {pr.reps} reps)
                      {pr.previous > 0 && ` (previous: ${pr.previous.toLocaleString()} lb)`}
                    </p>
                  </>
                )}
                {pr.type === 'maxReps' && pr.weight != null && pr.weight > 0 && (
                  <>
                    <p className="font-medium">Most Reps at {Math.floor(pr.weight)} lb!</p>
                    <p className="text-gray-400">
                      {pr.value} reps
                      {pr.previous > 0 && ` (previous: ${pr.previous} reps)`}
                    </p>
                  </>
                )}
                {pr.type === 'estimated1RM' && (
                  <>
                    <p className="font-medium">New Estimated 1RM!</p>
                    <p className="text-gray-400">
                      {pr.value} lb (from {pr.weight} lb × {pr.reps} reps)
                      {pr.previous > 0 && ` (previous: ${pr.previous} lb)`}
                    </p>
                    {prTMSaved[idx] ? (
                      <p className="mt-2 text-xs text-purple-300">
                        ✓ Saved as Training Max ({trainingMaxes[pr.exerciseName]?.trainingMaxPercent || DEFAULT_TM_PERCENT}%)
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSavePRAsTM(pr, idx)}
                        className="mt-2 text-xs text-purple-400 hover:text-purple-300 underline"
                      >
                        Use as Training Max
                      </button>
                    )}
                  </>
                )}
                {pr.type === 'maxDistance' && (
                  <>
                    <p className="font-medium">Longest Distance!</p>
                    <p className="text-gray-400">
                      {pr.value} {paceUnitLabel(pr.unit)} in {pr.time}
                      {pr.previous > 0 && ` (previous: ${pr.previous} ${paceUnitLabel(pr.previousUnit || pr.unit)})`}
                    </p>
                  </>
                )}
                {pr.type === 'fastestPace' && (
                  <>
                    <p className="font-medium">Fastest Pace!</p>
                    <p className="text-gray-400">
                      {pr.displayValue}/{paceUnitLabel(pr.unit)} for {pr.distance} {paceUnitLabel(pr.unit)}
                      {pr.previous !== Infinity && pr.previous > 0 && ` (previous: ${formatSecondsToTime(Math.round(pr.previous))}/${paceUnitLabel(pr.previousUnit || pr.unit)})`}
                    </p>
                  </>
                )}
                {pr.type === 'longestDuration' && (
                  <>
                    <p className="font-medium">Longest Duration!</p>
                    <p className="text-gray-400">
                      {pr.displayValue} for {pr.distance} {paceUnitLabel(pr.unit)}
                      {pr.previous > 0 && ` (previous: ${formatSecondsToTime(pr.previous)})`}
                    </p>
                  </>
                )}
                {pr.type === 'maxReps' && (pr.weight == null || pr.weight === 0) && (
                  <>
                    <p className="font-medium">Most Reps!</p>
                    <p className="text-gray-400">
                      {pr.value} reps
                      {pr.previous > 0 && ` (previous: ${pr.previous} reps)`}
                    </p>
                  </>
                )}
                {pr.type === 'longestHold' && (
                  <>
                    <p className="font-medium">Longest Hold!</p>
                    <p className="text-gray-400">
                      {pr.value}s
                      {pr.previous > 0 && ` (previous: ${pr.previous}s)`}
                    </p>
                  </>
                )}
                {pr.type === 'mostRounds' && (
                  <>
                    <p className="font-medium">Most Rounds!</p>
                    <p className="text-gray-400">
                      {pr.value} rounds @ {pr.workSeconds}s/{pr.restSeconds}s
                      {pr.previous > 0 && ` (previous: ${pr.previous} rounds)`}
                    </p>
                  </>
                )}
                {pr.type === 'mostSets' && (
                  <>
                    <p className="font-medium">Most Tabata Sets!</p>
                    <p className="text-gray-400">
                      {pr.value} sets in one session
                      {pr.previous > 0 && ` (previous: ${pr.previous} sets)`}
                    </p>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onContinue}
          className="w-full bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold py-3 rounded-lg transition-colors"
        >
          Awesome! Continue
        </button>
      </div>
    </div>
  );
}

export function TMSuggestionsModal({
  tmSuggestions,
  tmSuggestSelected,
  setTmSuggestSelected,
  onSkip,
  onApply,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
      <div role="dialog" aria-modal="true" aria-label="Update Training Maxes" className="bg-gray-800 rounded-lg border-2 border-purple-500 p-6 max-w-lg w-full">
        <div className="text-center mb-5">
          <Dumbbell className="w-10 h-10 text-purple-400 mx-auto mb-2" />
          <h2 className="text-2xl font-bold text-purple-300 mb-1">Update Training Maxes?</h2>
          <p className="text-gray-400 text-sm">
            Based on today's lifts. Uncheck any you don't want to change.
          </p>
        </div>

        <div className="space-y-2 mb-6 max-h-96 overflow-y-auto">
          {tmSuggestions.map((s, idx) => (
            <label
              key={idx}
              className="flex items-start gap-3 p-3 bg-gray-900/50 border border-purple-700/30 rounded-lg cursor-pointer hover:bg-gray-900"
            >
              <input
                type="checkbox"
                checked={!!tmSuggestSelected[idx]}
                onChange={(e) => setTmSuggestSelected((prev) => ({ ...prev, [idx]: e.target.checked }))}
                className="mt-1 w-4 h-4 accent-purple-500"
              />
              <div className="flex-1">
                <p className="font-medium text-gray-100 text-sm">
                  {s.targetKey}
                  {s.isNew
                    ? <span className="ml-2 text-xs px-1.5 py-0.5 bg-emerald-900/50 text-emerald-400 rounded">New</span>
                    : <span className="ml-2 text-xs px-1.5 py-0.5 bg-blue-900/50 text-blue-400 rounded">Update</span>}
                </p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {s.isNew
                    ? <>Set 1RM to <span className="text-purple-300 font-medium">{s.suggestedTrue1RM} lb</span> · TM {deriveTrainingMax(s.suggestedTrue1RM, s.pct)} lb ({s.pct}%)</>
                    : <>1RM <span className="text-gray-500">{s.currentTrue1RM} lb</span> → <span className="text-purple-300 font-medium">{s.suggestedTrue1RM} lb</span> · TM {deriveTrainingMax(s.suggestedTrue1RM, s.pct)} lb ({s.pct}%)</>}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  from {s.weight} lb × {s.reps} reps
                  {s.matchedByName && <span className="text-amber-400"> · logged as "{s.exerciseName}"</span>}
                </p>
              </div>
            </label>
          ))}
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onSkip}
            className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium py-3 rounded-lg transition-colors"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={onApply}
            className="flex-1 bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 rounded-lg transition-colors"
          >
            Apply Selected
          </button>
        </div>
      </div>
    </div>
  );
}

export function CycleRolloverModal({
  rolloverSuggestions,
  rolloverSelected,
  setRolloverSelected,
  rolloverEdits,
  setRolloverEdits,
  rolloverUntrained,
  onSkip,
  onApply,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 md:p-6">
      <div role="dialog" aria-modal="true" aria-label="Roll Training Maxes Forward" className="bg-gray-800 rounded-lg border-2 border-purple-500 p-5 md:p-6 max-w-lg w-full max-h-[90vh] flex flex-col">
        <div className="text-center mb-4">
          <TrendingUp className="w-10 h-10 text-purple-400 mx-auto mb-2" />
          <h2 className="text-2xl font-bold text-purple-300 mb-1">Roll Training Maxes Forward</h2>
          <p className="text-gray-400 text-sm">
            Every percentage in the next cycle is calculated from these. Beat a lift and its TM
            follows the new 1RM; train it without a PR and it still moves by the standard increment.
          </p>
        </div>

        <div className="space-y-2 mb-4 overflow-y-auto flex-1">
          {rolloverSuggestions.map((r, idx) => {
            const raw = rolloverEdits[idx];
            const editedTM = raw !== undefined && raw !== '' ? parseFloat(raw) : NaN;
            const shownTM = Number.isNaN(editedTM) ? r.newTrainingMax : editedTM;
            const delta = r.currentTrainingMax !== null
              ? Math.round((shownTM - r.currentTrainingMax) * 10) / 10
              : null;
            const leaveAlone = !!rolloverSelected[idx];
            return (
              <div
                key={r.targetKey}
                className={`flex items-start gap-3 p-3 rounded-lg border ${leaveAlone ? 'bg-gray-900/20 border-gray-700/50 opacity-60' : 'bg-gray-900/50 border-purple-700/30'}`}
              >
                <input
                  type="checkbox"
                  checked={leaveAlone}
                  onChange={(e) => setRolloverSelected((prev) => ({ ...prev, [idx]: e.target.checked }))}
                  className="mt-1 w-4 h-4 accent-purple-500 shrink-0"
                  title={leaveAlone ? 'Leave this training max alone' : 'Roll this training max forward'}
                  data-testid={`rollover-leave-alone-${idx}`}
                />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-100 text-sm flex items-center gap-2 flex-wrap">
                    <span className="truncate">{r.targetKey}</span>
                    {r.reason === 'pr' && <span className="text-xs px-1.5 py-0.5 bg-yellow-900/50 text-yellow-400 rounded shrink-0">New PR</span>}
                    {r.reason === 'new' && <span className="text-xs px-1.5 py-0.5 bg-emerald-900/50 text-emerald-400 rounded shrink-0">New TM</span>}
                    {r.reason === 'increment' && <span className="text-xs px-1.5 py-0.5 bg-blue-900/50 text-blue-400 rounded shrink-0">+{r.increment} lb</span>}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {r.currentTrainingMax !== null
                      ? <>TM <span className="text-gray-500">{r.currentTrainingMax} lb</span> &rarr; <span className="text-purple-300 font-medium">{shownTM} lb</span></>
                      : <>TM <span className="text-purple-300 font-medium">{shownTM} lb</span> &middot; {r.pct}% of {r.newTrue1RM} lb</>}
                    {delta !== null && delta !== 0 && (
                      <span className={delta > 0 ? 'text-emerald-400' : 'text-red-400'}> ({delta > 0 ? '+' : ''}{delta} lb)</span>
                    )}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {r.reason === 'increment'
                      ? <>no new 1RM this cycle &middot; standard +{r.increment} lb</>
                      : <>best set {r.weight} lb &times; {r.reps} &rarr; 1RM {r.bestE1RM} lb</>}
                    {r.matchedByName && <span className="text-amber-400"> &middot; logged as "{r.exerciseName}"</span>}
                  </p>
                  {r.previewLoads?.length > 0 && (
                    <p className="text-xs text-purple-300/90 mt-1" title="Rounded working weights at template percentages with the new TM">
                      {r.previewLoads.slice(0, 4).map((p, i) => (
                        <span key={i}>
                          {i > 0 ? ' · ' : ''}
                          {p.week === 'base' ? 'Base' : `Wk ${p.week}`} {p.pct}% → {roundToNearest2_5(
                            (Number.isNaN(editedTM) ? shownTM : editedTM) * p.pct / 100
                          )} lb
                        </span>
                      ))}
                      {r.previewLoads.length > 4 && <span className="text-gray-500"> · +{r.previewLoads.length - 4} more</span>}
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <label className="block text-[10px] text-gray-500 mb-0.5">New TM</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="2.5"
                    value={raw !== undefined ? raw : r.newTrainingMax}
                    onChange={(e) => setRolloverEdits((prev) => ({ ...prev, [idx]: e.target.value }))}
                    className="w-20 px-2 py-1 bg-gray-700 border border-gray-600 rounded text-gray-100 text-sm text-right"
                    title="Override the training max for this exercise"
                  />
                </div>
              </div>
            );
          })}
        </div>

        {rolloverUntrained > 0 && (
          <p className="text-xs text-gray-500 mb-4">
            {rolloverUntrained} training max{rolloverUntrained === 1 ? '' : 'es'} left unchanged: nothing logged this cycle.
          </p>
        )}

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onSkip}
            className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium py-3 rounded-lg transition-colors"
            title="Start the new cycle without changing any training max"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={onApply}
            className="flex-1 bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 rounded-lg transition-colors"
          >
            Apply &amp; Start Cycle
          </button>
        </div>
      </div>
    </div>
  );
}

export function TrainingMaxModal({
  tmModalIsNew,
  tmModalExercise,
  setTmModalExercise,
  tmModalCalcWeight,
  setTmModalCalcWeight,
  tmModalCalcReps,
  setTmModalCalcReps,
  tmModalTrueRM,
  setTmModalTrueRM,
  tmModalPercent,
  setTmModalPercent,
  getAllExerciseNames,
  personalRecords,
  onSave,
  onClose,
}) {
  const calcE1RM = estimate1RM(tmModalCalcWeight, tmModalCalcReps);
  const repsNum = parseInt(tmModalCalcReps, 10);
  const trueRMNum = parseFloat(tmModalTrueRM);
  const pct = parseFloat(tmModalPercent);
  const pctValid = Number.isFinite(pct) && pct > 0 && pct <= 100;
  const trueRMValid = Number.isFinite(trueRMNum) && trueRMNum > 0;

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4">
      <div role="dialog" aria-modal="true" aria-label="Training Max" className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-md w-full">
        <ModalHeader
          title={<span className="flex items-center gap-2"><Dumbbell className="w-5 h-5 text-purple-400" />{tmModalIsNew ? 'Add Training Max' : 'Edit Training Max'}</span>}
          onClose={onClose}
        />
        <div className="mb-4">
          <label className="text-xs text-gray-400 block mb-1">Exercise Name</label>
          {tmModalIsNew ? (
            <div className="relative">
              <input
                type="text"
                placeholder="e.g. Incline Bench Press"
                value={tmModalExercise}
                onChange={(e) => setTmModalExercise(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
              />
              {tmModalExercise.length >= 1 && (() => {
                const matches = getAllExerciseNames
                  .filter((n) => n.toLowerCase().includes(tmModalExercise.toLowerCase()) && n !== tmModalExercise)
                  .slice(0, 6);
                if (matches.length === 0) return null;
                return (
                  <div className="absolute z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {matches.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setTmModalExercise(n);
                          if (personalRecords[n]?.estimated1RM && !tmModalTrueRM) {
                            setTmModalTrueRM(String(personalRecords[n].estimated1RM.value));
                          }
                        }}
                        className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 flex items-center justify-between"
                      >
                        <span>{n}</span>
                        {personalRecords[n]?.estimated1RM && (
                          <span className="text-xs text-purple-400">Est. 1RM: {personalRecords[n].estimated1RM.value} lb</span>
                        )}
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="px-3 py-2 bg-gray-700/50 border border-gray-700 rounded-lg text-gray-200 font-medium">
              {tmModalExercise}
            </div>
          )}
        </div>

        <div className="bg-gray-900/50 rounded-lg p-4 mb-4 border border-gray-700">
          <p className="text-xs text-gray-400 uppercase tracking-wide mb-3">Calculate from a recent set</p>
          <div className="flex gap-3 items-end">
            <div className="flex-1">
              <label className="text-xs text-gray-500 block mb-1">Weight (lb)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="185"
                value={tmModalCalcWeight}
                onChange={(e) => setTmModalCalcWeight(e.target.value)}
                className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
              />
            </div>
            <div className="flex-1">
              <label className="text-xs text-gray-500 block mb-1">Reps</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="5"
                value={tmModalCalcReps}
                onChange={(e) => setTmModalCalcReps(e.target.value)}
                className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
              />
            </div>
            <div className="text-right">
              {tmModalCalcWeight && tmModalCalcReps && repsNum > 0 && (
                <div className={`text-sm font-semibold mb-1 ${calcE1RM > 0 ? 'text-purple-300' : 'text-amber-400 text-xs'}`}>
                  {calcE1RM > 0 ? `${calcE1RM} lb` : '1-12 reps only'}
                </div>
              )}
              <button
                type="button"
                disabled={calcE1RM <= 0}
                onClick={() => setTmModalTrueRM(String(calcE1RM))}
                className="text-xs px-3 py-2 bg-purple-700/40 hover:bg-purple-700/60 disabled:opacity-40 disabled:cursor-not-allowed text-purple-300 rounded-lg border border-purple-700/50 whitespace-nowrap"
              >
                Use as 1RM
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3 mb-5">
          <div>
            <label className="text-xs text-gray-400 block mb-1">True 1RM (lb)</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="225"
              value={tmModalTrueRM}
              onChange={(e) => setTmModalTrueRM(e.target.value)}
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400 block mb-1">Training Max % <span className="text-gray-500">(typically 85-90%)</span></label>
            <input
              type="number"
              min="70"
              max="100"
              value={tmModalPercent}
              onChange={(e) => setTmModalPercent(e.target.value)}
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
            />
          </div>
          {trueRMValid && pctValid && (
            <div className="bg-purple-900/20 border border-purple-700/40 rounded-lg p-3 text-center">
              <p className="text-xs text-gray-400 mb-1">Training Max</p>
              <p className="text-2xl font-bold text-purple-300">
                {deriveTrainingMax(tmModalTrueRM, tmModalPercent)} lb
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {tmModalPercent}% of {tmModalTrueRM} lb
              </p>
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!tmModalExercise.trim() || !trueRMValid || !pctValid}
            onClick={onSave}
            className="flex-1 px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium"
          >
            Save Training Max
          </button>
        </div>
      </div>
    </div>
  );
}

export function AuthModal({
  authMode,
  setAuthMode,
  authEmail,
  setAuthEmail,
  authPassword,
  setAuthPassword,
  authError,
  setAuthError,
  authNotice,
  setAuthNotice,
  userEmail,
  signupAllowed,
  onSubmit,
  onClose,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-label="Authentication" className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-sm w-full">
        <ModalHeader
          title={
            authMode === 'signup' ? 'Create Account'
            : authMode === 'reset' ? 'Reset Password'
            : authMode === 'recovery' ? 'Set a New Password'
            : 'Sign In'
          }
          onClose={onClose}
        />
        <p className="text-sm text-gray-400 mb-4">
          {authMode === 'signup' && 'Create an account to sync your workouts across devices.'}
          {authMode === 'reset' && 'Enter your email and we will send you a link to reset your password.'}
          {authMode === 'recovery' && 'Choose a new password for this account.'}
          {authMode === 'login' && 'Sign in to sync your workouts across devices.'}
        </p>

        {authMode === 'login' && (
          <form id="auth-login-form" name="login" method="post" autoComplete="on" onSubmit={onSubmit} className="space-y-3">
            <div>
              <label htmlFor="auth-email" className="block text-xs text-gray-400 mb-1">Email</label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                required
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="auth-password" className="block text-xs text-gray-400 mb-1">Password</label>
              <input
                id="auth-password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Password (min 6 chars)"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                required
                minLength={6}
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <div className="text-right">
              <button
                type="button"
                onClick={() => { setAuthMode('reset'); setAuthError(''); setAuthNotice(''); }}
                className="text-sm text-blue-400 hover:underline"
              >
                Forgot password?
              </button>
            </div>
            <AuthFeedback error={authError} notice={authNotice} />
            <button type="submit" className={AUTH_SUBMIT_CLASS}>Sign In</button>
          </form>
        )}

        {authMode === 'signup' && (
          <form id="auth-signup-form" name="signup" method="post" autoComplete="on" onSubmit={onSubmit} className="space-y-3">
            <div>
              <label htmlFor="auth-signup-email" className="block text-xs text-gray-400 mb-1">Email</label>
              <input
                id="auth-signup-email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                required
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="auth-signup-password" className="block text-xs text-gray-400 mb-1">Password</label>
              <input
                id="auth-signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                placeholder="Password (min 6 chars)"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                required
                minLength={6}
                passwordrules="minlength: 6;"
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <AuthFeedback error={authError} notice={authNotice} />
            <button type="submit" className={AUTH_SUBMIT_CLASS}>Sign Up</button>
          </form>
        )}

        {authMode === 'reset' && (
          <form id="auth-reset-form" name="reset-password" method="post" autoComplete="on" onSubmit={onSubmit} className="space-y-3">
            <div>
              <label htmlFor="auth-reset-email" className="block text-xs text-gray-400 mb-1">Email</label>
              <input
                id="auth-reset-email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                required
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <AuthFeedback error={authError} notice={authNotice} />
            <button type="submit" className={AUTH_SUBMIT_CLASS}>Send reset link</button>
          </form>
        )}

        {authMode === 'recovery' && (
          <form id="auth-recovery-form" name="new-password" method="post" autoComplete="on" onSubmit={onSubmit} className="space-y-3">
            <input
              id="auth-recovery-username"
              name="username"
              type="email"
              autoComplete="username"
              value={userEmail || authEmail}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              style={{ display: 'none' }}
            />
            <div>
              <label htmlFor="auth-recovery-password" className="block text-xs text-gray-400 mb-1">New password</label>
              <input
                id="auth-recovery-password"
                name="password"
                type="password"
                autoComplete="new-password"
                placeholder="New password (min 6 chars)"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                required
                minLength={6}
                passwordrules="minlength: 6;"
                className={AUTH_INPUT_CLASS}
              />
            </div>
            <AuthFeedback error={authError} notice={authNotice} />
            <button type="submit" className={AUTH_SUBMIT_CLASS}>Update password</button>
          </form>
        )}

        {(authMode !== 'login' || signupAllowed) && (
          <p className="text-center text-sm text-gray-400 mt-3">
            {authMode === 'login' && signupAllowed && (
              <>No account?{' '}
                <button type="button" onClick={() => { setAuthMode('signup'); setAuthError(''); setAuthNotice(''); }}
                  className="text-blue-400 hover:underline">Sign up</button>
              </>
            )}
            {authMode === 'signup' && (
              <>Have an account?{' '}
                <button type="button" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice(''); }}
                  className="text-blue-400 hover:underline">Sign in</button>
              </>
            )}
            {(authMode === 'reset' || authMode === 'recovery') && (
              <button type="button" onClick={() => { setAuthMode('login'); setAuthError(''); setAuthNotice(''); }}
                className="text-blue-400 hover:underline">Back to sign in</button>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

export function ImportReviewModal({ importReview, onCancel, onConfirm }) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[55] p-4" data-testid="import-review">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-review-title"
        className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto"
      >
        <ModalHeader title={<span id="import-review-title">Import backup</span>} onClose={onCancel} />
        <p className="text-sm text-gray-400 mb-4">
          This replaces your current data with the file below. A backup of what you have now is saved first.
        </p>
        <p className="text-xs text-gray-500 mb-3 break-all">{importReview.fileName}</p>
        <ul className="text-sm text-gray-100 space-y-1 mb-5 list-disc pl-5">
          {importReview.counts.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="flex gap-2 justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg text-sm"
            data-testid="import-cancel"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-medium"
            data-testid="import-confirm"
          >
            Import backup
          </button>
        </div>
      </div>
    </div>
  );
}

export function OnboardingModal({
  onSelectPreset,
  onBuildOwn,
  onImportBackup,
  onClose,
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-label="Welcome to Workout Tracker" className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto">
        <ModalHeader
          title={<span className="flex items-center gap-2"><Dumbbell className="w-5 h-5 text-emerald-400" />Welcome to Workout Tracker</span>}
          onClose={onClose}
        />
        <p className="text-sm text-gray-400 mb-5">
          Let's set up your training template. You can always change this later in the Template tab.
        </p>

        <div className="space-y-3 mb-4">
          {STARTER_TEMPLATES.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className="w-full text-left p-4 bg-gray-900/50 hover:bg-gray-700 border border-gray-700 rounded-lg transition-colors"
            >
              <p className="font-medium text-gray-100">{preset.label}</p>
              <p className="text-xs text-gray-400 mt-1">{preset.description}</p>
            </button>
          ))}

          <button
            type="button"
            onClick={onBuildOwn}
            className="w-full text-left p-4 bg-gray-900/50 hover:bg-gray-700 border border-gray-700 rounded-lg transition-colors"
          >
            <p className="font-medium text-gray-100">Build my own</p>
            <p className="text-xs text-gray-400 mt-1">Start blank and add your own days and exercises</p>
          </button>

          <label className="flex items-center justify-between p-4 bg-gray-900/50 hover:bg-gray-700 border border-gray-700 rounded-lg transition-colors cursor-pointer">
            <div>
              <p className="font-medium text-gray-100">Import a backup</p>
              <p className="text-xs text-gray-400 mt-1">Restore from a previously exported JSON file</p>
            </div>
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={onImportBackup}
            />
          </label>
        </div>

        <p className="text-xs text-gray-500 text-center">
          You can skip this and set things up later from the Template tab.
        </p>
      </div>
    </div>
  );
}
