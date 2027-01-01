import React, { useState, useEffect } from 'react';
import { Plus, Edit3, Trash2, GripVertical, X, Download, Upload, ArrowUp, ArrowDown } from 'lucide-react';
import { ALL_DAYS, createEmptyBlock } from '../starterTemplates.js';
import { resolveTMKey } from '../prEngine.js';

export function TemplateView({
  blocks,
  blockMetadata,
  currentBlock,
  trainingMaxes,
  expandedTemplateItem,
  setExpandedTemplateItem,
  lookupTrainingMax,
  getPercentageWeight,
  updateTemplateBlock,
  onUpdateBlockName,
  onResetTemplate,
  onFullReset,
  onExportData,
  onImportData,
}) {
  const [draggedTemplateEx, setDraggedTemplateEx] = useState(null);
  const [dragOverTemplateEx, setDragOverTemplateEx] = useState(null);
  const blockWeeks = blocks[0]?.weeks || 4;
  const [weeksDraft, setWeeksDraft] = useState(String(blockWeeks));
  const tmKeys = Object.keys(trainingMaxes);
  const existingDays = Object.keys(blocks[0]?.template || {});
  const allDaysAdded = ALL_DAYS.every((d) => existingDays.includes(d));

  useEffect(() => {
    setWeeksDraft(String(blockWeeks));
  }, [blockWeeks]);

  const remapExpandedAfterReorder = (dayKey, fromIdx, toIdx) => {
    setExpandedTemplateItem((prev) => {
      if (!prev || !prev.startsWith(`${dayKey}-`)) return prev;
      const prevIdx = parseInt(prev.slice(dayKey.length + 1), 10);
      if (!Number.isFinite(prevIdx)) return prev;
      if (prevIdx === fromIdx) return `${dayKey}-${toIdx}`;
      if (fromIdx < prevIdx && toIdx >= prevIdx) return `${dayKey}-${prevIdx - 1}`;
      if (fromIdx > prevIdx && toIdx <= prevIdx) return `${dayKey}-${prevIdx + 1}`;
      return prev;
    });
  };

  const moveTemplateExercise = (dayKey, fromIdx, delta) => {
    const dayExs = blocks[0]?.template?.[dayKey]?.exercises || [];
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= dayExs.length) return;
    updateTemplateBlock((b) => {
      const exList = b.template[dayKey].exercises;
      const [moved] = exList.splice(fromIdx, 1);
      exList.splice(toIdx, 0, moved);
    });
    remapExpandedAfterReorder(dayKey, fromIdx, toIdx);
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold text-gray-100">Edit Workout Template</h2>
      <p className="text-gray-400">Customize your training block, days, and exercises</p>

      {/* Block Settings */}
      <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
        <h3 className="font-semibold text-gray-100 mb-4 flex items-center gap-2">
          <Edit3 className="w-5 h-5" />
          Block Settings
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs text-gray-400 block mb-2">Training Cycle Name (Block {currentBlock})</label>
            <input
              type="text"
              value={blockMetadata[currentBlock]?.name || ''}
              onChange={(e) => onUpdateBlockName(e.target.value)}
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
              placeholder="e.g., Spring 2025 Hypertrophy"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400 block mb-2">Number of Weeks</label>
            <input
              type="number"
              min="1"
              max="52"
              value={weeksDraft}
              onChange={(e) => {
                const val = e.target.value;
                setWeeksDraft(val);
                if (val === '') return;
                const parsed = parseInt(val, 10);
                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 52) {
                  updateTemplateBlock((b) => { b.weeks = parsed; });
                }
              }}
              onBlur={() => {
                const parsed = parseInt(weeksDraft, 10);
                const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(52, parsed)) : blockWeeks;
                setWeeksDraft(String(clamped));
                if (clamped !== blockWeeks) {
                  updateTemplateBlock((b) => { b.weeks = clamped; });
                }
              }}
              aria-label="Number of Weeks"
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
            />
          </div>
        </div>
      </div>

      {/* Day Templates */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-100">Workout Days</h3>
          <button
            type="button"
            disabled={allDaysAdded}
            title={allDaysAdded ? 'All 7 days are already in this template' : 'Add a workout day'}
            onClick={() => {
              updateTemplateBlock((b) => {
                const currentDays = Object.keys(b.template);
                const availableDays = ALL_DAYS.filter((d) => !currentDays.includes(d));
                if (availableDays.length > 0) {
                  b.template[availableDays[0]] = { name: 'New Workout', exercises: [] };
                }
              });
            }}
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add Day
          </button>
        </div>

        <div className="grid gap-3">
          {ALL_DAYS
            .filter((d) => blocks[0]?.template[d])
            .map((dayKey) => {
              const dayData = blocks[0].template[dayKey];
              return (
                <div key={dayKey} className="p-4 rounded-lg border border-gray-700 bg-gray-800">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-gray-100">
                        {dayKey.charAt(0).toUpperCase() + dayKey.slice(1)}
                      </h3>
                      <input
                        type="text"
                        value={dayData.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateTemplateBlock((b) => { b.template[dayKey].name = val; });
                        }}
                        aria-label={`${dayKey} workout name`}
                        className="text-sm text-gray-400 bg-transparent border-none outline-none rounded px-1 -mx-1 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:bg-gray-700/50 mt-0.5 w-full"
                        placeholder="Workout name"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Remove ${dayKey.charAt(0).toUpperCase() + dayKey.slice(1)} from template?`)) {
                          updateTemplateBlock((b) => { delete b.template[dayKey]; });
                          setExpandedTemplateItem((prev) => (prev && prev.startsWith(`${dayKey}-`) ? null : prev));
                        }
                      }}
                      className="ml-3 p-2 text-red-400 hover:bg-red-600/20 rounded-lg"
                      title={`Remove ${dayKey}`}
                      aria-label={`Remove ${dayKey} from template`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {dayData.exercises.length === 0 && (
                      <p className="text-sm text-gray-500 italic py-2">
                        No exercises yet: add your first exercise below.
                      </p>
                    )}
                    {dayData.exercises.map((exercise, exIdx) => {
                      const itemKey = `${dayKey}-${exIdx}`;
                      const isExpanded = expandedTemplateItem === itemKey;
                      return (
                        <div
                          key={exIdx}
                          draggable
                          onDragStart={() => setDraggedTemplateEx({ dayKey, exIdx })}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (draggedTemplateEx?.dayKey === dayKey) setDragOverTemplateEx({ dayKey, exIdx });
                          }}
                          onDragLeave={() => setDragOverTemplateEx(null)}
                          onDrop={() => {
                            if (!draggedTemplateEx || draggedTemplateEx.dayKey !== dayKey || draggedTemplateEx.exIdx === exIdx) {
                              setDraggedTemplateEx(null);
                              setDragOverTemplateEx(null);
                              return;
                            }
                            const fromIdx = draggedTemplateEx.exIdx;
                            updateTemplateBlock((b) => {
                              const exList = b.template[dayKey].exercises;
                              const [moved] = exList.splice(fromIdx, 1);
                              exList.splice(exIdx, 0, moved);
                            });
                            remapExpandedAfterReorder(dayKey, fromIdx, exIdx);
                            setDraggedTemplateEx(null);
                            setDragOverTemplateEx(null);
                          }}
                          onDragEnd={() => { setDraggedTemplateEx(null); setDragOverTemplateEx(null); }}
                          className={`bg-gray-900/50 rounded-lg border p-3 transition-all ${
                            draggedTemplateEx?.dayKey === dayKey && draggedTemplateEx.exIdx === exIdx
                              ? 'opacity-40 border-gray-500'
                              : dragOverTemplateEx?.dayKey === dayKey && dragOverTemplateEx.exIdx === exIdx
                              ? 'border-blue-500'
                              : 'border-gray-600'
                          }`}
                        >
                          <div className="flex items-center gap-2 mb-2">
                            <GripVertical size={16} className="hidden md:block text-gray-500 cursor-grab flex-shrink-0" title="Drag to reorder" />
                            <div className="flex flex-col shrink-0 md:hidden">
                              <button
                                type="button"
                                onClick={() => moveTemplateExercise(dayKey, exIdx, -1)}
                                disabled={exIdx === 0}
                                className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                                title="Move up"
                                aria-label={`Move ${exercise.name || 'exercise'} up`}
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveTemplateExercise(dayKey, exIdx, 1)}
                                disabled={exIdx === dayData.exercises.length - 1}
                                className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                                title="Move down"
                                aria-label={`Move ${exercise.name || 'exercise'} down`}
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <input
                              type="text"
                              value={exercise.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].name = val; });
                              }}
                              aria-label={`Exercise ${exIdx + 1} name`}
                              className="flex-1 min-w-0 text-sm font-medium text-gray-100 bg-transparent border-none outline-none rounded px-1 -mx-1 focus:outline-none focus:ring-2 focus:ring-emerald-500/60 focus:bg-gray-700/50"
                              placeholder="Exercise name"
                            />
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedTemplateItem(isExpanded ? null : itemKey)}
                              className="text-xs text-gray-400 hover:text-gray-200 px-2 py-0.5 rounded bg-gray-700/50 shrink-0"
                            >
                              {isExpanded ? 'Done' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!window.confirm(`Remove "${exercise.name || 'this exercise'}" from the template?`)) return;
                                updateTemplateBlock((b) => {
                                  b.template[dayKey].exercises = b.template[dayKey].exercises.filter((_, i) => i !== exIdx);
                                });
                                setExpandedTemplateItem((prev) => {
                                  if (!prev || !prev.startsWith(`${dayKey}-`)) return prev;
                                  const prevIdx = parseInt(prev.slice(dayKey.length + 1), 10);
                                  if (!Number.isFinite(prevIdx)) return prev;
                                  if (prevIdx === exIdx) return null;
                                  if (prevIdx > exIdx) return `${dayKey}-${prevIdx - 1}`;
                                  return prev;
                                });
                              }}
                              className="text-red-400 hover:bg-red-600/20 rounded p-0.5 shrink-0"
                              title="Remove exercise"
                              aria-label={`Remove ${exercise.name || 'exercise'}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="mb-3 space-y-2">
                              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                                <div>
                                  <label className="text-xs text-gray-500">Sets</label>
                                  <input
                                    type="text"
                                    value={exercise.sets}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].sets = val; });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                    placeholder="3"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-gray-500">Reps</label>
                                  <input
                                    type="text"
                                    value={exercise.reps}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].reps = val; });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                    placeholder="8-12"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-gray-500">Technique</label>
                                  <input
                                    type="text"
                                    value={exercise.technique || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].technique = val; });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                    placeholder="Failure"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-gray-500">Rest</label>
                                  <input
                                    type="text"
                                    value={exercise.rest || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].rest = val; });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                    placeholder="2-3 min"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-gray-500 flex items-center gap-1" title="Percentage of Training Max: auto-fills weight when you open this workout">% of TM</label>
                                  <input
                                    type="number"
                                    step="any"
                                    inputMode="decimal"
                                    min="50"
                                    max="110"
                                    placeholder="-"
                                    value={exercise.percentage || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const parsed = parseFloat(val);
                                      updateTemplateBlock((b) => {
                                        b.template[dayKey].exercises[exIdx].percentage = val && Number.isFinite(parsed) ? parsed : undefined;
                                      });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                                  />
                                  {(() => {
                                    const tm = lookupTrainingMax(exercise.tmLink || exercise.name);
                                    const fuzzyKey = !tm && exercise.name
                                      ? resolveTMKey(exercise.name, exercise.tmLink, tmKeys)
                                      : null;

                                    if (exercise.percentage && tm) {
                                      return (
                                        <p className="text-xs text-purple-400 mt-1">
                                          = {getPercentageWeight(exercise.tmLink || exercise.name, exercise.percentage)} lb{' '}
                                          <span className="text-gray-500">(TM {tm.trainingMax})</span>
                                        </p>
                                      );
                                    }
                                    if (!exercise.percentage && tm) {
                                      return <p className="text-xs text-purple-400/70 mt-1">TM {tm.trainingMax} lb</p>;
                                    }
                                    if (fuzzyKey) {
                                      return (
                                        <div className="flex items-center gap-1.5 mt-1">
                                          <span className="text-xs text-purple-400/70">Similar TM: {fuzzyKey}</span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].tmLink = fuzzyKey; });
                                            }}
                                            className="text-xs text-purple-400 hover:text-purple-300 underline"
                                          >
                                            Link
                                          </button>
                                        </div>
                                      );
                                    }
                                    if (exercise.percentage && !tm) {
                                      return (
                                        <p className="text-xs text-amber-400 mt-1" title="Set Linked TM or log once so percentage weights can be calculated">
                                          Needs Linked TM: no training max resolves for {exercise.percentage}%
                                        </p>
                                      );
                                    }
                                    return null;
                                  })()}
                                </div>
                              </div>
                              {tmKeys.length > 0 && (
                                <div>
                                  <label className="text-xs text-gray-500" title="Link this exercise to a specific Training Max for % auto-fill and live % display">Linked TM</label>
                                  <select
                                    value={exercise.tmLink || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].tmLink = val || undefined; });
                                    }}
                                    className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm mt-1"
                                  >
                                    <option value="">Match by name</option>
                                    {tmKeys.map((name) => (
                                      <option key={name} value={name}>{name} ({trainingMaxes[name].trainingMax} lb)</option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          )}

                          <div className={isExpanded ? 'mt-3 pt-3 border-t border-gray-700/50' : ''}>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs text-gray-400">Weekly progression</span>
                              <button
                                type="button"
                                onClick={() => {
                                  updateTemplateBlock((b) => {
                                    const target = b.template[dayKey].exercises[exIdx];
                                    const prog = target.weeklyProgression || [];
                                    const nextWeek = prog.length > 0 ? Math.max(...prog.map((p) => p.week)) + 1 : 1;
                                    target.weeklyProgression = [...prog, { week: nextWeek, percentage: exercise.percentage || '', sets: exercise.sets || 3, reps: exercise.reps || '' }];
                                  });
                                }}
                                className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-0.5"
                              >
                                <Plus className="w-3 h-3" /> Add week
                              </button>
                            </div>
                            {(exercise.weeklyProgression || []).length > 0 && (
                              <div className="grid grid-cols-[2.5rem_1fr_1fr_1fr_auto_auto] gap-x-2 gap-y-1 text-xs mb-1">
                                <span />
                                <span className="text-gray-500">% of TM</span>
                                <span className="text-gray-500">Sets</span>
                                <span className="text-gray-500">Reps</span>
                                <span className="text-gray-500">Weight</span>
                                <span />
                              </div>
                            )}
                            {(exercise.weeklyProgression || []).map((entry, wIdx) => (
                              <div key={wIdx} className="grid grid-cols-[2.5rem_1fr_1fr_1fr_auto_auto] items-center gap-x-2 gap-y-1 mb-1.5 text-xs">
                                <span className="text-gray-500">Wk {entry.week}</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={entry.percentage}
                                  placeholder="-"
                                  inputMode="decimal"
                                  aria-label={`Week ${entry.week} percentage of TM`}
                                  onChange={(e) => {
                                    const parsed = parseFloat(e.target.value);
                                    const val = e.target.value && Number.isFinite(parsed) ? parsed : '';
                                    updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].percentage = val; });
                                  }}
                                  className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                                />
                                <input
                                  type="text"
                                  value={entry.sets}
                                  placeholder="-"
                                  inputMode="decimal"
                                  aria-label={`Week ${entry.week} sets`}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].sets = val; });
                                  }}
                                  className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                                />
                                <input
                                  type="text"
                                  value={entry.reps}
                                  placeholder="-"
                                  aria-label={`Week ${entry.week} reps`}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateTemplateBlock((b) => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].reps = val; });
                                  }}
                                  className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                                />
                                <span className="whitespace-nowrap">
                                  {(() => {
                                    const tmKey = exercise.tmLink || exercise.name;
                                    const w = getPercentageWeight(tmKey, entry.percentage);
                                    if (entry.percentage && !w) {
                                      return <span className="text-amber-400" title="Needs Linked TM">needs TM</span>;
                                    }
                                    return <span className="text-purple-400">{w ? `${w} lb` : '-'}</span>;
                                  })()}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateTemplateBlock((b) => {
                                      b.template[dayKey].exercises[exIdx].weeklyProgression =
                                        b.template[dayKey].exercises[exIdx].weeklyProgression.filter((_, i) => i !== wIdx);
                                    });
                                  }}
                                  className="text-red-400 hover:text-red-300"
                                  title="Remove week override"
                                  aria-label={`Remove week ${entry.week} override`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const nextIdx = dayData.exercises.length;
                      updateTemplateBlock((b) => {
                        b.template[dayKey].exercises.push({ name: '', sets: '3', reps: '8-12', technique: '', rest: '2-3 min' });
                      });
                      setExpandedTemplateItem(`${dayKey}-${nextIdx}`);
                    }}
                    className="mt-3 w-full py-2 px-3 bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm rounded-lg flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Add Exercise
                  </button>
                </div>
              );
            })}
        </div>
      </div>

      {/* Backup & Reset */}
      <div className="pt-4 border-t border-gray-700 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onExportData}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 rounded-lg text-sm"
          title="Download a JSON backup of all your data"
        >
          <Download className="w-4 h-4" />
          Export Backup
        </button>
        <label
          className="flex items-center gap-2 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg text-sm cursor-pointer"
          title="Restore data from a previously exported JSON backup"
        >
          <Upload className="w-4 h-4" />
          Import Backup
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => onImportData(e)}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Reset template to default? This will clear all your custom workout days and exercises.')) {
              onResetTemplate(createEmptyBlock());
            }
          }}
          className="px-4 py-2 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg text-sm"
        >
          Reset to Default Template
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Full reset? This will clear all workout logs, your template, and training maxes: but keep your personal records (PRs). This cannot be undone.')) {
              onFullReset();
            }
          }}
          className="px-4 py-2 bg-red-900/30 hover:bg-red-900/50 text-red-400 border border-red-800/40 rounded-lg text-sm"
        >
          Full Reset (Keep PRs)
        </button>
      </div>
    </div>
  );
}

export default TemplateView;
