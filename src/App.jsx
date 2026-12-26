import React, { useState, useMemo, useCallback, useRef, Suspense } from 'react';
import { Plus, ChevronLeft, ChevronRight, ChevronDown, ArrowUp, ArrowDown, TrendingUp, Calendar, Dumbbell, Save, X, History, Settings, Trash2, Edit3, LogIn, LogOut, GripVertical, Timer, Check, RefreshCw, Download, Upload } from 'lucide-react';
import Fuse from 'fuse.js';
import { supabase } from './supabaseClient';
import { isOfflineSyncError, syncChipStatus, syncMarkerFor } from './syncStatus.js';
import { findTemplateExercise, setsForNewWeek } from './prefillWeek.js';
import {
  roundToNearest2_5,
  deriveTrainingMax,
  foldTrainingMax,
  exercisesForDayCard,
  elapsedSessionMs,
  createSessionTimer,
  toggleSessionTimer,
  resetSessionTimer,
  restoreSessionTimer,
  durationSecondsForLog,
  sessionClockAction,
  parseRestSeconds,
  parseLocalDate,
  highestBlockNumber,
  DEFAULT_TM_PERCENT,
  performedSets,
  prescriptionForWeek,
  cycleIncrementFor,
  estimate1RM,
  buildAutoTrainingMaxes,
  exerciseSimilarity,
  findSimilarExercise,
} from './workoutPure.js';
import {
  PRE_IMPORT_BACKUP_KEY,
  buildExportPayload,
  currentWeekFromBackup,
  isPlainObject,
  validateBackup,
} from './backupImport.js';
import {
  formatSecondsToTime,
  formatLocalDate,
  parseTimeToSeconds,
  calculatePace,
  calculateTotalDistance,
  calculateTotalDuration,
  calculateVolume,
  lookupTrainingMax as lookupTM,
  getPercentageWeight as getPctWeight,
  resolveTMKey,
  checkPRsForExercise,
  computePRsForExercise,
  migrateHistoricalPRs,
  getAllExerciseHistoryFromLogs,
} from './prEngine.js';
import { ALL_DAYS, DAY_LABELS, createEmptyBlock, STARTER_TEMPLATES } from './starterTemplates.js';
import {
  SyncStatusChip,
  ExerciseTypeBadge,
  ModalHeader,
  AuthFeedback,
  NumberField,
  RestTimerBar,
} from './components/SharedUI.jsx';

// Lazy-load ProgressView so Recharts stays out of the initial mobile bundle.
const ProgressView = React.lazy(() => import('./components/ProgressView.jsx'));

// Where the app should land: the training slot immediately after the most recently saved workout.
// Walks forward from the day after the last logged one and returns the first slot that is both
// unlogged and actually planned in the template, rolling into the next week when a week is done
// (last save Friday -> next Monday). Falls back to plain weekday order if the template is empty.
// Pure and module-level so both the local and cloud load paths can call it before state settles.
const getNextUpSlot = (blockNum, logs, template = {}) => {
  const planned = ALL_DAYS.filter(d => template[d]?.exercises?.length > 0);
  const search = planned.length > 0 ? planned : ALL_DAYS;
  const hasLog = (w, d) => !!logs[`block${blockNum}-week${w}-${d}`];

  const logged = Object.keys(logs)
    .map(k => {
      const m = k.match(new RegExp(`^block${blockNum}-week(\\d+)-(\\w+)$`));
      return m ? { week: parseInt(m[1]), day: m[2] } : null;
    })
    .filter(Boolean);

  // Nothing logged in this cycle yet: start at the top.
  if (logged.length === 0) return { week: 1, day: search[0] };

  const lastWeek = Math.max(...logged.map(e => e.week));
  const lastDayIdx = Math.max(...logged.filter(e => e.week === lastWeek).map(e => ALL_DAYS.indexOf(e.day)));

  // Cap the scan at 4 weeks out so a fully-logged cycle can't spin.
  for (let w = lastWeek; w <= lastWeek + 4; w++) {
    for (const d of search) {
      if (w === lastWeek && ALL_DAYS.indexOf(d) <= lastDayIdx) continue;
      if (!hasLog(w, d)) return { week: w, day: d };
    }
  }
  return { week: lastWeek + 1, day: search[0] };
};

// Today's LOCAL calendar date as YYYY-MM-DD. Deliberately not toISOString(), which is UTC:
// west of Greenwich an evening workout would be stamped tomorrow, and formatDate() reads the
// string back in local time, so the off-by-one gets displayed rather than cancelling out.
const todayLocalISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Split a workout log/draft key back into its parts. Inverse of the
// `block${n}-week${w}-${day}` pattern used everywhere else.
const parseLogKey = (key) => {
  const m = /^block(\d+)-week(\d+)-(\w+)$/.exec(key || '');
  return m ? { block: parseInt(m[1], 10), week: parseInt(m[2], 10), day: m[3] } : null;
};

// Earliest workout date recorded in a block, used to seed a missing metadata entry with a
// plausible start date instead of pretending the cycle began today.
const earliestDateForBlock = (logs, blockNum) => Object.entries(logs || {})
  .filter(([k]) => k.startsWith(`block${blockNum}-`))
  .map(([, v]) => v?.date)
  .filter(Boolean)
  .sort()[0] || null;

// Scalar mirror of the active week, so the week survives even if block metadata is lost.
const readWeekMirror = (blockNum) => {
  try {
    const raw = JSON.parse(localStorage.getItem('current-week') || 'null');
    return raw && raw.block === blockNum ? raw.week : null;
  } catch { return null; }
};

// Marker for "this device committed something the cloud hasn't confirmed yet". Set when a
// logged-in user saves a workout or plan, cleared only after a successful upsert. While it is
// set, the load path prefers localStorage over the cloud row: otherwise a save whose upload
// failed (no signal at the gym) is overwritten by the stale cloud copy on the next launch.
// Value is `${userId}|${timestamp}` so one account's marker never applies to another.
const SYNC_PENDING_KEY = 'cloud-sync-pending';
const readSyncPending = () => {
  try { return localStorage.getItem(SYNC_PENDING_KEY); } catch { return null; }
};
const markSyncPending = (userId) => {
  try { localStorage.setItem(SYNC_PENDING_KEY, `${userId}|${Date.now()}`); } catch { /* ignore */ }
};
// Clear only if the marker is still the one that was current when the upload started: a save
// made while that request was in flight must keep its own marker.
const clearSyncPending = (token) => {
  try {
    if (token && localStorage.getItem(SYNC_PENDING_KEY) === token) localStorage.removeItem(SYNC_PENDING_KEY);
  } catch { /* ignore */ }
};

// Which week to open on. getNextUpSlot alone returns week 1 for any block with no logs yet,
// which is how a cycle that hadn't been saved to in a while kept reopening on Week 1: so with
// no logs, the stored week wins whenever it's ahead of what the logs imply. But once the block
// HAS logs, a stored week ahead of them no longer wins: that's just someone peeking/planning a
// future week without training it yet, and letting it stick is what stranded the app on that
// week forever. With logs present, the logs alone decide. The cap still admits `next` so a
// legitimately-week-5 slot is never clamped onto a logged week.
const resolveStartWeek = (blockNum, logs, template, storedWeek, blockWeeks) => {
  const next = getNextUpSlot(blockNum, logs, template).week;
  const stored = parseInt(storedWeek, 10);
  const hasLogs = Object.keys(logs || {}).some(k => k.startsWith(`block${blockNum}-`));
  const week = (!hasLogs && Number.isFinite(stored) && stored >= 1) ? Math.max(stored, next) : next;
  const cap = Math.max(1, parseInt(blockWeeks, 10) || 4, next);
  return Math.min(Math.max(1, week), cap);
};

// Sign-up stays closed unless this build was given the exact string "true".
// Unset, empty, and every other value keep the public site sign-in only.
const isSignupAllowed = () => import.meta.env.VITE_ALLOW_SIGNUP === 'true';

// Supabase appends this as redirect_to. It must be on the project's allow list.
const passwordResetRedirectUrl = () => {
  const base = import.meta.env.BASE_URL || '/';
  return new URL(base, window.location.origin).href;
};

// Read the live DOM value. Password managers often set input.value and click
// submit without a React onChange, so state alone can still be empty.
const readFormField = (form, name, fallback = '') => {
  const el = form?.elements?.namedItem?.(name);
  if (el && typeof el.value === 'string') return el.value;
  return fallback;
};

// Verification-only exports for isolated regression runs (VITE_TEST_HOOKS=1).
if (import.meta.env.VITE_TEST_HOOKS === '1' && typeof window !== 'undefined') {
  window.__wtPure = {
    foldTrainingMax, prescriptionForWeek, roundToNearest2_5, deriveTrainingMax, setsForNewWeek, findTemplateExercise,
    exercisesForDayCard, elapsedSessionMs, createSessionTimer, restoreSessionTimer, durationSecondsForLog,
    sessionClockAction, parseRestSeconds, parseLocalDate, highestBlockNumber, isSignupAllowed,
    validateBackup, buildExportPayload, currentWeekFromBackup,
    formatSecondsToTime, formatLocalDate, parseTimeToSeconds, calculatePace,
    calculateVolume, resolveTMKey, computePRsForExercise, checkPRsForExercise, migrateHistoricalPRs,
  };
}

// The TM values a cycle is run at, stored on blockMetadata so past cycles keep their own numbers.
// `history` is deliberately dropped: a snapshot is a point-in-time record, not a log.
const snapshotTrainingMaxes = (tmMap) =>
  Object.entries(tmMap || {}).reduce((acc, [name, tm]) => {
    acc[name] = { true1RM: tm.true1RM, trainingMax: tm.trainingMax, trainingMaxPercent: tm.trainingMaxPercent };
    return acc;
  }, {});

const AUTH_INPUT_CLASS = 'w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm focus:outline-none focus:border-blue-500';
const AUTH_SUBMIT_CLASS = 'w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors';

