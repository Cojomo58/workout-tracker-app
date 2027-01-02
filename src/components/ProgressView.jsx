import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  X,
  Trophy,
  ChevronDown,
  Dumbbell,
  Plus,
  Edit3,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { DEFAULT_TM_PERCENT, performedSets, paceUnitLabel, trainingMaxCycleGroupKey } from '../workoutPure.js';
import {
  formatSecondsToTime,
  formatLocalDate,
  parseTimeToSeconds,
  calculatePace,
  calculateVolume,
  getAllExerciseHistoryFromLogs,
  getExerciseProgressionDataFromLogs,
  getTotalVolumeForBlock,
  getSessionsInLastNDays,
  getBlockWeeklyVolume,
} from '../prEngine.js';
import { ExerciseTypeBadge } from './SharedUI.jsx';

export default function ProgressView({
  workoutLogs,
  currentBlock,
  currentWeek,
  topExerciseNames,
  getAllExerciseNames,
  fuse,
  exerciseSearchTerm,
  setExerciseSearchTerm,
  selectedExerciseHistory,
  setSelectedExerciseHistory,
  chartType,
  setChartType,
  personalRecords,
  trainingMaxes,
  trainingMaxByCycle,
  tmSectionOpen,
  setTmSectionOpen,
  tmFilter,
  setTmFilter,
  onOpenTMModal,
  manageExOpen,
  setManageExOpen,
  onRecalculatePRs,
  duplicateClusters,
  mergeKeeper,
  setMergeKeeper,
  onMergeExercises,
  exFilter,
  setExFilter,
  exRenameTarget,
  setExRenameTarget,
  exRenameValue,
  setExRenameValue,
  onRenameExercise,
  onDeleteExercise,
  onRenameTrainingMax,
  onDeleteTrainingMax,
}) {
  const [tmRenameTarget, setTmRenameTarget] = useState(null);
  const [tmRenameValue, setTmRenameValue] = useState('');
  const workoutsInBlock = useMemo(
    () => Object.keys(workoutLogs).filter((k) => k.startsWith(`block${currentBlock}-`)).length,
    [workoutLogs, currentBlock]
  );

  const totalVolumeForBlock = useMemo(
    () => Math.round(getTotalVolumeForBlock(workoutLogs, currentBlock)),
    [workoutLogs, currentBlock]
  );

  const sessionsLast7Days = useMemo(
    () => getSessionsInLastNDays(workoutLogs, 7),
    [workoutLogs]
  );

  const weeklyVolume = useMemo(
    () => getBlockWeeklyVolume(workoutLogs, currentBlock),
    [workoutLogs, currentBlock]
  );

  // Use Fuse.js fuzzy search (previously instantiated but unused in Progress view)
  // combined with safe substring matches so both exact and approximate queries work.
  const searchMatches = useMemo(() => {
    const q = exerciseSearchTerm.trim();
    if (!q) return [];
    const seen = new Set();
    const out = [];
    const qLower = q.toLowerCase();

    getAllExerciseNames.forEach((name) => {
      if (name.toLowerCase().includes(qLower) && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    });

    if (fuse && q.length >= 2) {
      fuse.search(q).forEach((result) => {
        if (!seen.has(result.item)) {
          seen.add(result.item);
          out.push(result.item);
        }
      });
    }

    return out.map((exerciseName) => {
      const hist = getAllExerciseHistoryFromLogs(workoutLogs, exerciseName);
      const isStrength = hist.length > 0 && (hist[0].type || 'strength') === 'strength';
      const e1rmSeries = isStrength ? getExerciseProgressionDataFromLogs(workoutLogs, exerciseName, 'e1rm') : [];
      return {
        name: exerciseName,
        sessionCount: hist.length,
        e1rmStart: e1rmSeries.length >= 2 ? e1rmSeries[0].value : null,
        e1rmEnd: e1rmSeries.length >= 2 ? e1rmSeries[e1rmSeries.length - 1].value : null,
      };
    });
  }, [exerciseSearchTerm, getAllExerciseNames, fuse, workoutLogs]);

  const selectedHistory = useMemo(
    () => (selectedExerciseHistory ? getAllExerciseHistoryFromLogs(workoutLogs, selectedExerciseHistory) : []),
    [workoutLogs, selectedExerciseHistory]
  );

  const selectedType = selectedHistory.length > 0 ? (selectedHistory[0].type || 'strength') : 'strength';

  const chartData = useMemo(
    () => (selectedExerciseHistory ? getExerciseProgressionDataFromLogs(workoutLogs, selectedExerciseHistory, chartType) : []),
    [workoutLogs, selectedExerciseHistory, chartType]
  );

  const volumeSummary = useMemo(() => {
    if (selectedType !== 'strength' || selectedHistory.length === 0) {
      return { firstVol: null, bestVol: null, volGrowth: null };
    }
    const strengthVolumes = selectedHistory.map((e) => calculateVolume(performedSets(e))).filter((v) => v > 0);
    if (strengthVolumes.length === 0) {
      return { firstVol: null, bestVol: null, volGrowth: null };
    }
    const firstVol = strengthVolumes[strengthVolumes.length - 1];
    const bestVol = Math.max(...strengthVolumes);
    const volGrowth = firstVol > 0 ? Math.round(((bestVol - firstVol) / firstVol) * 100) : null;
    return { firstVol, bestVol, volGrowth };
  }, [selectedHistory, selectedType]);

  const selectedPRs = selectedExerciseHistory ? personalRecords[selectedExerciseHistory] : null;

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold text-gray-100">Progress Tracker</h2>

      <div className="bg-gray-800 p-4 md:p-6 rounded-lg border border-gray-700">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
          <div className="p-4 bg-emerald-950/30 border border-emerald-900/50 rounded-lg">
            <p className="text-sm text-gray-400">Workouts (Block)</p>
            <p className="text-2xl md:text-3xl font-bold text-emerald-400">{workoutsInBlock}</p>
          </div>
          <div className="p-4 bg-blue-950/30 border border-blue-900/50 rounded-lg">
            <p className="text-sm text-gray-400">Current Week</p>
            <p className="text-2xl md:text-3xl font-bold text-blue-400">{currentWeek}</p>
          </div>
          <div className="p-4 bg-purple-950/30 border border-purple-900/50 rounded-lg">
            <p className="text-sm text-gray-400">Volume (Block)</p>
            <p className="text-2xl md:text-3xl font-bold text-purple-400">{totalVolumeForBlock.toLocaleString()}</p>
          </div>
          <div className="p-4 bg-amber-950/30 border border-amber-900/50 rounded-lg">
            <p className="text-sm text-gray-400">Sessions (7d)</p>
            <p className="text-2xl md:text-3xl font-bold text-amber-400">{sessionsLast7Days}</p>
          </div>
        </div>
      </div>

      {/* Exercise Trend */}
      <div className="bg-gray-800 p-4 md:p-6 rounded-lg border border-gray-700">
        <h3 className="font-semibold text-gray-100 mb-3 flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-emerald-400" />
          Exercise Trend
        </h3>

        {Object.keys(workoutLogs).length === 0 ? (
          <p className="text-gray-400 text-sm">Log a few workouts to see trends here.</p>
        ) : (
          <>
            {topExerciseNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {topExerciseNames.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSelectedExerciseHistory(name)}
                    className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                      selectedExerciseHistory === name
                        ? 'bg-emerald-600/30 border-emerald-500 text-emerald-200'
                        : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              placeholder="Search for another exercise..."
              aria-label="Search for another exercise"
              value={exerciseSearchTerm}
              onChange={(e) => setExerciseSearchTerm(e.target.value)}
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 mb-1 placeholder-gray-500 text-sm"
            />
            {exerciseSearchTerm.trim() && (
              searchMatches.length > 0 ? (
                <div className="space-y-2 max-h-96 overflow-y-auto mt-2">
                  {searchMatches.map((match) => (
                    <button
                      key={match.name}
                      type="button"
                      onClick={() => {
                        setSelectedExerciseHistory(match.name);
                        setExerciseSearchTerm('');
                      }}
                      className="w-full text-left p-3 bg-gray-700 hover:bg-gray-600 rounded-lg border border-gray-600 transition-colors"
                    >
                      <p className="font-medium text-gray-100">{match.name}</p>
                      <p className="text-xs text-gray-400 mt-1">
                        {match.sessionCount} session{match.sessionCount !== 1 ? 's' : ''}
                        {match.e1rmStart !== null && match.e1rmEnd !== null && (
                          <> · e1RM {match.e1rmStart} → <span className="text-emerald-400">{match.e1rmEnd}</span></>
                        )}
                      </p>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-gray-400 text-sm mt-2">No exercises found matching "{exerciseSearchTerm}"</p>
              )
            )}
          </>
        )}

        {selectedExerciseHistory && (
          <div className="mt-4 pt-4 border-t border-gray-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-100">{selectedExerciseHistory} History</h3>
              <button
                type="button"
                onClick={() => setSelectedExerciseHistory(null)}
                aria-label="Close exercise history"
                className="p-1 hover:bg-gray-700 rounded text-gray-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedType === 'bodyweight' && (
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setChartType('reps')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'reps' ? 'bg-violet-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Reps
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('holdTime')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'holdTime' ? 'bg-violet-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Hold Time
                </button>
              </div>
            )}

            {selectedType === 'cardio' && (
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setChartType('distance')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'distance' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Distance
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('pace')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'pace' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Pace
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('duration')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'duration' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Duration
                </button>
              </div>
            )}

            {selectedType === 'tabata' && (
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setChartType('rounds')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'rounds' ? 'bg-orange-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Rounds
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('sets')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'sets' ? 'bg-orange-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Sets
                </button>
              </div>
            )}

            {selectedType === 'strength' && (
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setChartType('e1rm')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'e1rm' ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                  title="Estimated one-rep max (Epley formula) from the best set of each session"
                >
                  e1RM
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('weight')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'weight' ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Top Set
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('volume')}
                  className={`px-3 py-1 rounded-lg text-sm transition-colors ${chartType === 'volume' ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                >
                  Volume
                </button>
              </div>
            )}

            {selectedPRs && (
              <div className="mb-4 p-4 bg-gradient-to-r from-yellow-900/30 to-amber-900/30 rounded-lg border border-yellow-600/50">
                <div className="flex items-center gap-2 mb-3">
                  <Trophy className="w-5 h-5 text-yellow-400" />
                  <h4 className="font-semibold text-yellow-300">Personal Records</h4>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {selectedPRs.maxDistance && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Max Distance</div>
                      <div className="text-lg font-bold text-blue-400">
                        {selectedPRs.maxDistance.value} {paceUnitLabel(selectedPRs.maxDistance.unit)}
                      </div>
                      <div className="text-xs text-gray-500">{selectedPRs.maxDistance.date}</div>
                    </div>
                  )}
                  {selectedPRs.fastestPace && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Fastest Pace</div>
                      <div className="text-lg font-bold text-cyan-400">
                        {selectedPRs.fastestPace.displayValue}/{paceUnitLabel(selectedPRs.fastestPace.unit)}
                      </div>
                      <div className="text-xs text-gray-500">{selectedPRs.fastestPace.date}</div>
                    </div>
                  )}
                  {selectedPRs.longestDuration && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Longest Duration</div>
                      <div className="text-lg font-bold text-purple-400">{selectedPRs.longestDuration.displayValue}</div>
                      <div className="text-xs text-gray-500">{selectedPRs.longestDuration.date}</div>
                    </div>
                  )}
                  {selectedPRs.maxWeight && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Max Weight</div>
                      <div className="text-lg font-bold text-yellow-400">{selectedPRs.maxWeight.value} lb</div>
                      <div className="text-xs text-gray-500">{selectedPRs.maxWeight.date}</div>
                    </div>
                  )}
                  {selectedPRs.maxVolume && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Max Volume</div>
                      <div className="text-lg font-bold text-emerald-400">{selectedPRs.maxVolume.value.toLocaleString()} lb</div>
                      <div className="text-xs text-gray-500">{selectedPRs.maxVolume.date}</div>
                    </div>
                  )}
                  {selectedPRs.maxReps && selectedPRs.maxReps.weight != null && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Max Reps</div>
                      <div className="text-lg font-bold text-blue-400">{selectedPRs.maxReps.value} reps</div>
                      <div className="text-xs text-gray-500">@ {selectedPRs.maxReps.weight} lb</div>
                    </div>
                  )}
                  {selectedPRs.estimated1RM && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1" title="Estimated one-rep max using Epley formula">Est. 1RM</div>
                      <div className="text-lg font-bold text-purple-400">{selectedPRs.estimated1RM.value} lb</div>
                      <div className="text-xs text-gray-500">Epley formula</div>
                      <button
                        type="button"
                        onClick={() => onOpenTMModal({
                          exercise: selectedExerciseHistory,
                          isNew: !trainingMaxes[selectedExerciseHistory],
                          trueRM: String(selectedPRs.estimated1RM.value),
                          pct: String(trainingMaxes[selectedExerciseHistory]?.trainingMaxPercent || DEFAULT_TM_PERCENT),
                        })}
                        className="mt-2 w-full text-xs py-1 px-2 bg-purple-700/40 hover:bg-purple-700/60 text-purple-300 rounded-lg border border-purple-700/50"
                      >
                        {trainingMaxes[selectedExerciseHistory] ? 'Update Training Max' : 'Set as Training Max'}
                      </button>
                    </div>
                  )}
                  {selectedPRs.maxReps && !selectedPRs.maxWeight && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Max Reps</div>
                      <div className="text-lg font-bold text-violet-400">{selectedPRs.maxReps.value} reps</div>
                      <div className="text-xs text-gray-500">{selectedPRs.maxReps.date}</div>
                    </div>
                  )}
                  {selectedPRs.longestHold && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Longest Hold</div>
                      <div className="text-lg font-bold text-violet-400">{selectedPRs.longestHold.value}s</div>
                      <div className="text-xs text-gray-500">{selectedPRs.longestHold.date}</div>
                    </div>
                  )}
                  {selectedPRs.mostRounds && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Most Rounds</div>
                      <div className="text-lg font-bold text-orange-400">{selectedPRs.mostRounds.value} rounds</div>
                      <div className="text-xs text-gray-500">{selectedPRs.mostRounds.date}</div>
                    </div>
                  )}
                  {selectedPRs.mostSets && (
                    <div className="bg-gray-800/60 rounded-lg p-3 border border-gray-700">
                      <div className="text-xs text-gray-400 mb-1">Most Sets</div>
                      <div className="text-lg font-bold text-orange-400">{selectedPRs.mostSets.value} sets</div>
                      <div className="text-xs text-gray-500">{selectedPRs.mostSets.date}</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {chartData.length < 2 ? (
              <div className="p-4 bg-gray-700/50 rounded-lg border border-gray-600 mb-4 text-center text-gray-400 text-sm">
                Need at least 2 sessions to show progression chart
              </div>
            ) : (
              <div className="mb-4 p-4 bg-gray-900/50 rounded-lg border border-gray-600">
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                    <XAxis dataKey="date" stroke="#9ca3af" tick={{ fill: '#9ca3af', fontSize: 12 }} />
                    <YAxis stroke="#9ca3af" tick={{ fill: '#9ca3af', fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#1f2937',
                        border: '1px solid #374151',
                        borderRadius: '0.5rem',
                        color: '#f3f4f6',
                      }}
                      formatter={(value, _name, item) => {
                        const unitLabel = paceUnitLabel(item?.payload?.unit || selectedHistory?.[0]?.sets?.[0]?.unit);
                        if (chartType === 'e1rm') return [`${value} lb`, 'Est. 1RM'];
                        if (chartType === 'volume') return [`${value.toLocaleString()} lb`, 'Volume'];
                        if (chartType === 'weight') return [`${value} lb`, 'Top Set'];
                        if (chartType === 'reps') return [`${value}`, 'Max Reps'];
                        if (chartType === 'holdTime') return [`${value}s`, 'Hold Time'];
                        if (chartType === 'distance') return [`${value.toFixed(2)} ${unitLabel}`, 'Distance'];
                        if (chartType === 'pace') return [`${formatSecondsToTime(Math.round(value))}/${unitLabel}`, 'Pace'];
                        if (chartType === 'duration') return [`${value.toFixed(0)} min`, 'Duration'];
                        if (chartType === 'rounds') return [`${value}`, 'Total Rounds'];
                        if (chartType === 'sets') return [`${value}`, 'Sets Completed'];
                        return [value, 'Value'];
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={{ fill: '#10b981', r: 4 }}
                      activeDot={{ r: 6 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {volumeSummary.firstVol !== null && (
              <div className="flex items-center gap-3 px-3 py-2 bg-gray-750 border border-gray-700 rounded-lg text-xs text-gray-400 mb-3">
                <span>Volume</span>
                <span className="text-gray-300">First: <span className="text-white font-medium">{volumeSummary.firstVol.toLocaleString()} lb</span></span>
                <span className="text-gray-600">→</span>
                <span className="text-gray-300">Best: <span className="text-emerald-400 font-medium">{volumeSummary.bestVol.toLocaleString()} lb</span></span>
                {volumeSummary.volGrowth !== null && (
                  <span className={volumeSummary.volGrowth >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                    ({volumeSummary.volGrowth >= 0 ? '+' : ''}{volumeSummary.volGrowth}%)
                  </span>
                )}
              </div>
            )}

            <div className="space-y-3 max-h-96 overflow-y-auto">
              {selectedHistory.map((entry, idx) => {
                const entryType = entry.type || 'strength';
                return (
                  <div key={entry.logKey || idx} className="p-3 bg-gray-700 rounded-lg border border-gray-600">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-medium text-gray-100">{formatLocalDate(entry.date)}</span>
                      <ExerciseTypeBadge type={entryType} />
                    </div>
                    <div className="space-y-1">
                      {entry.sets && entry.sets.map((set, setIdx) => (
                        <div key={setIdx} className="text-sm text-gray-300 flex items-center flex-wrap gap-1.5">
                          {entryType === 'cardio' ? (
                            <span>
                              Entry {setIdx + 1}: {set.distance ? `${set.distance} ${paceUnitLabel(set.unit)} in ${set.time}` : 'Not logged'}
                              {set.distance && set.time && (
                                <span className="text-cyan-400 ml-2">
                                  ({calculatePace(parseTimeToSeconds(set.time), parseFloat(set.distance))}/{paceUnitLabel(set.unit)})
                                </span>
                              )}
                            </span>
                          ) : entryType === 'tabata' ? (
                            <span>
                              Set {setIdx + 1}: {set.rounds ? `${set.rounds} rounds @ ${set.workSeconds || '20'}s/${set.restSeconds || '10'}s${set.calories ? ` • ${set.calories} kcal` : ''}` : 'Not logged'}
                            </span>
                          ) : entryType === 'bodyweight' ? (
                            <>
                              <span>
                                Set {setIdx + 1}: {set.reps || set.holdTime ? `${set.reps ? `${set.reps} reps` : ''}${set.reps && set.holdTime ? ' • ' : ''}${set.holdTime ? `${set.holdTime}s hold` : ''}` : 'Not logged'}
                              </span>
                              {set.warmup && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded text-amber-300 bg-amber-900/30">
                                  W
                                </span>
                              )}
                              {set.rpe && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded text-purple-300 bg-purple-900/30">
                                  RPE {set.rpe}
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span>
                                Set {setIdx + 1}:{' '}
                                {set.weight && set.reps
                                  ? `${set.weight} lb × ${set.reps} reps`
                                  : set.weight
                                    ? `${set.weight} lb`
                                    : set.reps
                                      ? `${set.reps} reps`
                                      : 'Not logged'}
                              </span>
                              {set.warmup && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded text-amber-300 bg-amber-900/30">
                                  W
                                </span>
                              )}
                              {set.rpe && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded text-purple-300 bg-purple-900/30">
                                  RPE {set.rpe}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                    {entry.notes && (
                      <p className="mt-2 text-xs text-gray-400 italic">Note: {entry.notes}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Block volume */}
      <div className="bg-gray-800 p-4 md:p-6 rounded-lg border border-gray-700">
        <h3 className="font-semibold text-gray-100 mb-3">Block Volume by Week</h3>
        {weeklyVolume.length < 2 ? (
          <div className="p-4 bg-gray-700/50 rounded-lg border border-gray-600 text-center text-gray-400 text-sm">
            Log 2+ weeks of strength training to see a trend
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={weeklyVolume}>
              <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
              <XAxis dataKey="week" stroke="#9ca3af" tick={{ fill: '#9ca3af', fontSize: 12 }} />
              <YAxis stroke="#9ca3af" tick={{ fill: '#9ca3af', fontSize: 12 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#1f2937', border: '1px solid #374151', borderRadius: '0.5rem', color: '#f3f4f6' }}
                formatter={(value) => [`${value.toLocaleString()} lb`, 'Volume']}
              />
              <Bar dataKey="volume" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Training Maxes */}
      <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
        <button
          type="button"
          aria-expanded={tmSectionOpen}
          onClick={() => setTmSectionOpen((o) => !o)}
          className="w-full flex items-center justify-between"
        >
          <h3 className="font-semibold text-gray-100 flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-purple-400" />
            Training Maxes ({Object.keys(trainingMaxes).length})
          </h3>
          <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform ${tmSectionOpen ? 'rotate-180' : ''}`} />
        </button>
        {tmSectionOpen && (
          <div className="mt-3">
            <div className="flex items-center justify-between mb-3 gap-2">
              <input
                type="text"
                placeholder="Filter training maxes..."
                aria-label="Filter training maxes"
                value={tmFilter}
                onChange={(e) => setTmFilter(e.target.value)}
                className="flex-1 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm placeholder-gray-500"
              />
              <button
                type="button"
                onClick={() => onOpenTMModal({
                  exercise: '',
                  isNew: true,
                  trueRM: '',
                  pct: String(DEFAULT_TM_PERCENT),
                })}
                className="text-xs px-3 py-2 bg-purple-700/40 hover:bg-purple-700/60 text-purple-300 rounded-lg border border-purple-700/50 flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            {Object.keys(trainingMaxes).length === 0 ? (
              <p className="text-gray-400 text-sm">No training maxes yet: one is created automatically for each strength exercise you log (sets of 12 reps or fewer).</p>
            ) : (() => {
              const filteredTMs = Object.entries(trainingMaxes)
                .filter(([name]) => name.toLowerCase().includes(tmFilter.toLowerCase()));
              if (filteredTMs.length === 0) {
                return (
                  <p className="text-gray-400 text-sm">No training maxes matching "{tmFilter}".</p>
                );
              }
              return (
              <div className="grid md:grid-cols-2 gap-2">
                {filteredTMs.map(([name, tm]) => {
                    const manualHistory = (tm.history || []).filter((h) => !h.source || h.source === 'manual');
                    const startTM = manualHistory.length > 0 ? manualHistory[0].trainingMax : null;
                    const delta = startTM !== null ? Math.round((tm.trainingMax - startTM) * 10) / 10 : null;
                    const series = trainingMaxByCycle[trainingMaxCycleGroupKey(name)] || [];
                    return (
                      <div key={name} data-testid="tm-card" data-tm-name={name} className="flex items-center gap-2 p-3 bg-gray-900/50 rounded-lg border border-gray-700">
                        <div className="min-w-0 flex-1">
                          {tmRenameTarget === name ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="text"
                                value={tmRenameValue}
                                onChange={(e) => setTmRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    onRenameTrainingMax(name, tmRenameValue);
                                    setTmRenameTarget(null);
                                  }
                                  if (e.key === 'Escape') setTmRenameTarget(null);
                                }}
                                autoFocus
                                className="flex-1 min-w-[8rem] px-2 py-1 bg-gray-600 border border-purple-500 rounded-lg text-gray-100 text-sm"
                                aria-label="Rename training max"
                              />
                              <button
                                type="button"
                                data-testid="tm-rename-save"
                                onClick={() => {
                                  onRenameTrainingMax(name, tmRenameValue);
                                  setTmRenameTarget(null);
                                }}
                                className="text-xs px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setTmRenameTarget(null)}
                                className="text-xs px-2 py-1 bg-gray-600 hover:bg-gray-500 text-gray-300 rounded-lg"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                          <>
                            <div className="flex items-center gap-2 min-w-0">
                              <p className="font-medium text-gray-100 text-sm truncate min-w-0">{name}</p>
                              {tm.auto && (
                                <span
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 border border-purple-700/40 whitespace-nowrap"
                                  title="Set automatically from your best logged set (Epley e1RM, 12 reps or fewer). Edit it to take control: then it only changes when you confirm."
                                >
                                  Auto
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-400 mt-0.5">
                              1RM: {tm.true1RM} lb · {tm.trainingMaxPercent}% →{' '}
                              <span className="text-purple-300 font-medium">TM: {tm.trainingMax} lb</span>
                            </p>
                            {delta !== null && delta !== 0 && (
                              <p className={`text-xs mt-0.5 font-medium ${delta > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                {delta > 0 ? '+' : ''}{delta} lb since {manualHistory[0].date}
                              </p>
                            )}
                            {series.length >= 2 && (
                              <p className="text-xs text-gray-500 mt-0.5 truncate" title="Training max by cycle">
                                {series.map((s) => `C${s.block} ${s.trainingMax}`).join(' → ')}
                              </p>
                            )}
                            <p className="text-xs text-gray-500">Updated {tm.lastUpdated}</p>
                          </>
                          )}
                        </div>
                        {tmRenameTarget !== name && (
                          <div className="flex items-center shrink-0 gap-0.5">
                            <button
                              type="button"
                              onClick={() => onOpenTMModal({
                                exercise: name,
                                isNew: false,
                                trueRM: String(tm.true1RM),
                                pct: String(tm.trainingMaxPercent),
                              })}
                              className="p-2 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg transition-colors"
                              title="Edit training max"
                              aria-label={`Edit training max for ${name}`}
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTmRenameTarget(name);
                                setTmRenameValue(name);
                              }}
                              className="px-2 py-1 text-[10px] text-gray-400 hover:text-gray-200 rounded-lg border border-gray-600/80 transition-colors"
                              title="Rename training max"
                              aria-label={`Rename training max ${name}`}
                              data-testid="tm-rename"
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Remove training max "${name}"? Logs are unchanged; template links to this TM are cleared.`)) {
                                  onDeleteTrainingMax(name);
                                }
                              }}
                              className="p-2 text-red-400 hover:text-red-300 rounded-lg transition-colors"
                              title="Delete training max"
                              aria-label={`Delete training max ${name}`}
                              data-testid="tm-delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Manage Exercises */}
      <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
        <button
          type="button"
          aria-expanded={manageExOpen}
          onClick={() => setManageExOpen((o) => !o)}
          className="w-full flex items-center justify-between"
        >
          <h3 className="font-semibold text-gray-100 flex items-center gap-2">
            <Edit3 className="w-5 h-5 text-gray-400" />
            Manage Exercises
          </h3>
          <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform ${manageExOpen ? 'rotate-180' : ''}`} />
        </button>
        {manageExOpen && (
          <div className="mt-3">
            <div className="mb-4 flex items-center justify-between gap-3 p-3 bg-gray-900/40 rounded-lg border border-gray-700">
              <p className="text-xs text-gray-400">
                Rebuild all personal records from your workout logs. Use this after editing or deleting logged sets.
              </p>
              <button
                type="button"
                onClick={onRecalculatePRs}
                className="shrink-0 flex items-center gap-1.5 text-xs px-3 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg border border-gray-600 font-medium"
                title="Recalculate PRs from logs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Recalculate PRs from Logs
              </button>
            </div>

            {duplicateClusters.length > 0 && (
              <div className="mb-4 p-3 bg-amber-900/20 border border-amber-700/40 rounded-lg">
                <p className="text-xs font-semibold text-amber-300 mb-2">
                  Possible duplicates ({duplicateClusters.length}): pick the name to keep, then merge.
                </p>
                <div className="space-y-3">
                  {duplicateClusters.map((cluster) => {
                    const clusterKey = [...cluster].sort().join('|');
                    const defaultKeeper = cluster.find((n) => trainingMaxes[n])
                      || [...cluster].sort((a, b) => b.length - a.length)[0];
                    const keeper = mergeKeeper[clusterKey] || defaultKeeper;
                    return (
                      <div key={clusterKey} className="p-2 bg-gray-900/40 rounded-lg">
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          {cluster.map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setMergeKeeper((prev) => ({ ...prev, [clusterKey]: n }))}
                              className={`text-xs px-2 py-1 rounded-lg border transition-colors ${
                                n === keeper
                                  ? 'bg-emerald-600/30 border-emerald-500 text-emerald-200'
                                  : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'
                              }`}
                              title={n === keeper ? 'Keeping this name' : 'Click to keep this name'}
                            >
                              {n === keeper && '✓ '}{n}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const others = cluster.filter((n) => n !== keeper);
                            if (window.confirm(`Merge ${others.map((n) => `"${n}"`).join(', ')} into "${keeper}"? History and PRs will be combined under "${keeper}".`)) {
                              onMergeExercises(others, keeper);
                              setMergeKeeper((prev) => {
                                const c = { ...prev };
                                delete c[clusterKey];
                                return c;
                              });
                            }
                          }}
                          className="text-xs px-2 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-medium"
                        >
                          Merge into "{keeper}"
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {getAllExerciseNames.length === 0 ? (
              <p className="text-gray-400 text-sm">No exercises logged yet.</p>
            ) : (
              <>
                <input
                  type="text"
                  placeholder="Filter exercises..."
                  aria-label="Filter exercises"
                  value={exFilter}
                  onChange={(e) => setExFilter(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm mb-3 placeholder-gray-500"
                />
                <div className="space-y-1 max-h-72 overflow-y-auto">
                  {getAllExerciseNames
                    .filter((n) => n.toLowerCase().includes(exFilter.toLowerCase()))
                    .map((name) => (
                      <div key={name} className="flex items-center gap-2 p-2 rounded-lg hover:bg-gray-700/50 group">
                        {exRenameTarget === name ? (
                          <>
                            <input
                              type="text"
                              value={exRenameValue}
                              onChange={(e) => setExRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  onRenameExercise(name, exRenameValue);
                                  setExRenameTarget(null);
                                }
                                if (e.key === 'Escape') setExRenameTarget(null);
                              }}
                              autoFocus
                              className="flex-1 px-2 py-1 bg-gray-600 border border-purple-500 rounded-lg text-gray-100 text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onRenameExercise(name, exRenameValue);
                                setExRenameTarget(null);
                              }}
                              className="text-xs px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setExRenameTarget(null)}
                              className="text-xs px-2 py-1 bg-gray-600 hover:bg-gray-500 text-gray-300 rounded-lg"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="flex-1 min-w-0 truncate text-sm text-gray-200" title={name}>{name}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setExRenameTarget(name);
                                setExRenameValue(name);
                              }}
                              className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 p-1 text-gray-400 hover:text-gray-200 transition-opacity"
                              title="Rename"
                              aria-label={`Rename ${name}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Delete all history for "${name}"? This removes it from all logs and PRs.`)) {
                                  onDeleteExercise(name);
                                }
                              }}
                              className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 p-1 text-red-400 hover:text-red-300 transition-opacity"
                              title="Delete"
                              aria-label={`Delete ${name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