function downloadJsonFile(jsonString, filename) {
  try {
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

const WorkoutTracker = () => {
  const [view, setView] = useState('calendar');
  const [currentBlock, setCurrentBlock] = useState(1);
  const [currentWeek, setCurrentWeek] = useState(1);
  const [blockMetadata, setBlockMetadata] = useState({});
  const [selectedDay, setSelectedDay] = useState(null);
  const [expandedTemplateItem, setExpandedTemplateItem] = useState(null);
  const [selectedExerciseHistory, setSelectedExerciseHistory] = useState(null);
  const [exerciseSearchTerm, setExerciseSearchTerm] = useState('');
  
  const [logDate, setLogDate] = useState('');

  const [exercises, setExercises] = useState([]);
  const [prefilled, setPrefilled] = useState(false);
  // Accordion: which exercise card is open on the mobile-first logging screen (null = all collapsed)
  const [expandedExIdx, setExpandedExIdx] = useState(0);

  // Draft autosave (workout-drafts): tracks unsaved edits to the log currently open
  const [draftSavedAt, setDraftSavedAt] = useState(null);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftBanner, setDraftBanner] = useState(null); // { savedAt } when a restored draft is showing
  const [planBanner, setPlanBanner] = useState(null); // { savedAt } when a loaded plan (not a draft or log) is showing
  const [saveNotice, setSaveNotice] = useState(null); // { kind: 'success' | 'error', message }
  const [importReview, setImportReview] = useState(null); // { counts, data, fileName, onSuccess } pending confirm
  const [importNotice, setImportNotice] = useState(null); // { kind: 'success' | 'error', message }
  const importBusyRef = useRef(false);
  const [draftsVersion, setDraftsVersion] = useState(0); // bumped on every draft write so the calendar banner can react
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [footerTick, setFooterTick] = useState(0); // forces the "N min ago" footer text to refresh
  const openedSnapshotRef = useRef(null); // JSON snapshot of exercises/logDate when the day was opened: dirty-checked against
  const draftDebounceRef = useRef(null);
  const autoResumeTriedRef = useRef(false); // the resume-after-reload check runs once per page load
  const [draggedExIdx, setDraggedExIdx] = useState(null);
  const [dragOverExIdx, setDragOverExIdx] = useState(null);
  const [draggedTemplateEx, setDraggedTemplateEx] = useState(null);
  const [dragOverTemplateEx, setDragOverTemplateEx] = useState(null);
  
  const [blocks, setBlocks] = useState([createEmptyBlock()]);

  const [workoutLogs, setWorkoutLogs] = useState({});
  const [dataLoaded, setDataLoaded] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);


  // Personal Records State
  const [personalRecords, setPersonalRecords] = useState({});
  const [newPRs, setNewPRs] = useState([]);
  const [showPRModal, setShowPRModal] = useState(false);
  const [prTMSaved, setPrTMSaved] = useState({}); // tracks which PR indices saved as TM during modal

  // Training Maxes State
  const [trainingMaxes, setTrainingMaxes] = useState({});
  const [showTMModal, setShowTMModal] = useState(false);
  const [tmModalExercise, setTmModalExercise] = useState('');
  const [tmModalIsNew, setTmModalIsNew] = useState(false); // true = adding new, false = editing existing
  const [tmModalCalcWeight, setTmModalCalcWeight] = useState('');
  const [tmModalCalcReps, setTmModalCalcReps] = useState('');
  const [tmModalTrueRM, setTmModalTrueRM] = useState('');
  const [tmModalPercent, setTmModalPercent] = useState(String(DEFAULT_TM_PERCENT));

  // Training-max suggestions (shown after saving a workout; user confirms before applying)
  const [tmSuggestions, setTmSuggestions] = useState([]);
  const [showTMSuggestModal, setShowTMSuggestModal] = useState(false);
  const [tmSuggestSelected, setTmSuggestSelected] = useState({}); // index -> bool

  // Cycle rollover (shown when starting a new cycle; user confirms before any TM is written)
  const [rolloverSuggestions, setRolloverSuggestions] = useState([]);
  const [showRolloverModal, setShowRolloverModal] = useState(false);
  const [rolloverSelected, setRolloverSelected] = useState({}); // index -> bool
  const [rolloverEdits, setRolloverEdits] = useState({});       // index -> edited training max
  const [rolloverUntrained, setRolloverUntrained] = useState(0); // TMs with no work logged this cycle

  // Duplicate-exercise merge tool (Manage Exercises): clusterKey -> chosen keeper name
  const [mergeKeeper, setMergeKeeper] = useState({});

  // Charts State
  const [chartType, setChartType] = useState('e1rm');
  const [tmSectionOpen, setTmSectionOpen] = useState(false);
  const [tmFilter, setTmFilter] = useState('');
  const [manageExOpen, setManageExOpen] = useState(false);

  // Autocomplete State
  const [exerciseSuggestions, setExerciseSuggestions] = useState([]);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);

  // Auth & Sync State
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  // Cloud chip. phase is idle until the first upsert settles, then synced, pending, or error.
  const [cloudSync, setCloudSync] = useState({ phase: 'idle', detail: '' });
  const cloudSyncRef = useRef(cloudSync);
  cloudSyncRef.current = cloudSync;
  // SIGNED_OUT (logout, expired session, or signed out elsewhere). The chip stays
  // "Signed out" until the next sign-in. The banner can be dismissed on its own.
  const [sessionEnded, setSessionEnded] = useState(false);
  const [signedOutBanner, setSignedOutBanner] = useState(false);
  // Manage exercises (rename / delete across all logs + PRs)
  const [exRenameTarget, setExRenameTarget] = useState(null); // name being renamed
  const [exRenameValue, setExRenameValue] = useState('');
  const [exFilter, setExFilter] = useState('');
  const saveTimeoutRef = useRef(null);

  // Rest Timer: global, timestamp-based (not tick-decremented) so it survives backgrounding
  // without drifting, and persisted to localStorage so it survives a refresh.
  const [restDuration, setRestDuration] = useState(90);
  const [restTimer, setRestTimer] = useState(null); // { exIdx, setIdx, exName, endsAt, running, remainingMs }
  const [restMuted, setRestMuted] = useState(() => {
    try { return localStorage.getItem('rest-timer-muted') === 'true'; } catch { return false; }
  });
  const [restTick, setRestTick] = useState(0); // bumped every second while running, just to force a re-render
  const restAudioCtxRef = useRef(null);
  const restMutedRef = useRef(restMuted);
  restMutedRef.current = restMuted;

  const ensureRestAudioCtx = () => {
    try {
      if (!restAudioCtxRef.current) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) restAudioCtxRef.current = new Ctx();
      }
      if (restAudioCtxRef.current && restAudioCtxRef.current.state === 'suspended') {
        restAudioCtxRef.current.resume();
      }
    } catch { /* no audio support: vibrate-only fallback below */ }
  };

  const playRestBeep = () => {
    const ctx = restAudioCtxRef.current;
    if (!ctx || restMutedRef.current) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.32);
    } catch { /* ignore */ }
  };

  // exName/durationSeconds let callers (manual button, auto-start-on-set-complete) label the
  // timer and pick a duration without the timer needing to know about the exercise list.
  // setIdx anchors the timer to a specific set row for inline rendering; null = not anchored
  // to a specific set (used by the manual "Start Rest" button), which falls back to the
  // sticky-bar chip instead of an inline placement.
  const startRestTimer = (exIdx, setIdx, exName, durationSeconds) => {
    ensureRestAudioCtx();
    const seconds = durationSeconds ?? restDuration;
    setRestTimer({ exIdx, setIdx, exName, endsAt: Date.now() + seconds * 1000, running: true });
  };

  const pauseResumeRestTimer = () => {
    setRestTimer(prev => {
      if (!prev) return prev;
      if (prev.running) {
        return { ...prev, running: false, remainingMs: Math.max(0, prev.endsAt - Date.now()) };
      }
      return { ...prev, running: true, endsAt: Date.now() + Math.max(0, prev.remainingMs ?? 0) };
    });
  };

  const stopRestTimer = () => {
    setRestTimer(null);
  };

  const adjustRestTimer = (deltaSeconds) => {
    setRestTimer(prev => {
      if (!prev) return prev;
      if (prev.running) {
        return { ...prev, endsAt: prev.endsAt + deltaSeconds * 1000 };
      }
      return { ...prev, remainingMs: Math.max(0, (prev.remainingMs ?? 0) + deltaSeconds * 1000) };
    });
  };

  const adjustRestDuration = (deltaSeconds) => {
    setRestDuration(prev => Math.max(15, prev + deltaSeconds));
  };

  const restRemainingMs = restTimer
    ? (restTimer.running ? Math.max(0, restTimer.endsAt - Date.now()) : Math.max(0, restTimer.remainingMs ?? 0))
    : 0;
  const restRemainingSeconds = Math.ceil(restRemainingMs / 1000);

  // Session clock: wall-clock anchored like the rest timer above, so locking the phone or
  // reloading the page never drifts elapsed time. `logKey` ties a persisted timer to the day it
  // belongs to, and `seeded` marks a paused clock loaded from a saved log's recorded duration.
  const [sessionTimer, setSessionTimer] = useState(null); // { logKey, startedAt, accumulatedMs, running, seeded }
  const [sessionTick, setSessionTick] = useState(0);

  const sessionElapsedMs = elapsedSessionMs(sessionTimer, Date.now());

  const startSessionFor = (logKey, savedDurationSeconds) => {
    setSessionTimer(prev => {
      if (prev && prev.logKey === logKey) return prev;
      return createSessionTimer(logKey, { savedDurationSeconds });
    });
  };

  const pauseResumeSession = () => {
    setSessionTimer(prev => toggleSessionTimer(prev, Date.now()));
  };

  const resetSession = () => {
    setSessionTimer(prev => resetSessionTimer(prev, Date.now()));
  };

  // Auth listener
  React.useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    const hash = window.location.hash || '';
    if (hash.includes('type=recovery')) {
      setAuthMode('recovery');
      setShowAuthModal(true);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      setAuthLoading(false);
    }).catch(() => {
      setAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setUser(session?.user ?? null);
        if (event === 'PASSWORD_RECOVERY') {
          setAuthMode('recovery');
          setShowAuthModal(true);
          setAuthError('');
          setAuthNotice('');
        }
        // The session ending used to update `user` and stop. Surface it: the header
        // chip switches to Signed out, and a banner explains that cloud sync is off.
        // SIGNED_IN also fires when a stored session is recovered on load, so this
        // does not clear the chip. The next upsert sets Synced or Error on its own.
        if (event === 'SIGNED_OUT') {
          setSessionEnded(true);
          setSignedOutBanner(true);
        } else if (session?.user) {
          setSessionEnded(false);
          setSignedOutBanner(false);
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const seedBlockMetadata = (rawMeta, logs, activeBlock) => {
    const merged = { ...(rawMeta && typeof rawMeta === 'object' ? rawMeta : {}) };
    [1, activeBlock].forEach(b => {
      if (!merged[b]) merged[b] = { name: `Block ${b}`, startDate: earliestDateForBlock(logs, b) || todayLocalISO() };
    });
    return merged;
  };

  // Load from localStorage helper
  const loadFromLocalStorage = () => {
    try {
      const logs = localStorage.getItem('workout-logs');
      const savedBlocks = localStorage.getItem('workout-blocks');
      const savedPRs = localStorage.getItem('personal-records');
      const savedCurrentBlock = localStorage.getItem('current-block');
      const savedBlockMetadata = localStorage.getItem('block-metadata');

      const rawLogs = logs ? JSON.parse(logs) : {};
      const parsedLogs = isPlainObject(rawLogs) ? rawLogs : {};

      setWorkoutLogs(parsedLogs);
      const rawBlocks = savedBlocks ? JSON.parse(savedBlocks) : null;
      const parsedBlocks = Array.isArray(rawBlocks) && rawBlocks.length > 0 ? rawBlocks : null;
      if (parsedBlocks) setBlocks(parsedBlocks);

      const rawMeta = savedBlockMetadata ? JSON.parse(savedBlockMetadata) : null;
      const parsedBlockMetadata = isPlainObject(rawMeta) ? rawMeta : null;

      // Clamp the restored block forward to the highest block with any data.
      const highestBlock = highestBlockNumber(parsedLogs, parsedBlockMetadata);
      const storedBlock = savedCurrentBlock ? parseInt(savedCurrentBlock, 10) || 1 : 1;
      const parsedBlock = Math.max(storedBlock, highestBlock);
      setCurrentBlock(parsedBlock);

      const merged = seedBlockMetadata(parsedBlockMetadata, parsedLogs, parsedBlock);
      setBlockMetadata(merged);
      localStorage.setItem('block-metadata', JSON.stringify(merged));

      setCurrentWeek(resolveStartWeek(
        parsedBlock, parsedLogs, parsedBlocks?.[0]?.template,
        merged[parsedBlock]?.currentWeek ?? readWeekMirror(parsedBlock),
        parsedBlocks?.[0]?.weeks
      ));

      if (savedPRs) {
        setPersonalRecords(JSON.parse(savedPRs));
      } else if (Object.keys(parsedLogs).length > 0) {
        setPersonalRecords(migrateHistoricalPRs(parsedLogs));
      }

      const savedTM = localStorage.getItem('training-maxes');
      if (savedTM) {
        const parsedTM = JSON.parse(savedTM);
        if (isPlainObject(parsedTM)) setTrainingMaxes(parsedTM);
      }
    } catch (error) {
      console.error('Error loading saved data');
    }
  };

  // Load from Supabase cloud data helper
  const loadFromCloud = (data) => {
    const parsedLogs = isPlainObject(data.workout_logs) ? data.workout_logs : {};
    setWorkoutLogs(parsedLogs);
    const validBlocks = Array.isArray(data.blocks) && data.blocks.length > 0 ? data.blocks : null;
    if (validBlocks) setBlocks(validBlocks);

    const cloudMeta = isPlainObject(data.block_metadata) ? data.block_metadata : {};
    const highestBlock = highestBlockNumber(parsedLogs, cloudMeta);
    const parsedBlock = Math.max(parseInt(data.current_block, 10) || 1, highestBlock);
    setCurrentBlock(parsedBlock);

    const merged = seedBlockMetadata(cloudMeta, parsedLogs, parsedBlock);
    setBlockMetadata(merged);

    setCurrentWeek(resolveStartWeek(
      parsedBlock, parsedLogs, validBlocks?.[0]?.template,
      merged[parsedBlock]?.currentWeek ?? readWeekMirror(parsedBlock),
      validBlocks?.[0]?.weeks
    ));

    let resolvedPRs = {};
    if (isPlainObject(data.personal_records) && Object.keys(data.personal_records).length > 0) {
      resolvedPRs = data.personal_records;
      setPersonalRecords(resolvedPRs);
    } else if (Object.keys(parsedLogs).length > 0) {
      resolvedPRs = migrateHistoricalPRs(parsedLogs);
      setPersonalRecords(resolvedPRs);
    }

    if (isPlainObject(data.training_maxes) && Object.keys(data.training_maxes).length > 0) {
      setTrainingMaxes(data.training_maxes);
    }

    // Cache in localStorage
    try {
      localStorage.setItem('workout-logs', JSON.stringify(parsedLogs));
      if (validBlocks) localStorage.setItem('workout-blocks', JSON.stringify(validBlocks));
      localStorage.setItem('personal-records', JSON.stringify(resolvedPRs));
      localStorage.setItem('current-block', JSON.stringify(parsedBlock));
      localStorage.setItem('block-metadata', JSON.stringify(merged));
      if (isPlainObject(data.training_maxes)) localStorage.setItem('training-maxes', JSON.stringify(data.training_maxes));
    } catch (e) {
      console.error('Error caching to localStorage:', e);
    }
  };

  // Does this browser already have a workout template or logs cached locally?
  // Used to decide whether to show first-run onboarding: never fires for a returning user.
  const hasStoredData = () => {
    try {
      const logs = localStorage.getItem('workout-logs');
      if (logs) {
        const parsedLogs = JSON.parse(logs);
        if (isPlainObject(parsedLogs) && Object.keys(parsedLogs).length > 0) return true;
      }
      const blocksRaw = localStorage.getItem('workout-blocks');
      if (blocksRaw) {
        const parsedBlocks = JSON.parse(blocksRaw);
        if (Array.isArray(parsedBlocks) && parsedBlocks.length > 0) return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  // Load data on mount or when user changes
  React.useEffect(() => {
    const loadData = async () => {
      setDataLoaded(false);
      if (import.meta.env.VITE_TEST_HOOKS === '1') {
        try {
          if (localStorage.getItem('__wt_verify_slow_load') === '1') {
            await new Promise(r => setTimeout(r, 450));
          }
        } catch { /* ignore */ }
      }
      let hadData = hasStoredData();

      if (user && supabase) {
        try {
          const { data, error } = await supabase
            .from('user_data')
            .select('*')
            .eq('id', user.id)
            .single();

          if (error && error.code === 'PGRST116') {
            // No row exists yet: load local data, it will auto-sync to cloud
            await supabase.from('user_data').insert({ id: user.id });
            loadFromLocalStorage();
          } else if (error) {
            throw error;
          } else {
            // Prefer cloud data: unless this device has a committed save the cloud never
            // confirmed (see SYNC_PENDING_KEY). Then local is newer: load it, and the autosave
            // effect pushes it up and clears the marker.
            const hasCloudData = data.workout_logs && Object.keys(data.workout_logs).length > 0;
            const localIsAhead = hadData && (readSyncPending() || '').startsWith(`${user.id}|`);
            if (hasCloudData && !localIsAhead) {
              loadFromCloud(data);
              hadData = true;
            } else {
              loadFromLocalStorage();
            }
          }
        } catch (error) {
          // No internet or Supabase error: silently fall back to local
          console.error('Error loading from Supabase:', error);
          loadFromLocalStorage();
        }
      } else {
        // Not logged in - use localStorage
        loadFromLocalStorage();
      }

      setDataLoaded(true);

      // First-run onboarding: only for a browser/account with no template and no logs at all,
      // and only once ever (the flag survives so re-opening the app never re-triggers it).
      if (!hadData && !localStorage.getItem('onboarding-complete')) {
        setShowOnboarding(true);
      }
    };

    if (!authLoading) {
      loadData();
    }
  }, [user, authLoading]);

  // Save data
  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('workout-logs', JSON.stringify(workoutLogs));
      } catch (error) {
        console.error('Error saving:', error);
      }
    }
  }, [workoutLogs, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('workout-blocks', JSON.stringify(blocks));
      } catch (error) {
        console.error('Error saving:', error);
      }
    }
  }, [blocks, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('personal-records', JSON.stringify(personalRecords));
      } catch (error) {
        console.error('Error saving personal records:', error);
      }
    }
  }, [personalRecords, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('training-maxes', JSON.stringify(trainingMaxes));
      } catch (error) {
        console.error('Error saving training maxes:', error);
      }
    }
  }, [trainingMaxes, dataLoaded]);

  // Auto training maxes (v3.2): every logged strength exercise gets a TM, and auto TMs follow new e1RMs.
  React.useEffect(() => {
    if (!dataLoaded) return;
    setTrainingMaxes(prev => buildAutoTrainingMaxes(workoutLogs, prev, todayLocalISO()).map);
  }, [workoutLogs, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('current-block', JSON.stringify(currentBlock));
      } catch (error) {
        console.error('Error saving current block:', error);
      }
    }
  }, [currentBlock, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded) {
      try {
        localStorage.setItem('block-metadata', JSON.stringify(blockMetadata));
      } catch (error) {
        console.error('Error saving block metadata:', error);
      }
    }
  }, [blockMetadata, dataLoaded]);

  // Remember which week this cycle is on. Stored inside the block's metadata entry so it rides
  // the existing block_metadata JSONB column (no Supabase migration), plus a scalar mirror so
  // the week survives even if that map is lost. The functional updater means this effect does
  // not depend on blockMetadata and cannot loop: it returns `prev` untouched when unchanged.
  // It also self-heals a missing entry for the active cycle, which is what kept
  // highestBlockWithData behind currentBlock and made the Save button disappear.
  React.useEffect(() => {
    if (!dataLoaded) return;
    setBlockMetadata(prev => {
      const entry = prev[currentBlock] || { name: `Block ${currentBlock}`, startDate: todayLocalISO() };
      if (entry.currentWeek === currentWeek) return prev;
      return { ...prev, [currentBlock]: { ...entry, currentWeek } };
    });
    try {
      localStorage.setItem('current-week', JSON.stringify({ block: currentBlock, week: currentWeek }));
    } catch { /* quota: the metadata copy is the source of truth anyway */ }
  }, [currentBlock, currentWeek, dataLoaded]);

  // Debounced save to Supabase. A failed fetch while a save is waiting stays Pending
  // (the chip retries on reconnect). An API rejection, code and all, is Error.
  const upsertToSupabase = useCallback(async () => {
    // dataLoaded guards the empty initial state. A reconnect poll must not upload
    // that blank state over a save that is still being read from storage.
    if (!user || !supabase || !dataLoaded) return;
    const pendingToken = readSyncPending(); // captured before the request so a later save isn't cleared by it
    try {
      const { error } = await supabase
        .from('user_data')
        .upsert({
          id: user.id,
          workout_logs: workoutLogs,
          blocks: blocks,
          personal_records: personalRecords,
          current_block: currentBlock,
          block_metadata: blockMetadata,
          training_maxes: trainingMaxes
        });

      if (error) throw error;
      clearSyncPending(pendingToken);
      if (syncMarkerFor(user.id, readSyncPending())) setCloudSync({ phase: 'pending', detail: '' });
      else setCloudSync({ phase: 'synced', detail: '' });
    } catch (error) {
      console.error('Error saving to Supabase:', error);
      const offline = isOfflineSyncError(error, typeof navigator === 'undefined' ? true : navigator.onLine);
      const waiting = syncMarkerFor(user.id, pendingToken)
        || syncMarkerFor(user.id, readSyncPending())
        || cloudSyncRef.current.phase === 'pending';
      if (offline && waiting) {
        setCloudSync({ phase: 'pending', detail: '' });
      } else if (!offline) {
        const detail = String(error?.message || 'Cloud save failed').slice(0, 180);
        setCloudSync({ phase: 'error', detail });
      }
    }
  }, [user, dataLoaded, workoutLogs, blocks, personalRecords, currentBlock, blockMetadata, trainingMaxes]);

  const saveToSupabase = useCallback(() => {
    if (!user || !supabase || !dataLoaded) return;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      upsertToSupabase();
    }, 1000);
  }, [user, dataLoaded, upsertToSupabase]);

  // Trigger Supabase sync when data changes
  React.useEffect(() => {
    saveToSupabase();
  }, [saveToSupabase]);

  // Flush any pending cloud save immediately when the tab is hidden/closed,
  // since the 1s debounce timer can get frozen before it fires on mobile.
  React.useEffect(() => {
    const flushPendingSave = () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
        upsertToSupabase();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushPendingSave);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushPendingSave);
    };
  }, [upsertToSupabase]);

  // A save that landed locally but not in the cloud should read Pending as soon as
  // the account is known, before the debounced upsert returns.
  React.useEffect(() => {
    if (!user) return;
    if (syncMarkerFor(user.id, readSyncPending())) {
      setCloudSync(prev => (prev.phase === 'error' ? prev : { phase: 'pending', detail: '' }));
    }
  }, [user]);

  // Reconnect: the online event retries a Pending save. A short poll covers browsers
  // that never fire that event. An Error (the server rejected the row) is not retried
  // from here; the chip itself is the retry control.
  React.useEffect(() => {
    if (!user || !supabase) return undefined;
    const retryIfWaiting = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (cloudSyncRef.current.phase === 'error') return;
      const waiting = cloudSyncRef.current.phase === 'pending' || syncMarkerFor(user.id, readSyncPending());
      if (waiting) upsertToSupabase();
    };
    window.addEventListener('online', retryIfWaiting);
    const timer = setInterval(retryIfWaiting, 2000);
    return () => {
      window.removeEventListener('online', retryIfWaiting);
      clearInterval(timer);
    };
  }, [user, supabase, upsertToSupabase]);

  // Rest timer tick: re-renders every second while running so the countdown display (computed
  // from endsAt/Date.now() at render time, not decremented here) stays live. Also fires the
  // completion vibrate/beep exactly once, when remaining first reaches zero.
  React.useEffect(() => {
    if (!restTimer || !restTimer.running) return;

    const id = setInterval(() => {
      const remaining = Math.max(0, restTimer.endsAt - Date.now());
      if (remaining <= 0) {
        setRestTimer(prev => (prev && prev.running) ? { ...prev, running: false, remainingMs: 0 } : prev);
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        playRestBeep();
      } else {
        setRestTick(t => t + 1);
      }
    }, 1000);

    return () => clearInterval(id);
  }, [restTimer?.running, restTimer?.exIdx, restTimer?.setIdx, restTimer?.endsAt]);

  // Recompute immediately when the phone unlocks or tab regains visibility. Since both timers
  // are derived from wall-clock timestamps, unlocking settles an already-expired rest timer right
  // away and nudges the session display without relying on background intervals.
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setRestTimer(prev => {
          if (prev && prev.running && prev.endsAt <= Date.now()) {
            return { ...prev, running: false, remainingMs: 0 };
          }
          return prev;
        });
        setRestTick(t => t + 1);
        setSessionTick(t => t + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Session-clock tick: forces a re-render every second while running so the elapsed display
  // (computed from startedAt/accumulatedMs at render time) stays live while the screen is awake.
  React.useEffect(() => {
    if (!sessionTimer || !sessionTimer.running) return;
    const id = setInterval(() => setSessionTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, [sessionTimer?.running, sessionTimer?.startedAt]);

  // Persist the session clock across refresh/lock/close and rehydrate via restoreSessionTimer.
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('workout-session-timer');
      if (!saved) return;
      const restored = restoreSessionTimer(JSON.parse(saved), Date.now());
      if (restored) setSessionTimer(restored);
      else localStorage.removeItem('workout-session-timer');
    } catch { /* ignore malformed/unavailable storage */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    try {
      if (sessionTimer) {
        localStorage.setItem('workout-session-timer', JSON.stringify(sessionTimer));
      } else {
        localStorage.removeItem('workout-session-timer');
      }
    } catch { /* ignore quota errors */ }
  }, [sessionTimer]);

  // Persist the rest timer across refresh/close. Restore it on mount, dropping it if stale (the
  // page was closed for more than 10 minutes) rather than showing a wildly wrong countdown.
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('rest-timer');
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed._savedAt !== 'number' || Date.now() - parsed._savedAt > 10 * 60 * 1000) {
        localStorage.removeItem('rest-timer');
        return;
      }
      delete parsed._savedAt;
      setRestTimer(parsed);
    } catch { /* ignore malformed/unavailable storage */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    try {
      if (restTimer) {
        localStorage.setItem('rest-timer', JSON.stringify({ ...restTimer, _savedAt: Date.now() }));
      } else {
        localStorage.removeItem('rest-timer');
      }
    } catch { /* ignore quota errors */ }
  }, [restTimer]);

  React.useEffect(() => {
    try { localStorage.setItem('rest-timer-muted', String(restMuted)); } catch { /* ignore */ }
  }, [restMuted]);

  // --- Draft autosave (workout-drafts) ---
  // Everything typed on the logging screen lives only in `exercises` state until Save Workout is
  // pressed. Autosave a debounced draft per logKey so an accidental X / refresh / crash doesn't
  // lose the session; Save Workout deletes the draft for that key once it actually commits.
  const readDrafts = () => {
    try {
      const raw = localStorage.getItem('workout-drafts');
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };

  // Single chokepoint for every draft write, so bumping draftsVersion here is enough to make
  // the (non-reactive) localStorage drafts observable by the calendar's recovery banner.
  const writeDraftsObject = (drafts) => {
    try { localStorage.setItem('workout-drafts', JSON.stringify(drafts)); } catch { /* quota exceeded: drop silently */ }
    setDraftsVersion(v => v + 1);
  };

  const pruneOldDrafts = (drafts) => {
    // 60 days, not 14: a draft is the only copy of an unsaved session, and a silent two-week
    // delete is how one disappears while the user is still trying to get it committed.
    const cutoff = Date.now() - 60 * 24 * 60 * 60 * 1000;
    const next = {};
    Object.entries(drafts).forEach(([k, v]) => { if (v?.savedAt && v.savedAt >= cutoff) next[k] = v; });
    return next;
  };

  const currentLogKey = selectedDay ? `block${currentBlock}-week${currentWeek}-${selectedDay}` : null;

  const saveDraftNow = () => {
    if (!currentLogKey) return;
    const drafts = pruneOldDrafts(readDrafts());
    const savedAt = Date.now();
    drafts[currentLogKey] = { date: logDate, exercises, savedAt };
    writeDraftsObject(drafts);
    setDraftSavedAt(savedAt);
    setDraftSaving(false);
  };

  const deleteDraft = (logKey) => {
    const drafts = readDrafts();
    if (drafts[logKey]) {
      delete drafts[logKey];
      writeDraftsObject(drafts);
    }
  };

  // Plans: exercises set up for a future day that hasn't been trained yet: distinct from a log
  // (a real, completed workout) and from a draft (in-progress edits to whichever day is open).
  // Ride the existing block_metadata JSONB, same precedent as currentWeek/trainingMaxSnapshot, so
  // plans need no Supabase migration and export/import/cloud sync pick them up for free.
  const getPlan = (block, week, day) => blockMetadata[block]?.plans?.[`week${week}-${day}`] || null;

  const savePlan = (block, week, day, planExercises) => {
    const key = `week${week}-${day}`;
    setBlockMetadata(prev => {
      const entry = prev[block] || { name: `Block ${block}`, startDate: todayLocalISO() };
      return {
        ...prev,
        [block]: { ...entry, plans: { ...(entry.plans || {}), [key]: { exercises: planExercises, savedAt: Date.now() } } }
      };
    });
  };

  const deletePlan = (block, week, day) => {
    const key = `week${week}-${day}`;
    setBlockMetadata(prev => {
      const entry = prev[block];
      if (!entry?.plans?.[key]) return prev;
      const nextPlans = { ...entry.plans };
      delete nextPlans[key];
      return { ...prev, [block]: { ...entry, plans: nextPlans } };
    });
  };

  const timeAgo = (ms) => {
    if (!ms) return 'a moment ago';
    const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (seconds < 10) return 'just now';
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    return days === 1 ? 'yesterday' : `${days} days ago`;
  };

  // Clear a success notice on its own; errors stay until dismissed.
  React.useEffect(() => {
    if (saveNotice?.kind !== 'success') return;
    const t = setTimeout(() => setSaveNotice(null), 4000);
    return () => clearTimeout(t);
  }, [saveNotice]);

  React.useEffect(() => {
    if (importNotice?.kind !== 'success') return;
    const t = setTimeout(() => setImportNotice(null), 8000);
    return () => clearTimeout(t);
  }, [importNotice]);

  // Drafts that were never committed: the sessions a user would call "lost". Keyed off
  // draftsVersion because localStorage isn't reactive.
  const uncommittedDrafts = useMemo(() => Object.entries(readDrafts())
    .map(([key, d]) => ({ key, ...parseLogKey(key), ...d }))
    .filter(d => d.block && !workoutLogs[d.key] && d.exercises?.length > 0)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workoutLogs, draftsVersion]);

  // Prune stale drafts once on mount
  React.useEffect(() => {
    writeDraftsObject(pruneOldDrafts(readDrafts()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resume after a reload: phones routinely reload the page while it sits behind a locked
  // screen mid-workout. If a session clock is still running for a day in this cycle whose draft
  // has sets checked off and was touched in the last 3 hours, go straight back into that day
  // instead of the Calendar. This never STARTS a clock (startSessionFor leaves a timer with the
  // same logKey untouched), so the "don't auto-open on launch" rule still holds for every
  // ordinary launch. Runs once per page load.
  React.useEffect(() => {
    if (!dataLoaded || autoResumeTriedRef.current) return;
    autoResumeTriedRef.current = true;
    if (view !== 'calendar' || !sessionTimer?.running || sessionTimer.seeded) return;
    const slot = parseLogKey(sessionTimer.logKey);
    if (!slot || slot.block !== currentBlock || workoutLogs[sessionTimer.logKey]) return;
    const draft = readDrafts()[sessionTimer.logKey];
    if (!draft || !draft.savedAt || Date.now() - draft.savedAt > 3 * 60 * 60 * 1000) return;
    if (!(draft.exercises || []).some(ex => (ex.sets || []).some(s => s.completed))) return;
    loadDayIntoLogView(slot.day, { week: slot.week });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLoaded]);

  // Debounced draft write: skipped until the exercises/date actually differ from what the day
  // was opened with, so simply opening and closing a log without editing it writes nothing.
  React.useEffect(() => {
    if (view !== 'log' || !currentLogKey) return;
    const snapshot = JSON.stringify({ exercises, logDate });
    if (openedSnapshotRef.current === null) {
      openedSnapshotRef.current = snapshot;
      return;
    }
    if (snapshot === openedSnapshotRef.current) return;

    setDraftSaving(true);
    if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
    draftDebounceRef.current = setTimeout(() => {
      draftDebounceRef.current = null;
      saveDraftNow();
    }, 500);

    return () => {
      if (draftDebounceRef.current) {
        clearTimeout(draftDebounceRef.current);
        draftDebounceRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercises, logDate, view, currentLogKey]);

  // Flush a pending draft write immediately when the tab is hidden/closed: the 500ms debounce
  // can get frozen before it fires on mobile.
  React.useEffect(() => {
    const flushDraft = () => {
      if (draftDebounceRef.current) {
        clearTimeout(draftDebounceRef.current);
        draftDebounceRef.current = null;
        saveDraftNow();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDraft();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushDraft);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushDraft);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLogKey, logDate, exercises]);

  // Native "leave site?" prompt only while a debounced draft write hasn't landed yet (~500ms window) -
  // switching app tabs (Calendar/Progress/Template) never hits this since it doesn't unload the page.
  React.useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (draftDebounceRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Refresh the "N min ago" footer text periodically without re-running the autosave logic
  React.useEffect(() => {
    if (view !== 'log') return;
    const id = setInterval(() => setFooterTick(t => t + 1), 30000);
    return () => clearInterval(id);
  }, [view]);

  // Whenever a day's log is opened, expand the first exercise that still has an unchecked set -
  // so coming back mid-workout (from another tab, a restored draft, or a reload) lands on the
  // exercise you're actually on, not exercise 1. Falls back to the first exercise when nothing
  // is checked off yet, or everything is.
  React.useEffect(() => {
    if (view !== 'log') return;
    const firstUnfinished = exercises.findIndex(ex => (ex.sets || []).some(s => !s.completed));
    setExpandedExIdx(firstUnfinished === -1 ? 0 : firstUnfinished);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedDay]);

  const calculateEstimated1RM = estimate1RM;
  const lookupTrainingMax = (exerciseName) => lookupTM(trainingMaxes, exerciseName);
  const getPercentageWeight = (exerciseName, percentage) => getPctWeight(trainingMaxes, exerciseName, percentage);

  const saveTrainingMax = (exerciseName, true1RM, pct = DEFAULT_TM_PERCENT) => {
    setTrainingMaxes(prev => foldTrainingMax(prev, exerciseName, true1RM, pct, todayLocalISO(), { historySource: 'manual' }));
  };

  // Shared helper so both renameExercise and mergeExercises keep plans, TM snapshots, template
  // links, and in-progress drafts in sync.
  const relabelMetadataAndDrafts = (sources, toName) => {
    setBlocks(prev => {
      const nb = structuredClone(prev);
      Object.values(nb[0]?.template || {}).forEach(day =>
        (day.exercises || []).forEach(ex => {
          if (sources.has(ex.name)) ex.name = toName;
          if (sources.has(ex.tmLink)) ex.tmLink = toName;
        })
      );
      return nb;
    });
    setBlockMetadata(prev => {
      const updated = { ...prev };
      Object.entries(updated).forEach(([blockKey, meta]) => {
        if (!meta) return;
        let nextMeta = meta;
        const plans = meta.plans;
        if (plans) {
          const newPlans = {};
          Object.entries(plans).forEach(([pk, plan]) => {
            newPlans[pk] = {
              ...plan,
              exercises: (plan.exercises || []).map(ex =>
                sources.has(ex.name) ? { ...ex, name: toName } : ex
              )
            };
          });
          nextMeta = { ...nextMeta, plans: newPlans };
        }
        const snap = meta.trainingMaxSnapshot;
        if (snap) {
          const newSnap = { ...snap };
          sources.forEach(src => {
            if (newSnap[src]) {
              newSnap[toName] = { ...newSnap[src], ...(newSnap[toName] || {}) };
              delete newSnap[src];
            }
          });
          nextMeta = { ...nextMeta, trainingMaxSnapshot: newSnap };
        }
        if (nextMeta !== meta) updated[blockKey] = nextMeta;
      });
      return updated;
    });
    const drafts = readDrafts();
    let draftsTouched = false;
    Object.values(drafts).forEach(draft => {
      (draft.exercises || []).forEach(ex => {
        if (sources.has(ex.name)) {
          ex.name = toName;
          draftsTouched = true;
        }
      });
    });
    if (draftsTouched) writeDraftsObject(drafts);
  };

  const renameExercise = (oldName, newName) => {
    if (!newName.trim() || newName.trim() === oldName) return;
    const n = newName.trim();
    const conflict = allKnownExerciseNames.find(
      k => k.toLowerCase().trim() === n.toLowerCase() && k !== oldName
    );
    if (conflict) {
      mergeExercises([oldName], conflict);
      return;
    }
    setWorkoutLogs(prev => {
      const updated = {};
      Object.entries(prev).forEach(([key, log]) => {
        updated[key] = {
          ...log,
          exercises: log.exercises?.map(ex =>
            ex.name === oldName ? { ...ex, name: n } : ex
          ) || []
        };
      });
      return updated;
    });
    setPersonalRecords(prev => {
      if (!prev[oldName]) return prev;
      const updated = { ...prev };
      updated[n] = updated[oldName];
      delete updated[oldName];
      return updated;
    });
    setTrainingMaxes(prev => {
      if (!prev[oldName]) return prev;
      const updated = { ...prev };
      updated[n] = updated[oldName];
      delete updated[oldName];
      return updated;
    });
    relabelMetadataAndDrafts(new Set([oldName]), n);
    if (selectedExerciseHistory === oldName) setSelectedExerciseHistory(n);
  };

  const deleteExercise = (name) => {
    setWorkoutLogs(prev => {
      const updated = {};
      Object.entries(prev).forEach(([key, log]) => {
        const filtered = log.exercises?.filter(ex => ex.name !== name) || [];
        updated[key] = { ...log, exercises: filtered };
      });
      return updated;
    });
    setPersonalRecords(prev => {
      const updated = { ...prev };
      delete updated[name];
      return updated;
    });
    setTrainingMaxes(prev => {
      const updated = { ...prev };
      delete updated[name];
      return updated;
    });
  };

  const checkForPRs = (exerciseName, sets, date, exerciseType = 'strength') =>
    checkPRsForExercise(personalRecords, exerciseName, sets, date, exerciseType);

  // Version 2.1. trainingMaxes are included so a restore keeps % of TM auto-fill.
  const currentExportPayload = (exportDate) => buildExportPayload({
    workoutLogs,
    blocks,
    personalRecords,
    currentBlock,
    blockMetadata,
    trainingMaxes,
  }, exportDate);

  const exportData = () => {
    const jsonString = JSON.stringify(currentExportPayload(new Date().toISOString()), null, 2);
    const downloaded = downloadJsonFile(jsonString, `workout-tracker-backup-${todayLocalISO()}.json`);
    if (downloaded) return;
    navigator.clipboard.writeText(jsonString).then(() => {
      setImportNotice({ kind: 'success', message: 'Download failed. The backup was copied to the clipboard.' });
    }).catch(() => {
      setImportNotice({ kind: 'error', message: 'Could not download or copy the backup.' });
    });
  };

  const applyImportedBackup = (data) => {
    if (Object.prototype.hasOwnProperty.call(data, 'workoutLogs')) setWorkoutLogs(data.workoutLogs);
    if (Object.prototype.hasOwnProperty.call(data, 'blocks')) setBlocks(data.blocks);
    if (Object.prototype.hasOwnProperty.call(data, 'blockMetadata')) setBlockMetadata(data.blockMetadata);
    if (Object.prototype.hasOwnProperty.call(data, 'currentBlock')) setCurrentBlock(data.currentBlock);
    if (Object.prototype.hasOwnProperty.call(data, 'trainingMaxes')) setTrainingMaxes(data.trainingMaxes);
    if (Object.prototype.hasOwnProperty.call(data, 'personalRecords')) {
      setPersonalRecords(data.personalRecords);
    } else if (data.workoutLogs && typeof data.workoutLogs === 'object') {
      // Older exports omitted personal records. Rebuild them from the logs instead of wiping them.
      setPersonalRecords(migrateHistoricalPRs(data.workoutLogs));
    }
    // The week effect writes currentWeek back onto the active cycle. Set it from the file
    // first so that write is a no-op and the imported metadata stays byte-for-byte.
    const week = currentWeekFromBackup(data);
    if (week) setCurrentWeek(week);
    if (user?.id) markSyncPending(user.id);
  };

  const confirmImport = () => {
    if (!importReview || importBusyRef.current) return;
    importBusyRef.current = true;
    try {
      const backup = currentExportPayload(new Date().toISOString());
      const jsonString = JSON.stringify(backup, null, 2);
      let stored = false;
      try {
        localStorage.setItem(PRE_IMPORT_BACKUP_KEY, jsonString);
        stored = true;
      } catch { /* quota: the download below is the other copy */ }
      const downloaded = downloadJsonFile(jsonString, `workout-tracker-pre-import-${todayLocalISO()}.json`);
      if (!stored && !downloaded) {
        setImportNotice({
          kind: 'error',
          message: 'Import cancelled because the current data could not be backed up.',
        });
        return;
      }
      applyImportedBackup(importReview.data);
      const done = importReview.onSuccess;
      setImportReview(null);
      const where = stored && downloaded
        ? 'A copy of your previous data was downloaded and kept in this browser.'
        : stored
          ? 'A copy of your previous data was kept in this browser.'
          : 'A copy of your previous data was downloaded.';
      setImportNotice({ kind: 'success', message: `Backup imported. ${where}` });
      if (done) done();
    } finally {
      importBusyRef.current = false;
    }
  };

  const importData = (event, onSuccess) => {
    const input = event.target;
    const file = input.files && input.files[0];
    if (input) input.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      setImportReview(null);
      const text = String(e.target?.result ?? '').replace(/^\uFEFF/, '');
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        setImportNotice({ kind: 'error', message: 'Could not read that file as JSON.' });
        return;
      }
      const result = validateBackup(data);
      if (!result.ok) {
        setImportNotice({ kind: 'error', message: result.error });
        return;
      }
      setImportNotice(null);
      setImportReview({
        counts: result.counts,
        data,
        fileName: file.name,
        onSuccess,
      });
    };
    reader.onerror = () => {
      setImportNotice({ kind: 'error', message: 'Could not read that file.' });
    };
    reader.readAsText(file);
  };

  const closeAuthModal = () => {
    setShowAuthModal(false);
    setAuthError('');
    setAuthNotice('');
    setAuthMode('login');
  };

  // Auth handlers. Sign-up is refused before any network call when the build
  // flag is not exactly "true", even if the form was opened another way.
  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');

    const form = e.currentTarget;
    const email = readFormField(form, 'email', authEmail).trim();
    const password = readFormField(form, 'password', authPassword);
    setAuthEmail(email);
    if (form.elements?.namedItem?.('password')) setAuthPassword(password);

    if (authMode === 'signup' && !isSignupAllowed()) {
      setAuthError('Sign up is not available.');
      return;
    }

    if (!supabase) {
      setAuthError('Cloud sync not configured');
      return;
    }

    try {
      if (authMode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        setShowAuthModal(false);
        setAuthEmail('');
        setAuthPassword('');
        setAuthMode('login');
      } else if (authMode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: passwordResetRedirectUrl(),
        });
        if (error) throw error;
        setAuthNotice('Check your email for a password reset link.');
      } else if (authMode === 'recovery') {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        if ((window.location.hash || '').includes('type=recovery')) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        setAuthPassword('');
        setAuthMode('login');
        setShowAuthModal(false);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        setShowAuthModal(false);
        setAuthEmail('');
        setAuthPassword('');
      }
    } catch (error) {
      setAuthError(error.message || 'Something went wrong.');
    }
  };

  const handleSetWeek1AsTemplate = () => {
    const allDays = ALL_DAYS;
    const hasData = allDays.some(day =>
      workoutLogs[`block${currentBlock}-week1-${day}`]?.exercises?.length > 0
    );
    if (!hasData) return;
    if (!window.confirm(
      'Use your Week 1 workouts as the template baseline?\n\nThis updates each day\'s exercises and default % of TM. Weekly progressions you\'ve already set are kept.'
    )) return;

    const newBlocks = structuredClone(blocks);

    allDays.forEach(day => {
      const log = workoutLogs[`block${currentBlock}-week1-${day}`];
      if (!log?.exercises?.length) return;

      const existingDay = newBlocks[0].template[day] || {
        name: day.charAt(0).toUpperCase() + day.slice(1),
        exercises: []
      };

      const newExercises = log.exercises.map(logEx => {
        const exType = logEx.type || 'strength';
        const existingEx = existingDay.exercises.find(t => t.name === logEx.name);

        let percentage;
        let reps = '';

        if (exType === 'strength') {
          const weights = logEx.sets.map(s => parseFloat(s.weight)).filter(w => w > 0);
          const tmKey = existingEx?.tmLink || logEx.name;
          const tm = trainingMaxes[tmKey];
          if (tm && weights.length > 0) {
            const avg = weights.reduce((a, b) => a + b, 0) / weights.length;
            percentage = Math.round(avg / tm.trainingMax * 100);
          }
          reps = logEx.sets[0]?.reps || '';
        } else if (exType === 'tabata') {
          reps = `${logEx.sets[0]?.rounds || 8} rounds`;
        } else if (exType === 'cardio') {
          const s = logEx.sets[0];
          reps = s?.distance ? `${s.distance} ${s.unit || 'miles'}` : '';
        } else if (exType === 'bodyweight') {
          reps = logEx.sets[0]?.reps || '';
        }

        return {
          name: logEx.name,
          ...(exType !== 'strength' && { type: exType }),
          sets: String(logEx.sets.length),
          reps,
          technique: logEx.technique || existingEx?.technique || '',
          rest: existingEx?.rest || '',
          ...(percentage !== undefined && { percentage }),
          ...(existingEx?.tmLink && { tmLink: existingEx.tmLink }),
          ...(existingEx?.weeklyProgression?.length && { weeklyProgression: existingEx.weeklyProgression }),
        };
      });

      newBlocks[0].template[day] = { ...existingDay, exercises: newExercises };
    });

    setBlocks(newBlocks);
  };

  const handleLogout = async () => {
    if (!supabase) return;
    // Logout wipes the local cache. If the last save never reached the cloud, try once more,
    // and if it still hasn't landed, make the user confirm before it's destroyed. The retry is
    // capped at 5s so a hung request on a flaky connection can't leave the button unresponsive.
    if (readSyncPending()) {
      await Promise.race([upsertToSupabase(), new Promise(resolve => setTimeout(resolve, 5000))]);
      if (readSyncPending() && !window.confirm(
        "Your latest workout hasn't synced to the cloud yet. Signing out now will remove it from this device. Sign out anyway?"
      )) return;
    }
    await supabase.auth.signOut();
    setSessionTimer(null);
    stopRestTimer();
    localStorage.removeItem('workout-logs');
    localStorage.removeItem('workout-blocks');
    localStorage.removeItem('personal-records');
    localStorage.removeItem('current-block');
    localStorage.removeItem('current-week');
    localStorage.removeItem('block-metadata');
    localStorage.removeItem('training-maxes');
    localStorage.removeItem('workout-drafts');
    localStorage.removeItem('workout-session-timer');
    localStorage.removeItem('rest-timer');
    localStorage.removeItem(PRE_IMPORT_BACKUP_KEY);
    localStorage.removeItem(SYNC_PENDING_KEY);
  };

  // Days shown on the Calendar: any day defined in the template, or that has a log this week
  // (so a Saturday/Sunday workout: buildable in the Template editor: is reachable here too).
  const visibleDays = useMemo(() => ALL_DAYS.filter(d =>
    blocks[0]?.template?.[d] || workoutLogs[`block${currentBlock}-week${currentWeek}-${d}`]
  ), [blocks, workoutLogs, currentBlock, currentWeek]);

  // The slot to pick up on: drives the "Next up" marker on the calendar. Recomputed from
  // workoutLogs, so it advances on its own the moment a workout is saved.
  const nextUpSlot = useMemo(
    () => getNextUpSlot(currentBlock, workoutLogs, blocks[0]?.template),
    [currentBlock, workoutLogs, blocks]
  );

  const getCurrentTemplate = () => {
    return blocks[0]?.template || {};
  };

  const formatDate = formatLocalDate;

  const getAllExerciseHistory = (exerciseName, excludeLogKey) =>
    getAllExerciseHistoryFromLogs(workoutLogs, exerciseName, excludeLogKey);

  // Reset the Exercise Trend chart's metric to that exercise's type-appropriate default whenever
  // the selected exercise changes: otherwise chartType can be left on a metric ('e1rm', say) that
  // doesn't exist for the newly-selected exercise's type, rendering an empty chart with no
  // highlighted toggle button.
  React.useEffect(() => {
    if (!selectedExerciseHistory) return;
    const history = getAllExerciseHistory(selectedExerciseHistory);
    const exerciseType = history.length > 0 ? (history[0].type || 'strength') : 'strength';
    const defaultChartType = {
      strength: 'e1rm',
      cardio: 'distance',
      bodyweight: 'reps',
      tabata: 'rounds'
    }[exerciseType] || 'e1rm';
    setChartType(defaultChartType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExerciseHistory]);

  // Unique exercise names and session counts across logs (deduplicated case-insensitively).
  const exerciseNameCounts = useMemo(() => {
    const nameMap = new Map();
    Object.values(workoutLogs).forEach(log => {
      if (log.exercises) {
        log.exercises.forEach(ex => {
          if (ex.name) {
            const key = ex.name.toLowerCase().trim();
            const existing = nameMap.get(key);
            if (existing) existing.count++;
            else nameMap.set(key, { name: ex.name.trim(), count: 1 });
          }
        });
      }
    });
    return Array.from(nameMap.values());
  }, [workoutLogs]);

  const getAllExerciseNames = useMemo(
    () => exerciseNameCounts.map(v => v.name),
    [exerciseNameCounts]
  );

  // The 6 most-frequently-logged exercises: quick-select chips above the Progress trend chart
  const topExerciseNames = useMemo(
    () => [...exerciseNameCounts].sort((a, b) => b.count - a.count).slice(0, 6).map(v => v.name),
    [exerciseNameCounts]
  );

  // Fuse instance for fuzzy search
  const fuse = useMemo(() => {
    return new Fuse(getAllExerciseNames, {
      threshold: 0.4,
      distance: 100,
      minMatchCharLength: 2,
      includeScore: true
    });
  }, [getAllExerciseNames]);

  // Every exercise name known anywhere: logs, training maxes, and the template.
  // Used as the candidate pool for duplicate detection.
  const allKnownExerciseNames = useMemo(() => {
    const seen = new Map(); // lowercase -> display name
    const add = (n) => {
      const name = (n || '').trim();
      if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
    };
    getAllExerciseNames.forEach(add);
    Object.keys(trainingMaxes).forEach(add);
    Object.values(blocks[0]?.template || {}).forEach(day =>
      (day.exercises || []).forEach(ex => add(ex.name))
    );
    return Array.from(seen.values());
  }, [getAllExerciseNames, trainingMaxes, blocks]);

  // Cluster known names into groups of likely-duplicate variations (e.g. "DB Bench" + "Dumbbell Bench Press").
  const duplicateClusters = useMemo(() => {
    const names = allKnownExerciseNames;
    const parent = names.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (i, j) => { parent[find(i)] = find(j); };
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        if (exerciseSimilarity(names[i], names[j]) >= 0.6) union(i, j);
      }
    }
    const groups = new Map();
    names.forEach((name, i) => {
      const root = find(i);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(name);
    });
    // Only clusters with more than one distinct name are duplicates worth flagging.
    return Array.from(groups.values()).filter(g => g.length > 1);
  }, [allKnownExerciseNames]);

  // Build training-max suggestions from the strength exercises just logged.
  // Never writes state: returns a list the user confirms in a modal. Only MANUAL TMs are proposed:
  // missing TMs are created, and auto TMs raised, by buildAutoTrainingMaxes (v3.2).
  const buildTMSuggestions = (exerciseList) => {
    const tmKeys = Object.keys(trainingMaxes);
    const suggestions = [];
    const usedKeys = new Set();
    exerciseList.forEach(ex => {
      if ((ex.type || 'strength') !== 'strength' || !ex.name) return;
      // Best estimated 1RM across this exercise's sets.
      let best1RM = 0, bestWeight = 0, bestReps = 0;
      performedSets(ex).forEach(set => {
        const e1rm = calculateEstimated1RM(set.weight, set.reps);
        if (e1rm > best1RM) { best1RM = e1rm; bestWeight = parseFloat(set.weight); bestReps = parseFloat(set.reps); }
      });
      if (!best1RM) return;

      const targetKey = resolveTMKey(ex.name, ex.tmLink, tmKeys);
      const resolvedKey = targetKey || ex.name;
      if (usedKeys.has(resolvedKey.toLowerCase())) return; // one suggestion per TM per save
      const existing = targetKey ? trainingMaxes[targetKey] : null;
      const pct = existing?.trainingMaxPercent || DEFAULT_TM_PERCENT;

      if (existing && !existing.auto && best1RM > existing.true1RM) {
        suggestions.push({ exerciseName: ex.name, targetKey: resolvedKey, isNew: false, currentTrue1RM: existing.true1RM, suggestedTrue1RM: best1RM, pct, weight: bestWeight, reps: bestReps, matchedByName: targetKey.toLowerCase().trim() !== ex.name.toLowerCase().trim() });
        usedKeys.add(resolvedKey.toLowerCase());
      }
    });
    return suggestions;
  };

  // Every strength exercise trained in one cycle, with its best estimated 1RM across that cycle.
  // bestE1RM stays 0 when every set was above E1RM_MAX_REPS -- the exercise was still trained, so
  // it is still eligible for the standard increment.
  const getCycleTrainedExercises = (blockNum) => {
    const prefix = `block${blockNum}-week`;
    const trained = {};
    Object.entries(workoutLogs).forEach(([key, log]) => {
      if (!key.startsWith(prefix)) return;
      (log.exercises || []).forEach(ex => {
        if ((ex.type || 'strength') !== 'strength' || !ex.name) return;
        const k = ex.name.toLowerCase().trim();
        if (!trained[k]) trained[k] = { name: ex.name, tmLink: ex.tmLink || null, bestE1RM: 0, weight: 0, reps: 0, date: log.date };
        if (ex.tmLink && !trained[k].tmLink) trained[k].tmLink = ex.tmLink;
        performedSets(ex).forEach(set => {
          const e1rm = calculateEstimated1RM(set.weight, set.reps);
          if (e1rm > trained[k].bestE1RM) {
            trained[k].bestE1RM = e1rm;
            trained[k].weight = parseFloat(set.weight);
            trained[k].reps = parseFloat(set.reps);
            trained[k].date = log.date;
          }
        });
      });
    });
    return trained;
  };

  // Exercises the template programs by % of TM, keyed by the TM they would look up. Only these are
  // worth proposing a brand-new TM for: without one, their percentage auto-fills nothing.
  const templatePercentageTargets = useMemo(() => {
    const targets = new Set();
    Object.values(blocks[0]?.template || {}).forEach(day => {
      (day.exercises || []).forEach(ex => {
        if (!ex.name) return;
        const hasPct = ex.percentage || (ex.weeklyProgression || []).some(w => w.percentage);
        if (hasPct) targets.add(String(ex.tmLink || ex.name).toLowerCase().trim());
      });
    });
    return targets;
  }, [blocks]);

  // Training-max progression across cycles, read back from the per-cycle snapshots on
  // blockMetadata. Consecutive cycles at the same TM collapse, so each entry marks the cycle a
  // value took effect in.
  const trainingMaxByCycle = useMemo(() => {
    const byName = {};
    Object.entries(blockMetadata)
      .map(([b, meta]) => [Number(b), meta])
      .filter(([b, meta]) => b && meta && meta.trainingMaxSnapshot)
      .sort((a, b) => a[0] - b[0])
      .forEach(([b, meta]) => {
        Object.entries(meta.trainingMaxSnapshot).forEach(([name, snap]) => {
          const k = name.toLowerCase().trim();
          if (!byName[k]) byName[k] = [];
          const last = byName[k][byName[k].length - 1];
          if (!last || last.trainingMax !== snap.trainingMax) byName[k].push({ block: b, trainingMax: snap.trainingMax });
        });
      });
    return byName;
  }, [blockMetadata]);

  // What each training max should become now that a cycle is finishing. Beat your old 1RM and the
  // TM follows the new one; train it without a PR and it still moves by the standard increment --
  // that is what makes the next cycle heavier than the last. Never writes state: the user confirms
  // in a modal first.
  const buildCycleRolloverSuggestions = (blockNum) => {
    const tmKeys = Object.keys(trainingMaxes);
    const trained = getCycleTrainedExercises(blockNum);
    const rows = [];
    const used = new Set();
    const matchedTMKeys = new Set();

    Object.values(trained).forEach(t => {
      const targetKey = resolveTMKey(t.name, t.tmLink, tmKeys);
      const resolvedKey = targetKey || t.name;
      if (used.has(resolvedKey.toLowerCase())) return; // one row per TM per rollover
      const existing = targetKey ? trainingMaxes[targetKey] : null;
      const pct = existing?.trainingMaxPercent || DEFAULT_TM_PERCENT;
      const base = {
        targetKey: resolvedKey,
        exerciseName: t.name,
        pct,
        weight: t.weight,
        reps: t.reps,
        bestE1RM: t.bestE1RM,
        currentTrue1RM: existing?.true1RM ?? null,
        currentTrainingMax: existing?.trainingMax ?? null,
        matchedByName: !!targetKey && targetKey.toLowerCase().trim() !== t.name.toLowerCase().trim()
      };

      let row;
      if (!existing) {
        // A brand-new TM is only useful where the template actually programs a percentage.
        if (!t.bestE1RM || !templatePercentageTargets.has(resolvedKey.toLowerCase().trim())) return;
        row = { ...base, reason: 'new', increment: 0, newTrue1RM: t.bestE1RM };
      } else if (t.bestE1RM > existing.true1RM) {
        row = { ...base, reason: 'pr', increment: 0, newTrue1RM: t.bestE1RM };
      } else {
        const increment = cycleIncrementFor(targetKey);
        row = { ...base, reason: 'increment', increment, newTrue1RM: Math.round((existing.trainingMax + increment) * 100 / pct) };
      }
      // Derive the TM exactly the way saving will, so the modal shows what actually gets stored.
      row.newTrainingMax = deriveTrainingMax(row.newTrue1RM, pct);
      const previewLoads = [];
      const targetLower = resolvedKey.toLowerCase().trim();
      Object.values(blocks[0]?.template || {}).forEach(day => {
        (day.exercises || []).forEach(ex => {
          if (!ex.name) return;
          const linkKey = String(ex.tmLink || ex.name).toLowerCase().trim();
          if (linkKey !== targetLower) return;
          if (ex.percentage) {
            previewLoads.push({
              week: 'base',
              pct: ex.percentage,
              weight: roundToNearest2_5(row.newTrainingMax * ex.percentage / 100)
            });
          }
          (ex.weeklyProgression || []).forEach(w => {
            if (w.percentage) {
              previewLoads.push({
                week: w.week,
                pct: w.percentage,
                weight: roundToNearest2_5(row.newTrainingMax * w.percentage / 100)
              });
            }
          });
        });
      });
      row.previewLoads = previewLoads;
      rows.push(row);
      used.add(resolvedKey.toLowerCase());
      if (targetKey) matchedTMKeys.add(targetKey);
    });

    const order = { pr: 0, new: 1, increment: 2 };
    rows.sort((a, b) => (order[a.reason] - order[b.reason]) || a.targetKey.localeCompare(b.targetKey));
    // Training maxes that saw no work this cycle are deliberately left alone.
    return { rows, untrained: tmKeys.filter(k => !matchedTMKeys.has(k)).length };
  };

  // Advance to the next cycle, applying the confirmed training-max changes as one write.
  // Both the finishing and the new cycle keep a snapshot of the TMs they were run at, so a past
  // cycle's percentages stay attributable to the numbers that were actually in effect.
  const startNewCycle = (rowsToApply = []) => {
    const finishing = currentBlock;
    const newBlockNum = Math.max(currentBlock, highestBlockWithData) + 1;
    const today = todayLocalISO();
    const beforeTMs = trainingMaxes;
    const nextTMs = rowsToApply.reduce(
      (acc, r) => foldTrainingMax(acc, r.targetKey, r.newTrue1RM, r.pct, today, { recordHistory: false }),
      beforeTMs
    );
    if (rowsToApply.length > 0) setTrainingMaxes(nextTMs);

    setBlockMetadata(prev => {
      const finishingEntry = prev[finishing] || {
        name: `Block ${finishing}`,
        startDate: earliestDateForBlock(workoutLogs, finishing) || today
      };
      return {
        ...prev,
        // Never overwrite a snapshot already recorded for the finishing cycle.
        [finishing]: finishingEntry.trainingMaxSnapshot
          ? finishingEntry
          : { ...finishingEntry, trainingMaxSnapshot: snapshotTrainingMaxes(beforeTMs) },
        [newBlockNum]: {
          name: `Block ${newBlockNum}`,
          startDate: today,
          currentWeek: 1,
          trainingMaxSnapshot: snapshotTrainingMaxes(nextTMs)
        }
      };
    });

    setCurrentBlock(newBlockNum);
    setCurrentWeek(1);
    setShowRolloverModal(false);
    setRolloverSuggestions([]);
    setRolloverSelected({});
    setRolloverEdits({});
    setRolloverUntrained(0);
  };

  // "New Cycle" button: review the training-max rollover whenever there is anything to review.
  const handleNewCycleClick = () => {
    const { rows, untrained } = buildCycleRolloverSuggestions(currentBlock);
    if (rows.length === 0) {
      if (!window.confirm("Start a new training cycle? You'll return to Week 1.")) return;
      startNewCycle([]);
      return;
    }
    setRolloverSuggestions(rows);
    setRolloverSelected(rows.reduce((acc, _, i) => { acc[i] = true; return acc; }, {}));
    setRolloverEdits({});
    setRolloverUntrained(untrained);
    setShowRolloverModal(true);
  };

  // Merge one or more exercises' entire history into another (relabel logs, recompute PRs, fold TMs & template).
  // fromNames may be a single name or an array; all are folded into toName in one pass.
  const mergeExercises = (fromNames, toName) => {
    const sources = new Set((Array.isArray(fromNames) ? fromNames : [fromNames]).filter(n => n && n !== toName));
    if (!toName || sources.size === 0) return;
    // Relabel logs.
    const newLogs = {};
    Object.entries(workoutLogs).forEach(([key, log]) => {
      newLogs[key] = {
        ...log,
        exercises: (log.exercises || []).map(ex =>
          sources.has(ex.name) ? { ...ex, name: toName } : ex
        )
      };
    });
    setWorkoutLogs(newLogs);
    // Recompute PRs from the merged logs so nothing is lost or double-counted.
    setPersonalRecords(migrateHistoricalPRs(newLogs));
    // Fold training maxes: keep the highest true1RM across the whole cluster.
    setTrainingMaxes(prev => {
      const updated = { ...prev };
      let best = updated[toName] || null;
      // The merged TM stays auto only if every entry was auto: one manual TM in the cluster means
      // the user set this lift, so the winner's flag mustn't silently hand it to auto-raise.
      let allAuto = !best || !!best.auto;
      sources.forEach(src => {
        const from = updated[src];
        if (from && !from.auto) allAuto = false;
        if (from && (!best || Number(from.true1RM) > Number(best.true1RM || 0))) best = from;
        delete updated[src];
      });
      if (best) {
        const { auto: _auto, ...rest } = best;
        updated[toName] = allAuto ? { ...rest, auto: true } : rest;
      }
      return updated;
    });
    relabelMetadataAndDrafts(sources, toName);
    if (selectedExerciseHistory && sources.has(selectedExerciseHistory)) {
      setSelectedExerciseHistory(toName);
    }
  };

  const highestBlockWithData = useMemo(
    () => highestBlockNumber(workoutLogs, blockMetadata),
    [workoutLogs, blockMetadata]
  );

  // A workout needs at least one named exercise to be worth logging: otherwise Save would
  // write `exercises: []` and the calendar would show the day as completed.
  const hasSaveableExercise = useMemo(
    () => exercises.some(ex => ex.name && String(ex.name).trim()),
    [exercises]
  );

  // A "planning" day is a day being set up ahead of time, not trained yet: it has no saved log,
  // it sits after nextUpSlot (a later week, or the same week at a later ALL_DAYS position), and
  // nothing on it has been marked completed. The moment a set is checked off, it's a real workout
  // in progress even if it's technically ahead of schedule: so this flips back to logging mode
  // rather than staying stuck offering "Save Plan" for a workout someone is actually doing.
  const isPlanningDay = useMemo(() => {
    if (!selectedDay || !currentLogKey || workoutLogs[currentLogKey]) return false;
    const isAfterNextUp = currentWeek > nextUpSlot.week ||
      (currentWeek === nextUpSlot.week && ALL_DAYS.indexOf(selectedDay) > ALL_DAYS.indexOf(nextUpSlot.day));
    if (!isAfterNextUp) return false;
    return !exercises.some(ex => (ex.sets || []).some(s => s.completed));
  }, [selectedDay, currentLogKey, workoutLogs, currentWeek, nextUpSlot, exercises]);

  const getPreviousSession = (exerciseName, excludeLogKey) => {
    const history = getAllExerciseHistory(exerciseName, excludeLogKey);
    // Get the most recent session (first item in sorted array)
    return history.length > 0 ? history[0] : null;
  };

  // Returns true if exercise sets contain any entered data (guards type-switch data loss)
  const setsHaveData = (sets, type) => {
    if (!sets || sets.length === 0) return false;
    return sets.some(s => {
      if (type === 'cardio') return (s.distance && String(s.distance).trim()) || (s.time && String(s.time).trim());
      if (type === 'tabata') return s.rounds && String(s.rounds).trim();
      if (type === 'bodyweight') return (s.reps && String(s.reps).trim()) || (s.holdTime && String(s.holdTime).trim());
      return (s.weight && String(s.weight).trim()) || (s.reps && String(s.reps).trim());
    });
  };

  // Parse first number from a reps string like "8-12" or "6" for pre-filling set inputs
  const parseTargetReps = (repsStr) => {
    if (!repsStr) return '';
    const match = String(repsStr).match(/\d+/);
    return match ? match[0] : '';
  };

  const compareSetToPrevious = (currentSet, previousSets, setIndex) => {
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
  };

  // Touch-friendly reorder (drag-and-drop doesn't work on touch): swaps exercise at idx with its neighbor.
  const moveExercise = (idx, direction) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= exercises.length) return;
    const newExercises = [...exercises];
    [newExercises[idx], newExercises[targetIdx]] = [newExercises[targetIdx], newExercises[idx]];
    setExercises(newExercises);
    setExpandedExIdx(prev => (prev === idx ? targetIdx : prev === targetIdx ? idx : prev));
  };

  // Commits the workout currently in the log view. This is the ONLY path that turns a session
  // into a real log entry: the autosaved draft is not a save: so it deliberately proves the
  // write landed before throwing anything away. Previously it deleted the draft up front and
  // left persistence to a useEffect that swallows quota errors, so a failed save destroyed the
  // session while the UI navigated away as if it had worked.
  const handleSaveWorkout = () => {
    if (!selectedDay) return;

    const cleaned = exercises.filter(ex => ex.name && String(ex.name).trim());
    if (cleaned.length === 0) {
      setSaveNotice({ kind: 'error', message: 'Add at least one named exercise before saving.' });
      return;
    }

    const logKey = `block${currentBlock}-week${currentWeek}-${selectedDay}`;
    const date = logDate || todayLocalISO();

    const allPRs = [];
    cleaned.forEach(exercise => {
      allPRs.push(...checkForPRs(exercise.name, performedSets(exercise), date, exercise.type || 'strength'));
    });

    // Strip UI-only metadata before persisting
    const exercisesToSave = cleaned.map(({ _notesOpen, templateTarget, templatePercentage, pendingTypeChange, templateReps, templateRest, ...ex }) => ({
      ...ex,
      sets: ex.sets.map(({ weightSource, ...set }) => set)
    }));
    const entry = {
      date,
      exercises: exercisesToSave,
      prsHit: allPRs.length,
      durationSeconds: durationSecondsForLog(
        sessionTimer,
        logKey,
        Date.now(),
        workoutLogs[logKey]?.durationSeconds
      )
    };
    const nextLogs = { ...workoutLogs, [logKey]: entry };

    try {
      // Write and read back. A quota failure has to surface HERE, while the draft is still
      // intact, rather than in the effect that catches and console.errors it.
      localStorage.setItem('workout-logs', JSON.stringify(nextLogs));
      const verify = JSON.parse(localStorage.getItem('workout-logs') || '{}');
      if (!verify[logKey] || !Array.isArray(verify[logKey].exercises)
          || verify[logKey].exercises.length !== exercisesToSave.length) {
        throw new Error('Workout did not persist to local storage');
      }
    } catch (err) {
      console.error('Error saving workout:', err);
      saveDraftNow(); // make sure the session is on disk before telling the user anything failed
      setSaveNotice({
        kind: 'error',
        message: "Couldn't save: your device storage may be full. Your workout is kept as a draft; free up space and press Save again."
      });
      return; // draft kept, PRs not recorded, timers still running, no navigation
    }

    // Local write is verified; flag it as not-yet-in-the-cloud until an upsert succeeds.
    if (user && supabase) {
      markSyncPending(user.id);
      setCloudSync({ phase: 'pending', detail: '' });
    }

    // Functional updates: the old closure spreads dropped concurrent changes, and folding PRs
    // over an accumulator is what makes every exercise's PRs survive instead of just the last.
    setWorkoutLogs(prev => ({ ...prev, [logKey]: entry }));
    setPersonalRecords(prev => cleaned.reduce(
      (acc, ex) => computePRsForExercise(acc, ex.name, performedSets(ex), date, logKey, ex.type || 'strength'),
      prev
    ));

    // Committed: the draft, the rest timer and the session clock no longer apply. And if this
    // slot had a plan, it's now a real log, so the plan is redundant: drop it.
    deleteDraft(logKey);
    deletePlan(currentBlock, currentWeek, selectedDay);
    setDraftSavedAt(null);
    setDraftBanner(null);
    setPlanBanner(null);
    stopRestTimer();
    setSessionTimer(prev => (prev && prev.logKey === logKey ? null : prev));
    // Re-baseline the dirty check so closing a just-saved workout doesn't prompt to save it again
    openedSnapshotRef.current = JSON.stringify({ exercises, logDate });

    // Roll the calendar forward when this save finished the week, so the header and the
    // "Next up" badge (both driven by getNextUpSlot) can't disagree about where you are.
    const slot = getNextUpSlot(currentBlock, nextLogs, blocks[0]?.template);
    if (slot.week > currentWeek) setCurrentWeek(slot.week);

    setSaveNotice({
      kind: 'success',
      message: `Saved ${DAY_LABELS[selectedDay]} · Week ${currentWeek} · ${formatDate(date)}`
    });

    // Build training-max suggestions from what was just logged (applied only on user confirm)
    const suggestions = buildTMSuggestions(cleaned);
    setTmSuggestions(suggestions);
    setTmSuggestSelected(suggestions.reduce((acc, _, i) => { acc[i] = true; return acc; }, {}));

    // Chain modals: PRs first, then TM suggestions, then back to calendar
    if (allPRs.length > 0) {
      setNewPRs(allPRs);
      setShowPRModal(true);
    } else if (suggestions.length > 0) {
      setShowTMSuggestModal(true);
    } else {
      setPrefilled(false);
      setView('calendar');
    }
  };

  // Save Plan: the non-log way to set up a future day ahead of time. Deliberately does NOT
  // touch workoutLogs, personalRecords, TM suggestions or currentWeek: those are what a real
  // Save Workout means, and letting a plan hijack them (via getNextUpSlot, the week, PRs, TM
  // raises, "last session") is exactly the bug this feature exists to avoid.
  const handleSavePlan = () => {
    if (!selectedDay) return;
    const cleaned = exercises.filter(ex => ex.name && String(ex.name).trim());
    if (cleaned.length === 0) {
      setSaveNotice({ kind: 'error', message: 'Add at least one named exercise before saving a plan.' });
      return;
    }
    // Strip completed (a plan hasn't been performed) and UI-only fields, but keep the template
    // fields (templateTarget/templatePercentage/tmLink/etc.) so the TM/target UI still renders
    // when the plan is reopened.
    const exercisesToSave = cleaned.map(({ _notesOpen, pendingTypeChange, ...ex }) => ({
      ...ex,
      sets: ex.sets.map(({ completed, weightSource, ...set }) => set)
    }));
    savePlan(currentBlock, currentWeek, selectedDay, exercisesToSave);
    if (user && supabase) {
      markSyncPending(user.id);
      setCloudSync({ phase: 'pending', detail: '' });
    }

    deleteDraft(currentLogKey);
    setDraftSavedAt(null);
    setDraftBanner(null);
    setPlanBanner(null);
    setSessionTimer(prev => (prev && prev.logKey === currentLogKey ? null : prev));
    stopRestTimer();
    // Re-baseline the dirty check so closing right after Save Plan doesn't prompt the exit guard.
    openedSnapshotRef.current = JSON.stringify({ exercises, logDate });

    setSaveNotice({
      kind: 'success',
      message: `Planned ${DAY_LABELS[selectedDay]} · Week ${currentWeek}`
    });
    setPrefilled(false);
    setView('calendar');
  };

  // Build fresh log exercises from a template day for a given week, applying weeklyProgression
  // overrides and percentage-of-TM auto-fill. Shared by loadDayIntoLogView and "Use Template".
  const buildExercisesFromTemplate = (workout, week) => (workout?.exercises || []).map(ex => {
    const exType = ex.type || 'strength';
    const rx = prescriptionForWeek(ex, week);
    const tmLookup = ex.tmLink || ex.name;
    const pctWeight = (rx.pct && exType === 'strength') ? getPercentageWeight(tmLookup, rx.pct) : null;
    const targetReps = parseTargetReps(rx.reps);
    return {
      name: ex.name,
      type: exType,
      technique: ex.technique,
      templateTarget: rx.label,
      templatePercentage: rx.pct || null,
      templateReps: rx.reps || null,
      templateRest: ex.rest || null,
      tmLink: ex.tmLink || null,
      sets: Array(parseInt(rx.sets, 10) || 3).fill(null).map(() => ({
        weight: pctWeight ? String(pctWeight) : '',
        reps: targetReps,
        weightSource: pctWeight ? 'tm-pct' : 'manual'
      })),
      notes: ''
    };
  });

  // Immutable update helpers so template and log-view edits never mutate React state in place.
  const updateTemplateBlock = (mutator) => {
    setBlocks(prev => {
      const next = structuredClone(prev);
      if (next[0]) mutator(next[0]);
      return next;
    });
  };

  const updateExercise = (exIdx, mutator) => {
    setExercises(prev => prev.map((ex, idx) => {
      if (idx !== exIdx) return ex;
      const copy = { ...ex, sets: ex.sets ? ex.sets.map(s => ({ ...s })) : [] };
      mutator(copy);
      return copy;
    }));
  };

  const updateExerciseSet = (exIdx, setIdx, mutator) => {
    setExercises(prev => prev.map((ex, idx) => {
      if (idx !== exIdx) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s, sIdx) => {
          if (sIdx !== setIdx) return s;
          const nextSet = { ...s };
          mutator(nextSet);
          return nextSet;
        })
      };
    }));
  };
  const loadDayIntoLogView = (day, { skipDraft = false, skipPlan = false, week = currentWeek } = {}) => {
    const logKey = `block${currentBlock}-week${week}-${day}`;
    if (week !== currentWeek) setCurrentWeek(week);
    setSelectedDay(day);
    openedSnapshotRef.current = null;
    setDraftSavedAt(null); // avoid showing the previous day's "Saved Ns ago" until this one autosaves
    setPlanBanner(null);

    const isAheadOfNextUp = week > nextUpSlot.week ||
      (week === nextUpSlot.week && ALL_DAYS.indexOf(day) > ALL_DAYS.indexOf(nextUpSlot.day));

    const applySessionClock = (savedDurationSeconds, { hasSavedLog, draftHasCompletedSets }) => {
      const action = sessionClockAction({
        isAhead: isAheadOfNextUp,
        hasSavedLog,
        draftHasCompletedSets,
      });
      if (action === 'skip') return;
      if (action === 'seed') startSessionFor(logKey, savedDurationSeconds ?? 0);
      else startSessionFor(logKey);
    };

    if (!skipDraft) {
      const draft = readDrafts()[logKey];
      if (draft) {
        const draftHasCompletedSets = (draft.exercises || []).some(ex => (ex.sets || []).some(s => s.completed));
        // A draft opened for a future day was originally dated the planning day, not today. Only
        // trust the stored date once real work has been marked done on it: that's the point a
        // draft stops being a plan-in-progress and becomes an actual in-progress session. A draft
        // of an already-saved log is an edit to that workout, so it always keeps its own date.
        const keepDraftDate = draftHasCompletedSets || !!workoutLogs[logKey];
        setLogDate(keepDraftDate ? (draft.date || todayLocalISO()) : todayLocalISO());
        setExercises(draft.exercises || []);
        setPrefilled(false);
        setDraftBanner({ savedAt: draft.savedAt });
        setDraftSavedAt(draft.savedAt);
        applySessionClock(workoutLogs[logKey]?.durationSeconds, {
          hasSavedLog: !!workoutLogs[logKey],
          draftHasCompletedSets,
        });
        setView('log');
        return;
      }
    }
    setDraftBanner(null);

    const template = getCurrentTemplate();
    const workout = template[day];
    const existingLog = workoutLogs[logKey];
    // skipPlan: "Reset to template" deletes the plan via setState, which this closure can't see yet.
    const plan = (!existingLog && !skipPlan) ? getPlan(currentBlock, week, day) : null;

    if (existingLog) {
      setLogDate(existingLog.date);
      // Deep copy: existingLog.exercises are live references into workoutLogs state, and set-input
      // handlers mutate exercise/set objects in place after a shallow array copy: without cloning
      // here, editing a saved workout would mutate workoutLogs directly.
      setExercises(structuredClone(existingLog.exercises));
      setPrefilled(false);
    } else if (plan) {
      // A plan is always reopened dated today, never the day it was planned on: it isn't a
      // workout until Save Workout actually logs it.
      setLogDate(todayLocalISO());
      setExercises(structuredClone(plan.exercises));
      setPrefilled(false);
      setPlanBanner({ savedAt: plan.savedAt });
    } else {
      setLogDate(todayLocalISO());

      // Last week's log is only the starting load. Set count and reps come from this week's
      // template row: the same prescriptionForWeek result the calendar card prints: and the
      // set list is grown or trimmed to that count. A percentage that resolves to a training
      // max replaces every set's weight; otherwise each set keeps the weight logged last week
      // (a set added past last week repeats the last logged weight).
      const prevWeekKey = week > 1
        ? `block${currentBlock}-week${week - 1}-${day}`
        : null;
      const prevWeekLog = prevWeekKey ? workoutLogs[prevWeekKey] : null;

      if (prevWeekLog && prevWeekLog.exercises && prevWeekLog.exercises.length > 0) {
        const templateExercises = workout?.exercises || [];
        setExercises(prevWeekLog.exercises.map(ex => {
          const exType = ex.type || 'strength';
          const tmplEx = findTemplateExercise(templateExercises, ex.name);
          const rx = tmplEx ? prescriptionForWeek(tmplEx, week) : null;
          const pctWeight = (rx?.pct && exType === 'strength')
            ? getPercentageWeight(tmplEx.tmLink || ex.name, rx.pct)
            : null;

          return {
            name: ex.name,
            type: exType,
            technique: ex.technique,
            templateTarget: rx?.label || null,
            templatePercentage: rx?.pct || null,
            templateReps: rx?.reps || null,
            templateRest: tmplEx?.rest || null,
            tmLink: tmplEx?.tmLink || null,
            sets: setsForNewWeek(ex.sets, { type: exType, prescription: rx, pctWeight }),
            notes: ex.notes || ''
          };
        }));
        setPrefilled(true);
      } else {
        setExercises(buildExercisesFromTemplate(workout, week));
        setPrefilled(false);
      }
    }
    applySessionClock(existingLog?.durationSeconds, {
      hasSavedLog: !!existingLog,
      draftHasCompletedSets: false,
    });
    setView('log');
  };

  // Expose merge/session helpers for synthetic Playwright verification (never in production builds).
  React.useEffect(() => {
    if (import.meta.env.VITE_TEST_HOOKS !== '1' || typeof window === 'undefined') return;
    window.__wtTestHooks = {
      mergeExercises,
      loadDayIntoLogView,
      getTrainingMaxes: () => trainingMaxes,
      getWorkoutLogs: () => workoutLogs,
      getBlockMetadata: () => blockMetadata,
      getBlocks: () => blocks,
      getPersonalRecords: () => personalRecords,
      getCurrentBlock: () => currentBlock,
      getCurrentWeek: () => currentWeek,
      getExportPayload: () => currentExportPayload(new Date().toISOString()),
      readPreImportBackup: () => {
        try { return localStorage.getItem(PRE_IMPORT_BACKUP_KEY); } catch { return null; }
      },
      getSessionTimer: () => sessionTimer,
      getExercises: () => exercises,
      readDrafts,
      openAuth: (mode = 'login') => {
        const next = mode === 'signup' || mode === 'reset' || mode === 'recovery' ? mode : 'login';
        setAuthError('');
        setAuthNotice('');
        setAuthMode(next);
        setShowAuthModal(true);
      },
    };
  }, [trainingMaxes, workoutLogs, blockMetadata, sessionTimer, exercises, blocks, personalRecords, currentBlock, currentWeek, mergeExercises, loadDayIntoLogView]);

  // Best available fill for a set's empty fields when it's marked complete: the previous set in
  // this exercise, then the template target/%TM, then the matching set from the last session.
  const prefillSetOnComplete = (exercise, setIdx, previousSession) => {
    const type = exercise.type || 'strength';
    const set = exercise.sets[setIdx];
    const prevSetInExercise = setIdx > 0 ? exercise.sets[setIdx - 1] : null;
    const prevSessionSet = previousSession?.sets?.[setIdx] || null;
    const filled = { ...set };

    if (type === 'bodyweight') {
      if (!filled.reps) filled.reps = prevSetInExercise?.reps || parseTargetReps(exercise.templateReps) || prevSessionSet?.reps || '';
      if (!filled.holdTime) filled.holdTime = prevSetInExercise?.holdTime || prevSessionSet?.holdTime || '';
    } else if (type === 'cardio') {
      if (!filled.distance) filled.distance = prevSetInExercise?.distance || prevSessionSet?.distance || '';
      if (!filled.time) filled.time = prevSetInExercise?.time || prevSessionSet?.time || '';
    } else if (type === 'tabata') {
      if (!filled.rounds) filled.rounds = prevSetInExercise?.rounds || prevSessionSet?.rounds || '';
    } else {
      if (!filled.weight) {
        const tmLookup = exercise.tmLink || exercise.name;
        const pctWeight = exercise.templatePercentage ? getPercentageWeight(tmLookup, exercise.templatePercentage) : null;
        filled.weight = prevSetInExercise?.weight || (pctWeight ? String(pctWeight) : '') || prevSessionSet?.weight || '';
      }
      if (!filled.reps) {
        filled.reps = prevSetInExercise?.reps || parseTargetReps(exercise.templateReps) || prevSessionSet?.reps || '';
      }
    }
    return filled;
  };

  // Toggles a set's completed flag. Completing a set prefills empty fields, auto-starts the rest
  // timer (using the exercise's template rest if it parses, else the user's default duration),
  // and: once every set in the card is done: auto-advances the accordion to the next exercise
  // that still has incomplete sets (unless the user is mid-typing in a field).
  const toggleSetCompleted = (exIdx, setIdx) => {
    const newExercises = [...exercises];
    const exercise = { ...newExercises[exIdx], sets: [...newExercises[exIdx].sets] };
    const set = exercise.sets[setIdx];
    const nowCompleting = !set.completed;

    if (nowCompleting) {
      const previousSession = getPreviousSession(exercise.name, currentLogKey);
      exercise.sets[setIdx] = { ...prefillSetOnComplete(exercise, setIdx, previousSession), completed: true };
    } else {
      exercise.sets[setIdx] = { ...set, completed: false };
    }
    newExercises[exIdx] = exercise;
    setExercises(newExercises);

    if (nowCompleting) {
      if (currentLogKey && (!sessionTimer || sessionTimer.logKey !== currentLogKey)) {
        startSessionFor(currentLogKey);
      }
      const restSeconds = parseRestSeconds(exercise.templateRest) || restDuration;
      startRestTimer(exIdx, setIdx, exercise.name, restSeconds);

      const cardFullyDone = exercise.sets.every(s => s.completed);
      const isTyping = document.activeElement && document.activeElement.tagName === 'INPUT';
      if (cardFullyDone && !isTyping) {
        const nextIdx = newExercises.findIndex((ex, i) => i > exIdx && ex.sets.some(s => !s.completed));
        if (nextIdx !== -1) setExpandedExIdx(nextIdx);
      }
    }
  };

  React.useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (showTMModal) setShowTMModal(false);
      else if (importReview) setImportReview(null);
      else if (showAuthModal) closeAuthModal();
      else if (showExitConfirm) setShowExitConfirm(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showTMModal, importReview, showAuthModal, showExitConfirm]);

  const syncStatus = syncChipStatus({
    userId: user?.id,
    sessionEnded,
    phase: cloudSync.phase,
    marker: readSyncPending(),
  });

  return (
    <div className="max-w-4xl mx-auto p-4 md:p-6 bg-gray-900 min-h-screen overflow-x-hidden">
      <div className="mb-6">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-100">Workout Tracker</h1>
          {!authLoading && (
            <SyncStatusChip
              status={syncStatus}
              detail={cloudSync.detail}
              onRetry={() => upsertToSupabase()}
            />
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-gray-400 text-sm md:text-base">Periodized training with progression tracking</p>
          <div className="flex items-center gap-2 shrink-0">
            {!authLoading && supabase && (
              user ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-400 hidden md:inline">{user.email}</span>
                  <button
                    onClick={handleLogout}
                    className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg text-xs flex items-center gap-1 transition-colors"
                    title="Sign out of cloud sync"
                  >
                    <LogOut className="w-3 h-3" />
                    <span className="hidden sm:inline">Logout</span>
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowAuthModal(true)}
                  className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm flex items-center gap-1 transition-colors"
                  title="Sign in to sync data across devices"
                >
                  <LogIn className="w-3 h-3" />
                  Login
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {signedOutBanner && (
        <div
          data-signed-out-banner
          role="status"
          className="mb-4 flex items-start gap-3 p-3 rounded-lg border bg-amber-950/50 border-amber-700/60 text-amber-100"
        >
          <p className="text-sm flex-1">Signed out. Cloud sync is off until you sign in again.</p>
          <button
            type="button"
            onClick={() => setSignedOutBanner(false)}
            className="shrink-0 text-amber-200/70 hover:text-amber-50"
            title="Dismiss"
            aria-label="Dismiss signed out notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex gap-1 mb-6 p-1 bg-gray-800 rounded-xl border border-gray-700">
        <button
          onClick={() => setView('calendar')}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 md:px-4 md:py-2.5 text-sm md:text-base font-medium rounded-lg transition-colors ${
            view === 'calendar'
              ? 'bg-gray-700 text-emerald-400 shadow-sm'
              : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700/50'
          }`}
        >
          <Calendar className="w-4 h-4" />
          Calendar
        </button>
        <button
          onClick={() => setView('progress')}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 md:px-4 md:py-2.5 text-sm md:text-base font-medium rounded-lg transition-colors ${
            view === 'progress'
              ? 'bg-gray-700 text-emerald-400 shadow-sm'
              : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700/50'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          Progress
        </button>
        <button
          onClick={() => setView('template')}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 md:px-4 md:py-2.5 text-sm md:text-base font-medium rounded-lg transition-colors ${
            view === 'template'
              ? 'bg-gray-700 text-emerald-400 shadow-sm'
              : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700/50'
          }`}
        >
          <Settings className="w-4 h-4" />
          Template
        </button>
      </div>

      <div className="bg-gray-800 rounded-lg shadow-xl p-4 md:p-6 border border-gray-700">
        {(authLoading || !dataLoaded) ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3" role="status" aria-live="polite">
            <RefreshCw className="w-9 h-9 text-emerald-400 animate-spin" aria-hidden="true" />
            <p className="text-gray-400 text-sm">{authLoading ? 'Checking sign-in…' : 'Syncing your workouts…'}</p>
          </div>
        ) : (
        <>
        {view === 'progress' && (
          <Suspense fallback={(
            <div className="flex flex-col items-center justify-center py-20 gap-3" role="status" aria-live="polite">
              <RefreshCw className="w-8 h-8 text-emerald-400 animate-spin" aria-hidden="true" />
              <p className="text-gray-400 text-sm">Loading progress charts...</p>
            </div>
          )}>
            <ProgressView
              workoutLogs={workoutLogs}
              currentBlock={currentBlock}
              currentWeek={currentWeek}
              topExerciseNames={topExerciseNames}
              getAllExerciseNames={getAllExerciseNames}
              fuse={fuse}
              exerciseSearchTerm={exerciseSearchTerm}
              setExerciseSearchTerm={setExerciseSearchTerm}
              selectedExerciseHistory={selectedExerciseHistory}
              setSelectedExerciseHistory={setSelectedExerciseHistory}
              chartType={chartType}
              setChartType={setChartType}
              personalRecords={personalRecords}
              trainingMaxes={trainingMaxes}
              trainingMaxByCycle={trainingMaxByCycle}
              tmSectionOpen={tmSectionOpen}
              setTmSectionOpen={setTmSectionOpen}
              tmFilter={tmFilter}
              setTmFilter={setTmFilter}
              onOpenTMModal={({ exercise, isNew, trueRM, pct }) => {
                setTmModalExercise(exercise);
                setTmModalIsNew(isNew);
                setTmModalTrueRM(trueRM);
                setTmModalPercent(pct);
                setTmModalCalcWeight('');
                setTmModalCalcReps('');
                setShowTMModal(true);
              }}
              manageExOpen={manageExOpen}
              setManageExOpen={setManageExOpen}
              onRecalculatePRs={() => {
                if (window.confirm('Recalculate all personal records from your workout logs? This overwrites your current PRs with values rebuilt from history.')) {
                  setPersonalRecords(migrateHistoricalPRs(workoutLogs));
                }
              }}
              duplicateClusters={duplicateClusters}
              mergeKeeper={mergeKeeper}
              setMergeKeeper={setMergeKeeper}
              onMergeExercises={mergeExercises}
              exFilter={exFilter}
              setExFilter={setExFilter}
              exRenameTarget={exRenameTarget}
              setExRenameTarget={setExRenameTarget}
              exRenameValue={exRenameValue}
              setExRenameValue={setExRenameValue}
              onRenameExercise={renameExercise}
              onDeleteExercise={deleteExercise}
            />
          </Suspense>
        )}

        {/* Template Editor View */}
        {view === 'template' && (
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
                    onChange={(e) => {
                      setBlockMetadata({
                        ...blockMetadata,
                        [currentBlock]: {
                          ...blockMetadata[currentBlock],
                          name: e.target.value
                        }
                      });
                    }}
                    className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
                    placeholder={`e.g., Spring 2025 Hypertrophy`}
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 block mb-2">Number of Weeks</label>
                  <input
                    type="number"
                    min="1"
                    max="52"
                    value={blocks[0]?.weeks || 4}
                    onChange={(e) => {
                      const weeks = parseInt(e.target.value, 10) || 4;
                      updateTemplateBlock(b => { b.weeks = weeks; });
                    }}
                    className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
                  />
                </div>
              </div>
            </div>

            {/* Day Templates */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-gray-100">Workout Days</h3>
                <button
                  onClick={() => {
                    updateTemplateBlock(b => {
                      const existingDays = Object.keys(b.template);
                      const availableDays = ALL_DAYS.filter(d => !existingDays.includes(d));
                      if (availableDays.length > 0) {
                        b.template[availableDays[0]] = { name: 'New Workout', exercises: [] };
                      }
                    });
                  }}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" />
                  Add Day
                </button>
              </div>

              <div className="grid gap-3">
                {ALL_DAYS
                  .filter(d => blocks[0]?.template[d])
                  .map(dayKey => {
                    const dayData = blocks[0].template[dayKey];
                    return (
                      <div key={dayKey} className="p-4 rounded-lg border border-gray-700 bg-gray-800">

                        {/* Day header: mirrors calendar card */}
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
                                updateTemplateBlock(b => { b.template[dayKey].name = val; });
                              }}
                              className="text-sm text-gray-400 bg-transparent border-none outline-none mt-0.5 w-full"
                              placeholder="Workout name"
                            />
                          </div>
                          <button
                            onClick={() => {
                              if (window.confirm(`Remove ${dayKey.charAt(0).toUpperCase() + dayKey.slice(1)} from template?`)) {
                                updateTemplateBlock(b => { delete b.template[dayKey]; });
                              }
                            }}
                            className="ml-3 p-2 text-red-400 hover:bg-red-600/20 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Exercise list */}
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
                                  updateTemplateBlock(b => {
                                    const exList = b.template[dayKey].exercises;
                                    const [moved] = exList.splice(fromIdx, 1);
                                    exList.splice(exIdx, 0, moved);
                                  });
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

                                {/* Exercise name row + Edit toggle + remove */}
                                <div className="flex items-center gap-2 mb-2">
                                  <GripVertical size={16} className="text-gray-500 cursor-grab flex-shrink-0" title="Drag to reorder" />
                                  <input
                                    type="text"
                                    value={exercise.name}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].name = val; });
                                    }}
                                    className="flex-1 text-sm font-medium text-gray-100 bg-transparent border-none outline-none"
                                    placeholder="Exercise name"
                                  />
                                  <button
                                    onClick={() => setExpandedTemplateItem(isExpanded ? null : itemKey)}
                                    className="text-xs text-gray-400 hover:text-gray-200 px-2 py-0.5 rounded bg-gray-700/50 shrink-0"
                                  >
                                    {isExpanded ? 'Done' : 'Edit'}
                                  </button>
                                  <button
                                    onClick={() => {
                                      if (!window.confirm(`Remove "${exercise.name || 'this exercise'}" from the template?`)) return;
                                      updateTemplateBlock(b => {
                                        b.template[dayKey].exercises = b.template[dayKey].exercises.filter((_, i) => i !== exIdx);
                                      });
                                    }}
                                    className="text-red-400 hover:bg-red-600/20 rounded p-0.5 shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                {/* Advanced fields: only shown when expanded */}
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
                                            updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].sets = val; });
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
                                            updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].reps = val; });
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
                                            updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].technique = val; });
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
                                            updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].rest = val; });
                                          }}
                                          className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                          placeholder="2-3 min"
                                        />
                                      </div>
                                      <div>
                                        <label className="text-xs text-gray-500 flex items-center gap-1" title="Percentage of Training Max: auto-fills weight when you open this workout">% of TM</label>
                                        <input
                                          type="number"
                                          min="50"
                                          max="110"
                                          placeholder="-"
                                          value={exercise.percentage || ''}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            updateTemplateBlock(b => {
                                              b.template[dayKey].exercises[exIdx].percentage = val ? parseInt(val, 10) : undefined;
                                            });
                                          }}
                                          className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm"
                                        />
                                        {(() => {
                                          const tm = lookupTrainingMax(exercise.tmLink || exercise.name);
                                          // No exact/case-insensitive TM: offer a similarly named one to link
                                          const fuzzyKey = !tm && exercise.name
                                            ? resolveTMKey(exercise.name, exercise.tmLink, Object.keys(trainingMaxes))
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
                                                  onClick={() => {
                                                    updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].tmLink = fuzzyKey; });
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
                                    {Object.keys(trainingMaxes).length > 0 && (
                                      <div>
                                        <label className="text-xs text-gray-500" title="Link this exercise to a specific Training Max for % auto-fill and live % display">Linked TM</label>
                                        <select
                                          value={exercise.tmLink || ''}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].tmLink = val || undefined; });
                                          }}
                                          className="w-full px-2 py-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm mt-1"
                                        >
                                          <option value="">Match by name</option>
                                          {Object.keys(trainingMaxes).map(name => (
                                            <option key={name} value={name}>{name} ({trainingMaxes[name].trainingMax} lb)</option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Weekly progression: always visible */}
                                <div className={isExpanded ? 'mt-3 pt-3 border-t border-gray-700/50' : ''}>
                                  <div className="flex items-center justify-between mb-1.5">
                                    <span className="text-xs text-gray-400">Weekly progression</span>
                                    <button
                                      onClick={() => {
                                        updateTemplateBlock(b => {
                                          const target = b.template[dayKey].exercises[exIdx];
                                          const prog = target.weeklyProgression || [];
                                          const nextWeek = prog.length > 0 ? Math.max(...prog.map(p => p.week)) + 1 : 1;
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
                                        value={entry.percentage}
                                        placeholder="-"
                                        inputMode="decimal"
                                        onChange={(e) => {
                                          const val = e.target.value ? parseFloat(e.target.value) : '';
                                          updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].percentage = val; });
                                        }}
                                        className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
                                      />
                                      <input
                                        type="text"
                                        value={entry.sets}
                                        placeholder="-"
                                        inputMode="decimal"
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].sets = val; });
                                        }}
                                        className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
                                      />
                                      <input
                                        type="text"
                                        value={entry.reps}
                                        placeholder="-"
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateTemplateBlock(b => { b.template[dayKey].exercises[exIdx].weeklyProgression[wIdx].reps = val; });
                                        }}
                                        className="w-full px-1 py-0.5 bg-gray-700 border border-gray-600 rounded-lg text-gray-100"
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
                                        onClick={() => {
                                          updateTemplateBlock(b => {
                                            b.template[dayKey].exercises[exIdx].weeklyProgression =
                                              b.template[dayKey].exercises[exIdx].weeklyProgression.filter((_, i) => i !== wIdx);
                                          });
                                        }}
                                        className="text-red-400 hover:text-red-300"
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

                        {/* Add Exercise */}
                        <button
                          onClick={() => {
                            const nextIdx = dayData.exercises.length;
                            updateTemplateBlock(b => {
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
                  })
                }
              </div>
            </div>

            {/* Reset Template */}
            <div className="pt-4 border-t border-gray-700 flex flex-wrap gap-3">
              <button
                onClick={exportData}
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
                  onChange={(e) => importData(e)}
                />
              </label>
              <button
                onClick={() => {
                  if (window.confirm('Reset template to default? This will clear all your custom workout days and exercises.')) {
                    const newBlocks = [...blocks];
                    newBlocks[0] = createEmptyBlock();
                    setBlocks(newBlocks);
                  }
                }}
                className="px-4 py-2 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg text-sm"
              >
                Reset to Default Template
              </button>
              <button
                onClick={() => {
                  if (window.confirm('Full reset? This will clear all workout logs, your template, and training maxes: but keep your personal records (PRs). This cannot be undone.')) {
                    setBlocks([createEmptyBlock()]);
                    setWorkoutLogs({});
                    setTrainingMaxes({});
                    setCurrentBlock(1);
                    setBlockMetadata({});
                    setCurrentWeek(1);
                    setSessionTimer(null);
                    stopRestTimer();
                    writeDraftsObject({});
                    try { localStorage.removeItem('current-week'); } catch { /* ignore */ }
                  }
                }}
                className="px-4 py-2 bg-red-900/30 hover:bg-red-900/50 text-red-400 border border-red-800/40 rounded-lg text-sm"
              >
                Full Reset (Keep PRs)
              </button>
            </div>
          </div>
        )}

        {/* Calendar View */}
        {view === 'calendar' && (
          <div className="space-y-6">
            <div className="space-y-3">
              {/* Action buttons */}
              <div className="flex justify-end gap-2">
                {(() => {
                  const allDays = ALL_DAYS;
                  const week1HasData = allDays.some(day =>
                    workoutLogs[`block${currentBlock}-week1-${day}`]?.exercises?.length > 0
                  );
                  return week1HasData ? (
                    <button
                      onClick={handleSetWeek1AsTemplate}
                      className="px-3 py-1.5 bg-violet-700 hover:bg-violet-600 text-white rounded-lg text-xs font-medium flex items-center gap-1"
                      title="Copy your Week 1 workouts into the template as the baseline"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Set as Template
                    </button>
                  ) : null;
                })()}
                <button
                  onClick={handleNewCycleClick}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-medium flex items-center gap-1"
                  title="Start a new training cycle and roll your training maxes forward"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Cycle
                </button>
              </div>

              {/* Current cycle name only. Past-cycle browsing (the block chevrons and the
                  read-only history banner) was removed deliberately: the app always shows the
                  newest cycle. Old blocks' logs are NOT deleted: they stay in localStorage/Supabase
                  and in every export, and PRs still aggregate across all of them via
                  getAllExerciseHistory(). They're simply not navigable in the UI any more. */}
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-400">
                  {blockMetadata[currentBlock]?.name || `Training Cycle ${currentBlock}`}
                </h3>
              </div>

              {/* Week navigation row */}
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
                    disabled={currentWeek >= Math.max(blocks[0]?.weeks || 4, nextUpSlot.week)}
                    className="p-2 rounded-lg hover:bg-gray-700 text-gray-300 disabled:opacity-30"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Sessions that were typed in but never committed. Without this they're only
                reachable by guessing the right week, and they expire silently. */}
            {uncommittedDrafts.length > 0 && (
              <div className="p-3 bg-amber-950/30 border border-amber-800/50 rounded-lg space-y-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-sm font-medium text-amber-300">
                    {uncommittedDrafts.length === 1 ? 'You have an unsaved workout' : `You have ${uncommittedDrafts.length} unsaved workouts`}
                  </span>
                </div>
                <p className="text-xs text-amber-200/70">
                  These were autosaved as drafts but never logged: open one and press Save Workout to keep it.
                </p>
                {uncommittedDrafts.slice(0, 5).map(d => (
                  <div key={d.key} className="flex items-center justify-between gap-2 p-2 bg-gray-900/40 rounded-lg flex-wrap">
                    <div className="min-w-0">
                      <div className="text-sm text-gray-200 truncate">
                        {DAY_LABELS[d.day] || d.day}
                        <span className="text-gray-400"> · Week {d.week}</span>
                        {d.block !== currentBlock && <span className="text-gray-500"> · Cycle {d.block}</span>}
                      </div>
                      <div className="text-xs text-gray-500">
                        {d.exercises.length} exercise{d.exercises.length === 1 ? '' : 's'} · saved {timeAgo(d.savedAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => loadDayIntoLogView(d.day, { week: d.week })}
                        className="px-3 py-1.5 bg-amber-700 hover:bg-amber-600 text-white rounded-lg text-xs font-medium"
                        title="Open this draft so you can save it"
                      >
                        Open
                      </button>
                      <button
                        onClick={() => {
                          if (!window.confirm(`Discard the unsaved ${DAY_LABELS[d.day] || d.day} draft? This can't be undone.`)) return;
                          deleteDraft(d.key);
                        }}
                        className="p-1.5 text-gray-500 hover:text-red-400"
                        title="Discard this draft"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
                {uncommittedDrafts.length > 5 && (
                  <p className="text-xs text-amber-200/60">+{uncommittedDrafts.length - 5} more</p>
                )}
              </div>
            )}

            <div className="grid gap-3">
              {visibleDays.map((day) => {
                const template = getCurrentTemplate();
                const workout = template[day];
                const logKey = `block${currentBlock}-week${currentWeek}-${day}`;
                const log = workoutLogs[logKey];
                const isNextUp = !log && currentWeek === nextUpSlot.week && day === nextUpSlot.day;
                // "Planned" is informational only: a plan is not a completed state, so isNextUp
                // still wins the emerald ring/badge when both are true.
                const isPlanned = !log && !!getPlan(currentBlock, currentWeek, day);

                return (
                  <div
                    key={day}
                    onClick={() => loadDayIntoLogView(day)}
                    className={`p-4 rounded-lg border transition-all ${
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
                              {formatDate(log.date)}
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
                          {(() => {
                            const savedExercises = log?.exercises?.length
                              ? log.exercises
                              : getPlan(currentBlock, currentWeek, day)?.exercises;
                            const lines = exercisesForDayCard(workout?.exercises, savedExercises);
                            if (lines.length === 0) return (
                            <button
                              onClick={(e) => { e.stopPropagation(); setView('template'); }}
                              className="text-emerald-400 hover:underline"
                              title="Add exercises to this day in the Template tab"
                            >
                              Set up in Template &rarr;
                            </button>
                            );
                            return (
                            <span className="block space-y-0.5">
                              {lines.map((line, i) => {
                                const rx = line.templateExercise ? prescriptionForWeek(line.templateExercise, currentWeek) : null;
                                return (
                                  <span key={`${line.name}-${i}`} className="block truncate" title={rx?.label || undefined}>
                                    {line.name}{rx?.label ? ` · ${rx.label}` : ''}
                                  </span>
                                );
                              })}
                            </span>
                            );
                          })()}
                        </p>
                      </div>
                      {log && (
                        <Dumbbell className="w-5 h-5 text-emerald-400" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Log View - simplified for space */}
        {view === 'log' && selectedDay && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-gray-100">
                  {getCurrentTemplate()[selectedDay]?.name || 'Workout'}
                </h2>
                <p className="text-gray-400">
                  Week {currentWeek} - {selectedDay.charAt(0).toUpperCase() + selectedDay.slice(1)}
                </p>
              </div>
              <button
                onClick={() => {
                  const isDirty = openedSnapshotRef.current !== null && JSON.stringify({ exercises, logDate }) !== openedSnapshotRef.current;
                  if (isDirty) {
                    setShowExitConfirm(true);
                  } else {
                    setPrefilled(false);
                    setView('calendar');
                  }
                }}
                className="p-2 rounded-lg hover:bg-gray-700 text-gray-300"
                title={openedSnapshotRef.current !== null ? 'Close (draft autosaves)' : 'Close'}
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

            {/* Shown instead of draftBanner (mutually exclusive: a day loads a draft, a log, or
                a plan, never more than one) when this day's exercises came from a saved plan. */}
            {planBanner && (
              <div className="flex items-center justify-between p-3 bg-purple-950/30 border border-purple-800/50 rounded-lg flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-purple-400" />
                  <span className="text-sm text-purple-300">
                    Loaded your plan from {timeAgo(planBanner.savedAt)}
                  </span>
                </div>
                <button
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
                  {/* A restored draft carries the date it was started on. Saving it weeks later
                      would otherwise silently file the workout under that old date. */}
                  {draftBanner && logDate && logDate !== todayLocalISO() && (
                    <p className="text-xs text-amber-400 mt-1.5">
                      This draft is dated {formatDate(logDate)}, not today: change it above if that's wrong.
                    </p>
                  )}
                </div>
                {sessionTimer && sessionTimer.logKey === currentLogKey && (() => {
                  const isRecorded = sessionTimer.seeded && !sessionTimer.running;
                  const isPaused = !sessionTimer.running;
                  const clockState = sessionTimer.running
                    ? 'running'
                    : (sessionTimer.seeded ? 'recorded-paused' : 'paused');
                  return (
                    <div data-session-clock-state={clockState}>
                      <div className="flex items-center gap-2 mb-2">
                        <label className="text-xs text-gray-400">
                          {isRecorded ? 'Recorded time' : 'Session Time'}
                        </label>
                        {isPaused && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-700 text-gray-300 border border-gray-600">
                            Paused
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          data-testid="session-clock-display"
                          className={`font-mono text-lg font-bold tabular-nums ${isRecorded ? 'text-gray-400' : isPaused ? 'text-amber-300' : 'text-emerald-400'}`}
                        >
                          {formatSecondsToTime(Math.round(sessionElapsedMs / 1000))}
                        </span>
                        <button
                          type="button"
                          onClick={pauseResumeSession}
                          className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
                          title={sessionTimer.running ? 'Pause session timer' : 'Resume session timer'}
                        >
                          {sessionTimer.running ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          onClick={resetSession}
                          className="p-1.5 hover:bg-gray-700 text-gray-400 rounded-lg transition-colors"
                          title="Reset session timer"
                          aria-label="Reset session timer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })()}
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
                  onClick={() => {
                    const workout = getCurrentTemplate()[selectedDay];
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
            {(() => {
              const prevWeekKey = currentWeek > 1 ? `block${currentBlock}-week${currentWeek - 1}-${selectedDay}` : null;
              const prevWeekLog = prevWeekKey ? workoutLogs[prevWeekKey] : null;
              if (!prefilled && prevWeekLog && prevWeekLog.exercises?.length > 0) {
                const templateExercises = getCurrentTemplate()[selectedDay]?.exercises || [];
                return (
                  <div className="flex items-center justify-between p-3 bg-blue-950/30 border border-blue-800/50 rounded-lg">
                    <div className="flex items-center gap-2">
                      <History className="w-4 h-4 text-blue-400" />
                      <span className="text-sm text-blue-300">
                        Last week available: load Week {currentWeek - 1} sets?
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        setExercises(prevWeekLog.exercises.map(ex => {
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
                            sets: ex.sets.map(s =>
                              exType === 'bodyweight'
                                ? { reps: s.reps || '', holdTime: s.holdTime || '' }
                                : exType === 'cardio'
                                  ? { distance: s.distance || '', time: s.time || '', unit: s.unit || 'miles' }
                                  : exType === 'tabata'
                                    ? { rounds: s.rounds || '', workSeconds: s.workSeconds || '20', restSeconds: s.restSeconds || '10', calories: s.calories || '' }
                                    : { weight: s.weight || '', reps: s.reps || '' }
                            ),
                            notes: ex.notes || ''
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
                );
              }
              return null;
            })()}

            <div className="space-y-4">
              {exercises.map((exercise, exIdx) => {
                const previousSession = getPreviousSession(exercise.name, currentLogKey);
                const currentVolume = calculateVolume(performedSets(exercise));
                const previousVolume = previousSession ? calculateVolume(performedSets(previousSession)) : 0;
                const volumeChange = previousVolume > 0
                  ? ((currentVolume - previousVolume) / previousVolume * 100).toFixed(1)
                  : null;

                const isExpanded = expandedExIdx === exIdx;
                const exType = exercise.type || 'strength';
                const completedCount = exercise.sets.filter(s => s.completed).length;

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
                      const newExercises = [...exercises];
                      const [moved] = newExercises.splice(draggedExIdx, 1);
                      newExercises.splice(exIdx, 0, moved);
                      setExercises(newExercises);
                      setDraggedExIdx(null);
                      setDragOverExIdx(null);
                    }}
                    onDragEnd={() => { setDraggedExIdx(null); setDragOverExIdx(null); }}
                  >
                    {/* Collapsed header row: always visible. Tap the name area to expand/collapse. */}
                    <div className="flex items-center gap-1.5 p-3">
                      <GripVertical size={16} className="hidden md:block text-gray-500 cursor-grab flex-shrink-0" title="Drag to reorder" />
                      <div className="flex flex-col shrink-0 md:hidden">
                        <button
                          type="button"
                          onClick={() => moveExercise(exIdx, -1)}
                          disabled={exIdx === 0}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveExercise(exIdx, 1)}
                          disabled={exIdx === exercises.length - 1}
                          className="p-0.5 text-gray-500 hover:text-gray-200 disabled:opacity-20 disabled:pointer-events-none"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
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
                            updateExercise(exIdx, (ex) => {
                              if (ex.name.trim().toLowerCase() !== nextName.trim().toLowerCase()) {
                                ex.notes = '';
                              }
                              ex.name = nextName;
                            });

                            if (nextName.length >= 2) {
                              const results = fuse.search(nextName).slice(0, 5);
                              setExerciseSuggestions(results.map(r => r.item));
                              setActiveSuggestionIndex(-1);
                            } else {
                              setExerciseSuggestions([]);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (exerciseSuggestions.length === 0) return;

                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setActiveSuggestionIndex(prev =>
                                Math.min(prev + 1, exerciseSuggestions.length - 1)
                              );
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setActiveSuggestionIndex(prev => Math.max(prev - 1, -1));
                            } else if (e.key === 'Enter' && activeSuggestionIndex >= 0) {
                              e.preventDefault();
                              const pick = exerciseSuggestions[activeSuggestionIndex];
                              updateExercise(exIdx, (ex) => {
                                if (ex.name.trim().toLowerCase() !== pick.trim().toLowerCase()) {
                                  ex.notes = '';
                                }
                                ex.name = pick;
                              });
                              setExerciseSuggestions([]);
                            } else if (e.key === 'Escape') {
                              setExerciseSuggestions([]);
                            }
                          }}
                          onBlur={() => {
                            setTimeout(() => setExerciseSuggestions([]), 150);
                          }}
                          className="w-full min-w-0 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg font-semibold text-gray-100"
                        />

                        {/* Autocomplete dropdown */}
                        {exerciseSuggestions.length > 0 && (
                          <div className="absolute z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                            {exerciseSuggestions.map((suggestion, idx) => (
                              <button
                                key={suggestion}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  updateExercise(exIdx, (ex) => {
                                    if (ex.name.trim().toLowerCase() !== suggestion.trim().toLowerCase()) {
                                      ex.notes = '';
                                    }
                                    ex.name = suggestion;
                                  });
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
                        onClick={() => {
                          if (previousSession && previousSession.sets) {
                            const prevType = previousSession.type || 'strength';
                            updateExercise(exIdx, (ex) => {
                              ex.type = prevType;
                              ex.sets = previousSession.sets.map(s =>
                                prevType === 'cardio'
                                  ? { distance: s.distance || '', time: s.time || '', unit: s.unit || 'miles' }
                                  : prevType === 'tabata'
                                    ? { rounds: s.rounds || '', workSeconds: s.workSeconds || '20', restSeconds: s.restSeconds || '10', calories: s.calories || '' }
                                    : prevType === 'bodyweight'
                                      ? { reps: s.reps || '', holdTime: s.holdTime || '' }
                                      : { weight: s.weight || '', reps: s.reps || '' }
                              );
                              ex.notes = previousSession.notes || '';
                            });
                          }
                        }}
                        disabled={!previousSession}
                        className="px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs rounded-lg transition-colors whitespace-nowrap"
                        title="Load your previous workout data"
                      >
                        Copy Last
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(`Remove ${exercise.name}?`)) {
                            const newExercises = exercises.filter((_, idx) => idx !== exIdx);
                            setExercises(newExercises);
                            setExpandedExIdx(prev => {
                              if (prev === null) return prev;
                              if (prev === exIdx) return newExercises.length > 0 ? Math.min(exIdx, newExercises.length - 1) : null;
                              if (prev > exIdx) return prev - 1;
                              return prev;
                            });
                          }
                        }}
                        className="p-2 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg transition-colors"
                        title="Remove exercise"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Similar-exercise warning: flags likely duplicate variations (e.g. "DB Bench" vs "Dumbbell Bench Press") */}
                    {(() => {
                      if (!exercise.name || exercise.name.trim().length < 3) return null;
                      const candidates = allKnownExerciseNames.filter(
                        n => n.toLowerCase().trim() !== exercise.name.toLowerCase().trim()
                      );
                      const similar = findSimilarExercise(exercise.name, candidates);
                      if (!similar) return null;
                      return (
                        <div className="mb-2 flex items-center gap-2 flex-wrap p-2 bg-amber-900/30 border border-amber-700/50 rounded-lg text-xs">
                          <span className="text-amber-300">
                            Similar to existing <span className="font-semibold">"{similar.name}"</span>: same exercise?
                          </span>
                          <button
                            onClick={() => {
                              updateExercise(exIdx, (ex) => {
                                if (ex.name.trim().toLowerCase() !== similar.name.trim().toLowerCase()) {
                                  ex.notes = '';
                                }
                                ex.name = similar.name;
                              });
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

                    {/* Exercise Type Toggle */}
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
                            onClick={() => {
                              if (isActive) return;
                              if (setsHaveData(exercise.sets, currentType)) {
                                updateExercise(exIdx, (ex) => { ex.pendingTypeChange = key; });
                              } else {
                                updateExercise(exIdx, (ex) => {
                                  ex.type = key;
                                  ex.pendingTypeChange = null;
                                  ex.sets = key === 'cardio'
                                    ? [{ distance: '', time: '', unit: 'miles' }]
                                    : key === 'tabata'
                                      ? [{ rounds: '', workSeconds: '20', restSeconds: '10', calories: '' }]
                                      : key === 'bodyweight'
                                        ? [{ reps: '', holdTime: '' }]
                                        : [{ weight: '', reps: '' }];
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
                            onClick={() => {
                              const newType = exercise.pendingTypeChange;
                              updateExercise(exIdx, (ex) => {
                                ex.type = newType;
                                ex.pendingTypeChange = null;
                                ex.sets = newType === 'cardio'
                                  ? [{ distance: '', time: '', unit: 'miles' }]
                                  : newType === 'tabata'
                                    ? [{ rounds: '', workSeconds: '20', restSeconds: '10', calories: '' }]
                                    : newType === 'bodyweight'
                                      ? [{ reps: '', holdTime: '' }]
                                      : [{ weight: '', reps: '' }];
                              });
                            }}
                            className="text-xs px-2 py-1 bg-orange-700 hover:bg-orange-600 text-white rounded-lg"
                          >
                            Confirm
                          </button>
                          <button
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

                    {/* Previous Session Banner */}
                    {previousSession && (
                      <div className="mb-3 p-3 bg-blue-950/30 border border-blue-900/50 rounded-lg">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-medium text-blue-400">Last Session ({formatDate(previousSession.date)})</span>
                          <ExerciseTypeBadge type={previousSession.type || 'strength'} />
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          {previousSession.sets?.map((prevSet, idx) => (
                            <span key={idx} className="text-xs text-gray-300 bg-gray-700/50 px-2 py-1 rounded">
                              {(previousSession.type || 'strength') === 'cardio'
                                ? `${prevSet.distance || '?'} ${prevSet.unit || 'mi'} in ${prevSet.time || '?'}`
                                : (previousSession.type || 'strength') === 'tabata'
                                  ? `${prevSet.rounds || '?'} rounds @ ${prevSet.workSeconds || '20'}s/${prevSet.restSeconds || '10'}s${prevSet.calories ? ` • ${prevSet.calories} kcal` : ''}`
                                  : (previousSession.type || 'strength') === 'bodyweight'
                                    ? `${prevSet.reps ? `${prevSet.reps} reps` : ''}${prevSet.reps && prevSet.holdTime ? ' • ' : ''}${prevSet.holdTime ? `${prevSet.holdTime}s hold` : ''}`
                                    : `${prevSet.weight || '?'}lb × ${prevSet.reps || '?'}`}
                            </span>
                          ))}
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
                        // Warmup toggle + RPE picker: shared sub-line control for strength/bodyweight sets.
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
                              <option value=""></option>
                              {['5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10'].map(v => (
                                <option key={v} value={v}>{v}</option>
                              ))}
                            </select>
                          </div>
                        );

                        if (exerciseType === 'cardio') {
                          // Cardio input fields
                          return (
                            <div key={setIdx} className={`space-y-1 ${set.completed ? 'border-l-2 border-emerald-500 pl-1.5 -ml-1.5' : ''}`}>
                              <div className={`grid grid-cols-[2.25rem_1fr_3.25rem_5rem_2rem] gap-2 items-center ${set.completed ? 'opacity-60' : ''}`}>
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
                                  className="h-11 px-1 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-sm min-w-0"
                                >
                                  <option value="miles">mi</option>
                                  <option value="km">km</option>
                                  <option value="meters">m</option>
                                </select>
                                <input
                                  type="text"
                                  placeholder="MM:SS"
                                  value={set.time || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateExerciseSet(exIdx, setIdx, (s) => { s.time = val; });
                                  }}
                                  className="h-11 px-2 min-w-0 bg-gray-700 border border-gray-600 rounded-lg text-gray-100 text-center"
                                />
                                {exercise.sets.length > 1 ? (
                                  <button
                                    onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                    className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                    title="Remove entry"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                ) : <span />}
                              </div>
                              {/* Show calculated pace */}
                              {set.distance && set.time && (
                                <div className="pl-11">
                                  <span className="text-xs text-cyan-400 bg-cyan-950/30 px-2 py-1 rounded">
                                    {calculatePace(parseTimeToSeconds(set.time), parseFloat(set.distance))}/{set.unit === 'km' ? 'km' : 'mi'}
                                  </span>
                                </div>
                              )}
                              {restTimer && restTimer.exIdx === exIdx && restTimer.setIdx === setIdx && (
                                <RestTimerBar
                                  remainingMs={restRemainingMs}
                                  remainingSeconds={restRemainingSeconds}
                                  running={restTimer.running}
                                  muted={restMuted}
                                  onAdjust={adjustRestTimer}
                                  onPauseResume={pauseResumeRestTimer}
                                  onToggleMute={() => setRestMuted(m => !m)}
                                  onStop={stopRestTimer}
                                />
                              )}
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
                                    onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                    className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                    title="Remove set"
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
                              {restTimer && restTimer.exIdx === exIdx && restTimer.setIdx === setIdx && (
                                <RestTimerBar
                                  remainingMs={restRemainingMs}
                                  remainingSeconds={restRemainingSeconds}
                                  running={restTimer.running}
                                  muted={restMuted}
                                  onAdjust={adjustRestTimer}
                                  onPauseResume={pauseResumeRestTimer}
                                  onToggleMute={() => setRestMuted(m => !m)}
                                  onStop={stopRestTimer}
                                />
                              )}
                            </div>
                          );
                        }

                        if (exerciseType === 'tabata') {
                          // Tabata input fields
                          const totalSeconds = set.rounds
                            ? (parseInt(set.rounds) * (parseInt(set.workSeconds || 20) + parseInt(set.restSeconds || 10)) - parseInt(set.restSeconds || 10))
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
                                    onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                    className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                    title="Remove set"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                ) : <span />}
                              </div>
                              <div className="grid grid-cols-3 gap-2 pl-11">
                                <NumberField
                                  value={set.workSeconds || '20'}
                                  onChange={(v) => updateExerciseSet(exIdx, setIdx, (s) => { s.workSeconds = v; })}
                                  step={5}
                                  placeholder="Work(s)"
                                  ariaLabel={`Set ${setIdx + 1} work seconds`}
                                />
                                <NumberField
                                  value={set.restSeconds || '10'}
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
                              {totalSeconds != null && (
                                <div className="pl-11">
                                  <span className="text-xs text-orange-400 bg-orange-950/30 px-2 py-1 rounded" title="Total workout time">
                                    {Math.floor(totalSeconds / 60)}:{(totalSeconds % 60).toString().padStart(2, '0')} total
                                  </span>
                                </div>
                              )}
                              {restTimer && restTimer.exIdx === exIdx && restTimer.setIdx === setIdx && (
                                <RestTimerBar
                                  remainingMs={restRemainingMs}
                                  remainingSeconds={restRemainingSeconds}
                                  running={restTimer.running}
                                  muted={restMuted}
                                  onAdjust={adjustRestTimer}
                                  onPauseResume={pauseResumeRestTimer}
                                  onToggleMute={() => setRestMuted(m => !m)}
                                  onStop={stopRestTimer}
                                />
                              )}
                            </div>
                          );
                        }

                        // Strength input fields
                        const lookupKey = exercise.tmLink || exercise.name;
                        const tmData = lookupTrainingMax(lookupKey);
                        const tmBase = tmData?.trainingMax;
                        const wNum = parseFloat(set.weight);
                        const pctOfTM = (tmBase && wNum) ? (wNum / tmBase * 100).toFixed(1).replace(/\.0$/, '') : null;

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
                                  onClick={() => updateExercise(exIdx, (ex) => { ex.sets = ex.sets.filter((_, idx) => idx !== setIdx); })}
                                  className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors justify-self-center"
                                  title="Remove set"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              ) : <span />}
                            </div>
                            {/* Sub-line: always rendered: it carries the warmup toggle and RPE picker,
                                alongside the optional %TM badge and comparison text. */}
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
                            {restTimer && restTimer.exIdx === exIdx && restTimer.setIdx === setIdx && (
                              <RestTimerBar
                                remainingMs={restRemainingMs}
                                remainingSeconds={restRemainingSeconds}
                                running={restTimer.running}
                                muted={restMuted}
                                onAdjust={adjustRestTimer}
                                onPauseResume={pauseResumeRestTimer}
                                onToggleMute={() => setRestMuted(m => !m)}
                                onStop={stopRestTimer}
                              />
                            )}
                          </div>
                        );
                      })}
                      <button
                        onClick={() => {
                          updateExercise(exIdx, (ex) => {
                            const exerciseType = ex.type || 'strength';
                            const lastSet = ex.sets[ex.sets.length - 1];
                            if (exerciseType === 'bodyweight') {
                              ex.sets.push({ reps: '', holdTime: '' });
                            } else if (exerciseType === 'cardio') {
                              ex.sets.push({ distance: '', time: '', unit: lastSet?.unit || 'miles' });
                            } else if (exerciseType === 'tabata') {
                              ex.sets.push({
                                rounds: '',
                                workSeconds: lastSet?.workSeconds || '20',
                                restSeconds: lastSet?.restSeconds || '10'
                              });
                            } else {
                              ex.sets.push({
                                weight: lastSet?.weight || '',
                                reps: lastSet?.reps || parseTargetReps(ex.templateReps) || ''
                              });
                            }
                          });
                        }}
                        className="w-full py-2.5 px-3 bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm rounded-lg transition-colors flex items-center justify-center gap-2"
                      >
                        <Plus className="w-4 h-4" />
                        Add {(exercise.type || 'strength') === 'cardio' ? 'Entry' : 'Set'}
                      </button>
                    </div>

                    {/* Summary Display - Conditional based on type */}
                    {(() => {
                      const exerciseType = exercise.type || 'strength';

                      if (exerciseType === 'bodyweight') {
                        const totalReps = exercise.sets.reduce((sum, s) => sum + (parseInt(s.reps, 10) || 0), 0);
                        const maxHold = Math.max(0, ...exercise.sets.map(s => parseInt(s.holdTime, 10) || 0));

                        if (totalReps > 0 || maxHold > 0) {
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
                        return null;
                      }

                      if (exerciseType === 'cardio') {
                        const totalDistance = calculateTotalDistance(exercise.sets);
                        const totalDuration = calculateTotalDuration(exercise.sets);
                        const avgPace = totalDistance > 0 ? calculatePace(totalDuration, totalDistance) : null;

                        if (totalDistance > 0 || totalDuration > 0) {
                          return (
                            <div className="mt-3 p-2 bg-gray-750 rounded border border-gray-600">
                              <div className="grid grid-cols-3 gap-2 text-sm">
                                <div>
                                  <span className="text-gray-400">Total Distance:</span>
                                  <span className="text-gray-200 font-medium ml-2">
                                    {totalDistance.toFixed(2)} {exercise.sets[0]?.unit || 'mi'}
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
                                      {avgPace}/{exercise.sets[0]?.unit === 'km' ? 'km' : 'mi'}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }

                      if (exerciseType === 'tabata') {
                        // Tabata summary
                        const totalRounds = exercise.sets.reduce((sum, s) => sum + (parseInt(s.rounds) || 0), 0);
                        const totalSets = exercise.sets.filter(s => parseInt(s.rounds) > 0).length;
                        const totalCalories = exercise.sets.reduce((sum, s) => sum + (parseInt(s.calories) || 0), 0);

                        if (totalRounds > 0 || totalCalories > 0) {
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
                        return null;
                      }

                      // Strength volume display
                      if (currentVolume > 0) {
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
                      return null;
                    })()}

                    {exercise.notes || exercise._notesOpen ? (
                      <textarea
                        placeholder="Notes"
                        autoFocus={exercise._notesOpen && !exercise.notes}
                        value={exercise.notes || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateExercise(exIdx, (ex) => { ex.notes = val; });
                        }}
                        onBlur={() => {
                          if (!exercise.notes) {
                            updateExercise(exIdx, (ex) => { ex._notesOpen = false; });
                          }
                        }}
                        className="w-full mt-3 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-sm text-gray-100"
                        rows={2}
                      />
                    ) : (
                      <button
                        onClick={() => updateExercise(exIdx, (ex) => { ex._notesOpen = true; })}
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
                onClick={() => {
                  const newExercises = [...exercises, {
                    name: 'New Exercise',
                    technique: '',
                    sets: [{ weight: '', reps: '' }, { weight: '', reps: '' }, { weight: '', reps: '' }],
                    notes: ''
                  }];
                  setExercises(newExercises);
                  setExpandedExIdx(newExercises.length - 1);
                }}
                className="w-full py-3 px-4 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium flex items-center justify-center gap-2"
              >
                <Plus className="w-5 h-5" />
                Add Exercise
              </button>
            </div>

            {/* Idle "start a rest timer manually" control: only shown when no timer is running.
                A running timer renders inline under the set row that started it (or, if that
                row isn't the expanded card, as a chip in the sticky action bar below) instead of
                a full-width bar here (see restTimer effects above). */}
            {!restTimer && expandedExIdx != null && exercises[expandedExIdx] && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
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
                  onClick={() => adjustRestDuration(-15)}
                  className="px-2 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
                  title="Decrease default rest duration"
                >
                  -15s
                </button>
                <button
                  onClick={() => adjustRestDuration(15)}
                  className="px-2 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
                  title="Increase default rest duration"
                >
                  +15s
                </button>
              </div>
            )}

            {/* Sticky action bar: keeps Save reachable without hunting past a long exercise list. */}
            <div className="sticky bottom-0 -mx-4 md:-mx-6 px-4 md:px-6 py-3 bg-gray-900/95 backdrop-blur border-t border-gray-700 flex items-center gap-3" style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}>
            <div className="flex flex-col text-[10px] sm:text-xs text-gray-500 shrink-0 min-w-0 leading-tight">
              <span>
                {(() => {
                  const totalSets = exercises.reduce((sum, ex) => sum + ex.sets.length, 0);
                  const doneSets = exercises.reduce((sum, ex) => sum + ex.sets.filter(s => s.completed).length, 0);
                  return totalSets > 0 ? `${doneSets}/${totalSets} sets` : null;
                })()}
              </span>
              {/* Says "Draft", never "Saved". This sits inches from the Save button, and reading
                  it as "already saved" is exactly how a finished session goes unlogged. */}
              <span
                className="truncate max-w-[7rem] sm:max-w-none text-amber-500/80"
                title="Autosaved draft: the workout isn't logged until you press Save Workout"
              >
                {draftSaving ? 'Saving draft…' : draftSavedAt ? `Draft · ${timeAgo(draftSavedAt)}` : ''}
              </span>
            </div>
            {/* Fallback chip: only needed when the inline bar under the owning set row (see the
                four set-row branches above) isn't on screen: either the timer belongs to a
                different (collapsed) exercise card than the one currently expanded, or it was
                started manually via the idle control above (setIdx null, never anchored to a
                visible row). When restTimer.exIdx === expandedExIdx with a real setIdx, the
                inline bar already shows it, so this stays hidden to avoid a duplicate countdown. */}
            {restTimer && (restTimer.exIdx !== expandedExIdx || restTimer.setIdx == null) && (
              <div className="min-w-0">
                <RestTimerBar
                  minimal
                  remainingMs={restRemainingMs}
                  remainingSeconds={restRemainingSeconds}
                  running={restTimer.running}
                  label={restTimer.exName}
                  muted={restMuted}
                  onAdjust={adjustRestTimer}
                  onPauseResume={pauseResumeRestTimer}
                  onToggleMute={() => setRestMuted(m => !m)}
                  onStop={stopRestTimer}
                />
              </div>
            )}
            {/* Always rendered. This used to be wrapped in `isViewingCurrentBlock &&`, which meant
                that whenever currentBlock ran ahead of every block with data the button silently
                vanished: and since saving is the only way to give a block data, the state was a
                permanent deadlock. Past cycles aren't browsable any more (v2.8), so the gate had
                nothing left to protect. It's disabled-with-a-reason instead of absent.
                isPlanningDay flips the primary action to Save Plan: a future day being set up
                ahead of time must not be one Save Workout press away from hijacking Next up, the
                week, PRs and TM suggestions. A secondary link still reaches whichever action isn't
                primary, since a day can legitimately be either (e.g. skipping ahead and actually
                training it). */}
            <div className="flex-1 flex flex-col gap-1.5">
              {isPlanningDay ? (
                <>
                  <button
                    onClick={handleSavePlan}
                    disabled={!hasSaveableExercise}
                    title={hasSaveableExercise ? "Save these planned exercises: doesn't count as a workout" : 'Add an exercise before saving'}
                    className="w-full bg-purple-600 text-white py-3 rounded-lg font-medium hover:bg-purple-700 flex items-center justify-center gap-2 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed"
                  >
                    <Save className="w-5 h-5" />
                    Save Plan
                  </button>
                  <button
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
                    onClick={handleSaveWorkout}
                    disabled={!hasSaveableExercise}
                    title={hasSaveableExercise ? 'Log this workout' : 'Add an exercise before saving'}
                    className="w-full bg-emerald-600 text-white py-3 rounded-lg font-medium hover:bg-emerald-700 flex items-center justify-center gap-2 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed"
                  >
                    <Save className="w-5 h-5" />
                    Save Workout
                  </button>
                  {/* Only offered while the day has no saved log: once it's a real workout, saving
                      it as a plan on top would be meaningless. */}
                  {!workoutLogs[currentLogKey] && (
                    <button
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
        )}
        </>
        )}
      </div>

      {/* Save outcome. Success auto-clears; an error stays until dismissed: a failed save is
          exactly the case where a toast that disappears would leave the user thinking it worked. */}
      {importNotice && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 w-full max-w-md" data-testid="import-notice">
          <div
            role={importNotice.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-3 p-3 rounded-lg border shadow-lg ${
              importNotice.kind === 'success'
                ? 'bg-emerald-950/95 border-emerald-700 text-emerald-200'
                : 'bg-red-950/95 border-red-700 text-red-200'
            }`}
          >
            {importNotice.kind === 'success'
              ? <Check className="w-5 h-5 shrink-0 mt-0.5" />
              : <X className="w-5 h-5 shrink-0 mt-0.5" />}
            <span className="text-sm flex-1">{importNotice.message}</span>
            <button
              onClick={() => setImportNotice(null)}
              className="shrink-0 text-current opacity-60 hover:opacity-100"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {saveNotice && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 w-full max-w-md">
          <div className={`flex items-start gap-3 p-3 rounded-lg border shadow-lg ${
            saveNotice.kind === 'success'
              ? 'bg-emerald-950/95 border-emerald-700 text-emerald-200'
              : 'bg-red-950/95 border-red-700 text-red-200'
          }`}>
            {saveNotice.kind === 'success'
              ? <Check className="w-5 h-5 shrink-0 mt-0.5" />
              : <X className="w-5 h-5 shrink-0 mt-0.5" />}
            <span className="text-sm flex-1">{saveNotice.message}</span>
            <button
              onClick={() => setSaveNotice(null)}
              className="shrink-0 text-current opacity-60 hover:opacity-100"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Exit-guard modal: shown from the log view's X when there are unsaved edits */}
      {showExitConfirm && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
          <div role="dialog" aria-modal="true" aria-label="Unsaved changes" className="bg-gray-800 rounded-lg border border-gray-700 p-6 max-w-sm w-full">
            <ModalHeader title="Unsaved changes" onClose={() => setShowExitConfirm(false)} />
            <p className="text-sm text-gray-300 mb-5">
              {isPlanningDay
                ? "You've set up exercises for a day you haven't trained yet. Your draft is autosaved, so it's safe to leave: but Save Plan is what keeps these weights for when you get there. A plan doesn't count as a workout."
                : "You have edits that haven't been saved as a workout yet. Your draft is autosaved, so it's safe to leave: but Save Workout is what actually logs it for PRs and progress."}
            </p>
            <div className="flex flex-col gap-2">
              {isPlanningDay ? (
                <button
                  onClick={() => { setShowExitConfirm(false); handleSavePlan(); }}
                  className="w-full py-2.5 px-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium"
                >
                  Save Plan
                </button>
              ) : (
                <button
                  onClick={() => setShowExitConfirm(false)}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"
                >
                  Stay and Save Workout
                </button>
              )}
              <button
                onClick={() => {
                  setShowExitConfirm(false);
                  setPrefilled(false);
                  setView('calendar');
                }}
                className="w-full py-2.5 px-4 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium"
                title="The draft stays saved: you can reopen this day to pick up where you left off"
              >
                Leave (keep draft)
              </button>
              <button
                onClick={() => {
                  if (currentLogKey) deleteDraft(currentLogKey);
                  setDraftSavedAt(null);
                  setShowExitConfirm(false);
                  setPrefilled(false);
                  setView('calendar');
                }}
                className="w-full py-2.5 px-4 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg font-medium"
              >
                Discard draft
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Personal Records Modal */}
      {showPRModal && newPRs.length > 0 && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
          <div className="bg-gray-800 rounded-lg border-2 border-yellow-500 p-8 max-w-lg w-full">
            <div className="text-center mb-6">
              <div className="text-6xl mb-4">🎉</div>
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
                    {pr.type === 'maxReps' && pr.weight != null && (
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
                          <p className="mt-2 text-xs text-purple-300">✓ Saved as Training Max ({trainingMaxes[pr.exerciseName]?.trainingMaxPercent || 90}%)</p>
                        ) : (
                          <button
                            onClick={() => {
                              const existingPct = trainingMaxes[pr.exerciseName]?.trainingMaxPercent || DEFAULT_TM_PERCENT;
                              saveTrainingMax(pr.exerciseName, pr.value, existingPct);
                              setPrTMSaved(prev => ({ ...prev, [idx]: true }));
                            }}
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
                          {pr.value} {pr.unit || 'miles'} in {pr.time}
                          {pr.previous > 0 && ` (previous: ${pr.previous} ${pr.unit || 'miles'})`}
                        </p>
                      </>
                    )}
                    {pr.type === 'fastestPace' && (
                      <>
                        <p className="font-medium">Fastest Pace!</p>
                        <p className="text-gray-400">
                          {pr.displayValue}/{pr.unit === 'km' ? 'km' : 'mi'} for {pr.distance} {pr.unit === 'km' ? 'km' : 'mi'}
                          {pr.previous !== Infinity && pr.previous > 0 && ` (previous: ${formatSecondsToTime(Math.round(pr.previous))}/${pr.unit === 'km' ? 'km' : 'mi'})`}
                        </p>
                      </>
                    )}
                    {pr.type === 'longestDuration' && (
                      <>
                        <p className="font-medium">Longest Duration!</p>
                        <p className="text-gray-400">
                          {pr.displayValue} for {pr.distance} {pr.unit === 'km' ? 'km' : 'mi'}
                          {pr.previous > 0 && ` (previous: ${formatSecondsToTime(pr.previous)})`}
                        </p>
                      </>
                    )}
                    {pr.type === 'maxReps' && !pr.weight && (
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
              onClick={() => {
                setShowPRModal(false);
                setNewPRs([]);
                setPrTMSaved({});
                if (tmSuggestions.length > 0) {
                  setShowTMSuggestModal(true);
                } else {
                  setPrefilled(false);
                  setView('calendar');
                }
              }}
              className="w-full bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold py-3 rounded-lg transition-colors"
            >
              Awesome! Continue
            </button>
          </div>
        </div>
      )}

      {/* Training Max Suggestions Modal: shown after saving; user confirms which TMs to apply */}
      {showTMSuggestModal && tmSuggestions.length > 0 && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-6">
          <div className="bg-gray-800 rounded-lg border-2 border-purple-500 p-6 max-w-lg w-full">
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
                    onChange={(e) => setTmSuggestSelected(prev => ({ ...prev, [idx]: e.target.checked }))}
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
                onClick={() => {
                  setShowTMSuggestModal(false);
                  setTmSuggestions([]);
                  setTmSuggestSelected({});
                  setPrefilled(false);
                  setView('calendar');
                }}
                className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium py-3 rounded-lg transition-colors"
              >
                Not now
              </button>
              <button
                onClick={() => {
                  tmSuggestions.forEach((s, idx) => {
                    if (tmSuggestSelected[idx]) saveTrainingMax(s.targetKey, s.suggestedTrue1RM, s.pct);
                  });
                  setShowTMSuggestModal(false);
                  setTmSuggestions([]);
                  setTmSuggestSelected({});
                  setPrefilled(false);
                  setView('calendar');
                }}
                className="flex-1 bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 rounded-lg transition-colors"
              >
                Apply Selected
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cycle Rollover Modal -- the training maxes the NEXT cycle will run at. Nothing is written
          until Apply: every row is optional and its new TM is editable. */}
      {showRolloverModal && rolloverSuggestions.length > 0 && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 md:p-6">
          <div className="bg-gray-800 rounded-lg border-2 border-purple-500 p-5 md:p-6 max-w-lg w-full max-h-[90vh] flex flex-col">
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
                const editedTM = raw !== undefined && raw !== "" ? parseFloat(raw) : NaN;
                const shownTM = isNaN(editedTM) ? r.newTrainingMax : editedTM;
                const delta = r.currentTrainingMax !== null
                  ? Math.round((shownTM - r.currentTrainingMax) * 10) / 10
                  : null;
                const checked = !!rolloverSelected[idx];
                return (
                  <div
                    key={r.targetKey}
                    className={`flex items-start gap-3 p-3 rounded-lg border ${checked ? "bg-gray-900/50 border-purple-700/30" : "bg-gray-900/20 border-gray-700/50 opacity-60"}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setRolloverSelected(prev => ({ ...prev, [idx]: e.target.checked }))}
                      className="mt-1 w-4 h-4 accent-purple-500 shrink-0"
                      title={checked ? "Leave this training max alone" : "Include this training max"}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-gray-100 text-sm flex items-center gap-2 flex-wrap">
                        <span className="truncate">{r.targetKey}</span>
                        {r.reason === "pr" && <span className="text-xs px-1.5 py-0.5 bg-yellow-900/50 text-yellow-400 rounded shrink-0">New PR</span>}
                        {r.reason === "new" && <span className="text-xs px-1.5 py-0.5 bg-emerald-900/50 text-emerald-400 rounded shrink-0">New TM</span>}
                        {r.reason === "increment" && <span className="text-xs px-1.5 py-0.5 bg-blue-900/50 text-blue-400 rounded shrink-0">+{r.increment} lb</span>}
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        {r.currentTrainingMax !== null
                          ? <>TM <span className="text-gray-500">{r.currentTrainingMax} lb</span> &rarr; <span className="text-purple-300 font-medium">{shownTM} lb</span></>
                          : <>TM <span className="text-purple-300 font-medium">{shownTM} lb</span> &middot; {r.pct}% of {r.newTrue1RM} lb</>}
                        {delta !== null && delta !== 0 && (
                          <span className={delta > 0 ? "text-emerald-400" : "text-red-400"}> ({delta > 0 ? "+" : ""}{delta} lb)</span>
                        )}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {r.reason === "increment"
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
                                (isNaN(editedTM) ? shownTM : editedTM) * p.pct / 100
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
                        onChange={(e) => setRolloverEdits(prev => ({ ...prev, [idx]: e.target.value }))}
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
                {rolloverUntrained} training max{rolloverUntrained === 1 ? "" : "es"} left unchanged: nothing logged this cycle.
              </p>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => startNewCycle([])}
                className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium py-3 rounded-lg transition-colors"
                title="Start the new cycle without changing any training max"
              >
                Skip
              </button>
              <button
                onClick={() => {
                  const rows = rolloverSuggestions.reduce((acc, r, idx) => {
                    if (!rolloverSelected[idx]) return acc;
                    const editedTM = parseFloat(rolloverEdits[idx]);
                    // An edited TM is back-derived into a 1RM so the stored pair stays consistent.
                    acc.push(editedTM > 0 ? { ...r, newTrue1RM: Math.round(editedTM * 100 / r.pct) } : r);
                    return acc;
                  }, []);
                  startNewCycle(rows);
                }}
                className="flex-1 bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 rounded-lg transition-colors"
              >
                Apply &amp; Start Cycle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Training Max Modal */}
      {showTMModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4">
          <div role="dialog" aria-modal="true" aria-label="Training Max" className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-md w-full">
            <ModalHeader
              title={<span className="flex items-center gap-2"><Dumbbell className="w-5 h-5 text-purple-400" />{tmModalIsNew ? 'Add Training Max' : 'Edit Training Max'}</span>}
              onClose={() => setShowTMModal(false)}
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
                      .filter(n => n.toLowerCase().includes(tmModalExercise.toLowerCase()) && n !== tmModalExercise)
                      .slice(0, 6);
                    if (matches.length === 0) return null;
                    return (
                      <div className="absolute z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                        {matches.map(n => (
                          <button
                            key={n}
                            onMouseDown={e => {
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

            {/* Calculator */}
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
                {(() => {
                  const calcE1RM = calculateEstimated1RM(tmModalCalcWeight, tmModalCalcReps);
                  const repsNum = parseInt(tmModalCalcReps, 10);
                  return (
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
                  );
                })()}
              </div>
            </div>

            {/* Direct entry */}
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
              {tmModalTrueRM && parseFloat(tmModalTrueRM) > 0 && (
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
                onClick={() => setShowTMModal(false)}
                className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 rounded-lg text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!tmModalExercise.trim() || !tmModalTrueRM || parseFloat(tmModalTrueRM) <= 0}
                onClick={() => {
                  saveTrainingMax(tmModalExercise.trim(), tmModalTrueRM, tmModalPercent);
                  setShowTMModal(false);
                }}
                className="flex-1 px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium"
              >
                Save Training Max
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Auth Modal */}
      {showAuthModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" aria-label="Authentication" className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-sm w-full">
            <ModalHeader
              title={
                authMode === 'signup' ? 'Create Account'
                : authMode === 'reset' ? 'Reset Password'
                : authMode === 'recovery' ? 'Set a New Password'
                : 'Sign In'
              }
              onClose={closeAuthModal}
            />
            <p className="text-sm text-gray-400 mb-4">
              {authMode === 'signup' && 'Create an account to sync your workouts across devices.'}
              {authMode === 'reset' && 'Enter your email and we will send you a link to reset your password.'}
              {authMode === 'recovery' && 'Choose a new password for this account.'}
              {authMode === 'login' && 'Sign in to sync your workouts across devices.'}
            </p>

            {authMode === 'login' && (
              <form id="auth-login-form" name="login" method="post" autoComplete="on" onSubmit={handleAuth} className="space-y-3">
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
                    onChange={e => setAuthEmail(e.target.value)}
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
                    onChange={e => setAuthPassword(e.target.value)}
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
              <form id="auth-signup-form" name="signup" method="post" autoComplete="on" onSubmit={handleAuth} className="space-y-3">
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
                    onChange={e => setAuthEmail(e.target.value)}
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
                    onChange={e => setAuthPassword(e.target.value)}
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
              <form id="auth-reset-form" name="reset-password" method="post" autoComplete="on" onSubmit={handleAuth} className="space-y-3">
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
                    onChange={e => setAuthEmail(e.target.value)}
                    required
                    className={AUTH_INPUT_CLASS}
                  />
                </div>
                <AuthFeedback error={authError} notice={authNotice} />
                <button type="submit" className={AUTH_SUBMIT_CLASS}>Send reset link</button>
              </form>
            )}

            {authMode === 'recovery' && (
              <form id="auth-recovery-form" name="new-password" method="post" autoComplete="on" onSubmit={handleAuth} className="space-y-3">
                <input
                  id="auth-recovery-username"
                  name="username"
                  type="email"
                  autoComplete="username"
                  value={user?.email || authEmail}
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
                    onChange={e => setAuthPassword(e.target.value)}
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

            {(authMode !== 'login' || isSignupAllowed()) && (
              <p className="text-center text-sm text-gray-400 mt-3">
                {authMode === 'login' && isSignupAllowed() && (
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
      )}

      {importReview && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[55] p-4" data-testid="import-review">
          <div
            role="dialog"
            aria-labelledby="import-review-title"
            className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto"
          >
            <ModalHeader title={<span id="import-review-title">Import backup</span>} onClose={() => setImportReview(null)} />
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
                onClick={() => setImportReview(null)}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg text-sm"
                data-testid="import-cancel"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmImport}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-medium"
                data-testid="import-confirm"
              >
                Import backup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-Run Onboarding Modal */}
      {showOnboarding && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-800 border border-gray-700 rounded-xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <ModalHeader
              title={<span className="flex items-center gap-2"><Dumbbell className="w-5 h-5 text-emerald-400" />Welcome to Workout Tracker</span>}
              onClose={() => {
                setShowOnboarding(false);
                localStorage.setItem('onboarding-complete', 'true');
              }}
            />
            <p className="text-sm text-gray-400 mb-5">
              Let's set up your training template. You can always change this later in the Template tab.
            </p>

            <div className="space-y-3 mb-4">
              {STARTER_TEMPLATES.map(preset => (
                <button
                  key={preset.key}
                  onClick={() => {
                    setBlocks([{ id: 1, name: preset.label, weeks: 4, template: preset.build() }]);
                    setShowOnboarding(false);
                    localStorage.setItem('onboarding-complete', 'true');
                  }}
                  className="w-full text-left p-4 bg-gray-900/50 hover:bg-gray-700 border border-gray-700 rounded-lg transition-colors"
                >
                  <p className="font-medium text-gray-100">{preset.label}</p>
                  <p className="text-xs text-gray-400 mt-1">{preset.description}</p>
                </button>
              ))}

              <button
                onClick={() => {
                  setShowOnboarding(false);
                  localStorage.setItem('onboarding-complete', 'true');
                  setView('template');
                }}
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
                  onChange={(e) => {
                    importData(e, () => {
                      setShowOnboarding(false);
                      localStorage.setItem('onboarding-complete', 'true');
                    });
                  }}
                />
              </label>
            </div>

            <p className="text-xs text-gray-500 text-center">
              You can skip this and set things up later from the Template tab.
            </p>
          </div>
        </div>
      )}

    </div>
  );
};

export default WorkoutTracker;
