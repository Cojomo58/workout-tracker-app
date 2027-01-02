import React, { useState, useMemo, useCallback, useRef, Suspense } from 'react';
import { TrendingUp, Calendar, X, Settings, LogIn, LogOut, Check, RefreshCw } from 'lucide-react';
import Fuse from 'fuse.js';
import { supabase } from './supabaseClient';
import ErrorBoundary, { isChunkLoadError } from './ErrorBoundary.jsx';
import { useRetryableLazy } from './retryableLazy.js';
import { isOfflineSyncError, syncChipStatus, syncMarkerFor } from './syncStatus.js';
import { findTemplateExercise, setsForNewWeek } from './prefillWeek.js';
import {
  readWeekMirror,
  SYNC_PENDING_KEY,
  readSyncPending,
  markSyncPending,
  clearSyncPending,
  readDrafts,
  pruneOldDrafts,
  writeDraftsSafe,
  hasNonEmptyCloudData,
  downloadJsonFile,
} from './storage.js';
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
  todayLocalISO,
  parseLogKey,
  earliestDateForBlock,
  getNextUpSlot as getNextUpSlotPure,
  resolveStartWeek as resolveStartWeekPure,
  paceUnitLabel,
  buildPreviousSessionMap,
  relabelBlockMetadata,
  removeExerciseFromBlockMetadata,
  normalizeExerciseName,
  applyCycleRolloverRows,
  mergeTrainingMaxMapKeys,
  trainingMaxCycleGroupKey,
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
  calculateVolume,
  lookupTrainingMax as lookupTM,
  getPercentageWeight as getPctWeight,
  resolveTMKey,
  checkPRsForExercise,
  computePRsForExercise,
  migrateHistoricalPRs,
  getAllExerciseHistoryFromLogs,
} from './prEngine.js';
import { ALL_DAYS, DAY_LABELS, createEmptyBlock } from './starterTemplates.js';
import { SyncStatusChip } from './components/SharedUI.jsx';
import { CalendarView } from './components/CalendarView.jsx';
import { LogView } from './components/LogView.jsx';
import {
  ExitConfirmModal,
  PRCelebrationModal,
  TMSuggestionsModal,
  CycleRolloverModal,
  TrainingMaxModal,
  AuthModal,
  ImportReviewModal,
  OnboardingModal,
} from './components/WorkoutModals.jsx';

// Lazy-load secondary tabs so Recharts and the Template editor stay out of the initial mobile bundle.
const loadProgressView = () => import('./components/ProgressView.jsx');
const loadTemplateView = () => import('./components/TemplateView.jsx');

const getNextUpSlot = (blockNum, logs, template = {}) =>
  getNextUpSlotPure(blockNum, logs, template, ALL_DAYS);

const resolveStartWeek = (blockNum, logs, template, storedWeek, blockWeeks) =>
  resolveStartWeekPure(blockNum, logs, template, storedWeek, blockWeeks, ALL_DAYS);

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
    todayLocalISO, parseLogKey, getNextUpSlot, resolveStartWeek, paceUnitLabel, buildPreviousSessionMap,
    relabelBlockMetadata, removeExerciseFromBlockMetadata,
    normalizeExerciseName, applyCycleRolloverRows, mergeTrainingMaxMapKeys,
    isChunkLoadError, pruneOldDrafts, hasNonEmptyCloudData,
  };
}

// The TM values a cycle is run at, stored on blockMetadata so past cycles keep their own numbers.
// `history` is deliberately dropped: a snapshot is a point-in-time record, not a log.
const snapshotTrainingMaxes = (tmMap) =>
  Object.entries(tmMap || {}).reduce((acc, [name, tm]) => {
    acc[name] = { true1RM: tm.true1RM, trainingMax: tm.trainingMax, trainingMaxPercent: tm.trainingMaxPercent };
    return acc;
  }, {});

const NoticeToast = ({ notice, onDismiss, testId }) => {
  if (!notice) return null;
  const isSuccess = notice.kind === 'success';
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] px-4 w-full max-w-md" data-testid={testId}>
      <div
        role={isSuccess ? 'status' : 'alert'}
        className={`flex items-start gap-3 p-3 rounded-lg border shadow-lg ${
          isSuccess
            ? 'bg-emerald-950/95 border-emerald-700 text-emerald-200'
            : 'bg-red-950/95 border-red-700 text-red-200'
        }`}
      >
        {isSuccess
          ? <Check className="w-5 h-5 shrink-0 mt-0.5" />
          : <X className="w-5 h-5 shrink-0 mt-0.5" />}
        <span className="text-sm flex-1">{notice.message ?? notice.text}</span>
        <button
          onClick={onDismiss}
          className="shrink-0 text-current opacity-60 hover:opacity-100"
          title="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

const WorkoutTracker = () => {
  const { LazyComponent: ProgressView, retry: retryProgressView, attempt: progressAttempt } = useRetryableLazy(loadProgressView);
  const { LazyComponent: TemplateView, retry: retryTemplateView, attempt: templateAttempt } = useRetryableLazy(loadTemplateView);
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
  const saveBusyRef = useRef(false);
  const [draftsVersion, setDraftsVersion] = useState(0); // bumped on every draft write so the calendar banner can react
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const openedSnapshotRef = useRef(null); // JSON snapshot of exercises/logDate when the day was opened: dirty-checked against
  const draftDebounceRef = useRef(null);
  const draftLatestRef = useRef({ currentLogKey: null, logDate: '', exercises: [], view: 'calendar' });
  const autoResumeTriedRef = useRef(false); // the resume-after-reload check runs once per page load
  const [draggedExIdx, setDraggedExIdx] = useState(null);
  const [dragOverExIdx, setDragOverExIdx] = useState(null);
  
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
  const [rolloverSelected, setRolloverSelected] = useState({}); // index -> leave this TM alone (skip on apply)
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
  const inFlightUpsertRef = useRef(null);
  const queuedUpsertRef = useRef(false);
  const signingOutRef = useRef(false);
  const syncPayloadRef = useRef({
    user: null,
    dataLoaded: false,
    workoutLogs: {},
    blocks: [],
    personalRecords: {},
    currentBlock: 1,
    blockMetadata: {},
    trainingMaxes: {},
  });
  syncPayloadRef.current = {
    user,
    dataLoaded,
    workoutLogs,
    blocks,
    personalRecords,
    currentBlock,
    blockMetadata,
    trainingMaxes,
  };

  // Rest Timer: global, timestamp-based (not tick-decremented) so it survives backgrounding
  // without drifting, and persisted to localStorage so it survives a refresh.
  const [restDuration, setRestDuration] = useState(90);
  const [restTimer, setRestTimer] = useState(null); // { exIdx, setIdx, exName, endsAt, running, remainingMs }
  const [restMuted, setRestMuted] = useState(() => {
    try { return localStorage.getItem('rest-timer-muted') === 'true'; } catch { return false; }
  });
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

  // Session clock: wall-clock anchored like the rest timer above, so locking the phone or
  // reloading the page never drifts elapsed time. `logKey` ties a persisted timer to the day it
  // belongs to, and `seeded` marks a paused clock loaded from a saved log's recorded duration.
  const [sessionTimer, setSessionTimer] = useState(null); // { logKey, startedAt, accumulatedMs, running, seeded }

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
      const resolvedBlocks = Array.isArray(rawBlocks) && rawBlocks.length > 0 ? rawBlocks : [createEmptyBlock()];
      setBlocks(resolvedBlocks);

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
        parsedBlock, parsedLogs, resolvedBlocks[0]?.template,
        merged[parsedBlock]?.currentWeek ?? readWeekMirror(parsedBlock),
        resolvedBlocks[0]?.weeks
      ));

      if (savedPRs) {
        try {
          const parsedPRs = JSON.parse(savedPRs);
          setPersonalRecords(isPlainObject(parsedPRs) ? parsedPRs : {});
        } catch {
          setPersonalRecords(Object.keys(parsedLogs).length > 0 ? migrateHistoricalPRs(parsedLogs) : {});
        }
      } else if (Object.keys(parsedLogs).length > 0) {
        setPersonalRecords(migrateHistoricalPRs(parsedLogs));
      } else {
        setPersonalRecords({});
      }

      const savedTM = localStorage.getItem('training-maxes');
      if (savedTM) {
        try {
          const parsedTM = JSON.parse(savedTM);
          setTrainingMaxes(isPlainObject(parsedTM) ? parsedTM : {});
        } catch {
          setTrainingMaxes({});
        }
      } else {
        setTrainingMaxes({});
      }
    } catch (error) {
      console.error('Error loading saved data');
    }
  };

  // Load from Supabase cloud data helper
  const loadFromCloud = (data) => {
    const parsedLogs = isPlainObject(data.workout_logs) ? data.workout_logs : {};
    setWorkoutLogs(parsedLogs);
    const resolvedBlocks = Array.isArray(data.blocks) && data.blocks.length > 0 ? data.blocks : [createEmptyBlock()];
    setBlocks(resolvedBlocks);

    const cloudMeta = isPlainObject(data.block_metadata) ? data.block_metadata : {};
    const highestBlock = highestBlockNumber(parsedLogs, cloudMeta);
    const parsedBlock = Math.max(parseInt(data.current_block, 10) || 1, highestBlock);
    setCurrentBlock(parsedBlock);

    const merged = seedBlockMetadata(cloudMeta, parsedLogs, parsedBlock);
    setBlockMetadata(merged);

    setCurrentWeek(resolveStartWeek(
      parsedBlock, parsedLogs, resolvedBlocks[0]?.template,
      merged[parsedBlock]?.currentWeek ?? readWeekMirror(parsedBlock),
      resolvedBlocks[0]?.weeks
    ));

    let resolvedPRs = {};
    if (isPlainObject(data.personal_records) && Object.keys(data.personal_records).length > 0) {
      resolvedPRs = data.personal_records;
    } else if (Object.keys(parsedLogs).length > 0) {
      resolvedPRs = migrateHistoricalPRs(parsedLogs);
    }
    setPersonalRecords(resolvedPRs);

    const resolvedTMs = isPlainObject(data.training_maxes) ? data.training_maxes : {};
    setTrainingMaxes(resolvedTMs);

    // Cache in localStorage
    try {
      localStorage.setItem('workout-logs', JSON.stringify(parsedLogs));
      localStorage.setItem('workout-blocks', JSON.stringify(resolvedBlocks));
      localStorage.setItem('personal-records', JSON.stringify(resolvedPRs));
      localStorage.setItem('current-block', JSON.stringify(parsedBlock));
      localStorage.setItem('block-metadata', JSON.stringify(merged));
      localStorage.setItem('training-maxes', JSON.stringify(resolvedTMs));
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
    let cancelled = false;

    const loadData = async () => {
      setDataLoaded(false);
      if (import.meta.env.VITE_TEST_HOOKS === '1') {
        try {
          if (localStorage.getItem('__wt_verify_slow_load') === '1') {
            await new Promise(r => setTimeout(r, 450));
          }
        } catch { /* ignore */ }
      }
      if (cancelled) return;
      let hadData = hasStoredData();

      if (user && supabase) {
        try {
          const { data, error } = await supabase
            .from('user_data')
            .select('*')
            .eq('id', user.id)
            .single();
          if (cancelled) return;

          if (error && error.code === 'PGRST116') {
            // No row exists yet: load local data, it will auto-sync to cloud
            const { error: insertError } = await supabase.from('user_data').insert({ id: user.id });
            if (cancelled) return;
            if (insertError) {
              console.error('Error creating user_data row:', insertError);
            }
            loadFromLocalStorage();
          } else if (error) {
            throw error;
          } else {
            // Prefer cloud data: unless this device has a committed save the cloud never
            // confirmed (see SYNC_PENDING_KEY). Then local is newer: load it, and the autosave
            // effect pushes it up and clears the marker.
            const hasCloudData = hasNonEmptyCloudData(data);
            const localIsAhead = hadData && syncMarkerFor(user.id, readSyncPending());
            if (hasCloudData && !localIsAhead) {
              loadFromCloud(data);
              hadData = true;
            } else {
              loadFromLocalStorage();
            }
          }
        } catch (error) {
          if (cancelled) return;
          // No internet or Supabase error: silently fall back to local
          console.error('Error loading from Supabase:', error);
          loadFromLocalStorage();
        }
      } else {
        // Not logged in - use localStorage
        loadFromLocalStorage();
      }

      if (cancelled) return;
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

    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  // Save data
  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
      try {
        localStorage.setItem('workout-logs', JSON.stringify(workoutLogs));
      } catch (error) {
        console.error('Error saving:', error);
      }
    }
  }, [workoutLogs, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
      try {
        localStorage.setItem('workout-blocks', JSON.stringify(blocks));
      } catch (error) {
        console.error('Error saving:', error);
      }
    }
  }, [blocks, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
      try {
        localStorage.setItem('personal-records', JSON.stringify(personalRecords));
      } catch (error) {
        console.error('Error saving personal records:', error);
      }
    }
  }, [personalRecords, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
      try {
        localStorage.setItem('training-maxes', JSON.stringify(trainingMaxes));
      } catch (error) {
        console.error('Error saving training maxes:', error);
      }
    }
  }, [trainingMaxes, dataLoaded]);

  // Auto training maxes (v3.2): every logged strength exercise gets a TM, and auto TMs follow new e1RMs.
  React.useEffect(() => {
    if (!dataLoaded || signingOutRef.current) return;
    setTrainingMaxes(prev => buildAutoTrainingMaxes(workoutLogs, prev, todayLocalISO()).map);
  }, [workoutLogs, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
      try {
        localStorage.setItem('current-block', JSON.stringify(currentBlock));
      } catch (error) {
        console.error('Error saving current block:', error);
      }
    }
  }, [currentBlock, dataLoaded]);

  React.useEffect(() => {
    if (dataLoaded && !signingOutRef.current) {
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

  // Debounced, serialized save to Supabase. Reads the latest state from syncPayloadRef so
  // listeners and retry timers stay stable and concurrent calls queue cleanly behind any
  // in-flight request instead of racing out of order. A failed fetch while a save is waiting
  // stays Pending (the chip retries on reconnect). An API rejection, code and all, is Error.
  const upsertToSupabase = useCallback(async () => {
    if (signingOutRef.current) return;
    // dataLoaded guards the empty initial state. A reconnect poll must not upload
    // that blank state over a save that is still being read from storage.
    const initial = syncPayloadRef.current;
    if (!initial.user || !supabase || !initial.dataLoaded) return;

    if (inFlightUpsertRef.current) {
      queuedUpsertRef.current = true;
      return inFlightUpsertRef.current;
    }

    const runLoop = async () => {
      try {
        do {
          queuedUpsertRef.current = false;
          if (signingOutRef.current) break;
          const current = syncPayloadRef.current;
          if (!current.user || !supabase || !current.dataLoaded) break;
          const targetUserId = current.user.id;
          const pendingToken = readSyncPending(); // captured before the request so a later save isn't cleared by it
          try {
            const { error } = await supabase
              .from('user_data')
              .upsert({
                id: targetUserId,
                workout_logs: current.workoutLogs,
                blocks: current.blocks,
                personal_records: current.personalRecords,
                current_block: current.currentBlock,
                block_metadata: current.blockMetadata,
                training_maxes: current.trainingMaxes
              });

            if (error) throw error;
            if (signingOutRef.current || syncPayloadRef.current.user?.id !== targetUserId) break;
            clearSyncPending(pendingToken);
            if (queuedUpsertRef.current || syncMarkerFor(targetUserId, readSyncPending())) {
              setCloudSync({ phase: 'pending', detail: '' });
            } else {
              setCloudSync({ phase: 'synced', detail: '' });
            }
          } catch (error) {
            console.error('Error saving to Supabase:', error);
            if (signingOutRef.current || syncPayloadRef.current.user?.id !== targetUserId) break;
            const offline = isOfflineSyncError(error, typeof navigator === 'undefined' ? true : navigator.onLine);
            const waiting = syncMarkerFor(targetUserId, pendingToken)
              || syncMarkerFor(targetUserId, readSyncPending())
              || cloudSyncRef.current.phase === 'pending';
            if (offline && waiting) {
              setCloudSync({ phase: 'pending', detail: '' });
            } else if (!offline) {
              const detail = String(error?.message || 'Cloud save failed').slice(0, 180);
              setCloudSync({ phase: 'error', detail });
            }
            queuedUpsertRef.current = false;
            break;
          }
        } while (queuedUpsertRef.current);
      } finally {
        inFlightUpsertRef.current = null;
      }
    };

    const promise = runLoop();
    inFlightUpsertRef.current = promise;
    return promise;
  }, []);

  const saveToSupabase = useCallback(() => {
    const { user: currentUser, dataLoaded: loaded } = syncPayloadRef.current;
    if (!currentUser || !supabase || !loaded || signingOutRef.current) return;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      upsertToSupabase();
    }, 1000);
  }, [upsertToSupabase]);

  // Trigger Supabase sync when data changes
  React.useEffect(() => {
    saveToSupabase();
  }, [user, dataLoaded, workoutLogs, blocks, personalRecords, currentBlock, blockMetadata, trainingMaxes, saveToSupabase]);

  // Helper to update template/metadata state without leaving stale local state behind.
  const clearAllPendingTimers = () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    clearPendingDraft();
  };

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
  }, [user, upsertToSupabase]);

  // Rest timer completion alarm: scheduled with a single setTimeout from endsAt/Date.now() instead
  // of a 1s root interval, so the main WorkoutTracker stays completely idle while resting.
  // RestTimerBar runs its own local 1s display tick from endsAt.
  React.useEffect(() => {
    if (!restTimer || !restTimer.running) return undefined;
    const remaining = Math.max(0, restTimer.endsAt - Date.now());
    const finish = () => {
      setRestTimer(prev => (prev && prev.running && prev.endsAt <= Date.now()) ? { ...prev, running: false, remainingMs: 0 } : prev);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      playRestBeep();
    };
    if (remaining <= 0) {
      finish();
      return undefined;
    }
    const id = setTimeout(finish, remaining);
    return () => clearTimeout(id);
  }, [restTimer?.running, restTimer?.exIdx, restTimer?.setIdx, restTimer?.endsAt]);

  // Settle an already-expired rest timer immediately when the phone unlocks or tab regains visibility.
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setRestTimer(prev => {
          if (prev && prev.running && prev.endsAt <= Date.now()) {
            return { ...prev, running: false, remainingMs: 0 };
          }
          return prev;
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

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
      const now = Date.now();
      if (!parsed || typeof parsed._savedAt !== 'number' || now - parsed._savedAt > 10 * 60 * 1000) {
        localStorage.removeItem('rest-timer');
        return;
      }
      delete parsed._savedAt;
      if (parsed.running && typeof parsed.endsAt === 'number' && parsed.endsAt <= now) {
        setRestTimer({ ...parsed, running: false, remainingMs: 0 });
      } else {
        setRestTimer(parsed);
      }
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
  // Single chokepoint for every draft write, so bumping draftsVersion here is enough to make
  // the (non-reactive) localStorage drafts observable by the calendar's recovery banner.
  const writeDraftsObject = (drafts) => {
    const ok = writeDraftsSafe(drafts);
    if (ok) setDraftsVersion(v => v + 1);
    return ok;
  };

  const currentLogKey = selectedDay ? `block${currentBlock}-week${currentWeek}-${selectedDay}` : null;
  draftLatestRef.current = { currentLogKey, logDate, exercises, view };

  const clearPendingDraft = () => {
    if (draftDebounceRef.current) {
      clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    setDraftSaving(false);
  };

  const saveDraftNow = () => {
    const latest = draftLatestRef.current;
    if (!latest.currentLogKey) return false;
    const drafts = pruneOldDrafts(readDrafts());
    const savedAt = Date.now();
    drafts[latest.currentLogKey] = { date: latest.logDate, exercises: latest.exercises, savedAt };
    const ok = writeDraftsObject(drafts);
    setDraftSaving(false);
    if (!ok) {
      setSaveNotice({ kind: 'error', message: 'Could not save draft locally (storage full).' });
      return false;
    }
    setDraftSavedAt(savedAt);
    return true;
  };

  const flushPendingDraft = () => {
    if (draftDebounceRef.current) {
      clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
      saveDraftNow();
    }
  };

  const deleteDraft = (logKey) => {
    if (logKey === draftLatestRef.current.currentLogKey) clearPendingDraft();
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
      setDraftSaving(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercises, logDate, view, currentLogKey]);

  // Flush a pending draft write immediately when the tab is hidden/closed: the 500ms debounce
  // can get frozen before it fires on mobile. Listeners are registered once and read from
  // draftLatestRef so keystrokes never tear down and re-attach DOM listeners.
  React.useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPendingDraft();
    };
    const handlePageHide = () => flushPendingDraft();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    const name = normalizeExerciseName(exerciseName);
    if (!name) return;
    setTrainingMaxes(prev => foldTrainingMax(prev, name, true1RM, pct, todayLocalISO(), { historySource: 'manual' }));
    markDirtyForSync();
  };

  // Shared helper so both renameExercise and mergeExercises keep plans, TM snapshots, template
  // links, and in-progress drafts in sync.
  const relabelMetadataAndDrafts = (sources, toName) => {
    const trimmedSources = new Set(Array.from(sources).map(s => String(s || '').trim()).filter(Boolean));
    const hasSource = (val) => typeof val === 'string' && trimmedSources.has(val.trim());
    const relinkField = (ex, field) => {
      if (hasSource(ex[field])) ex[field] = toName;
    };
    setBlocks(prev => {
      const nb = structuredClone(prev);
      Object.values(nb[0]?.template || {}).forEach(day =>
        (day.exercises || []).forEach(ex => {
          if (hasSource(ex.name)) ex.name = toName;
          relinkField(ex, 'tmLink');
          relinkField(ex, 'linkedTM');
        })
      );
      return nb;
    });
    setBlockMetadata(prev => relabelBlockMetadata(prev, trimmedSources, toName));
    const drafts = readDrafts();
    let draftsTouched = false;
    Object.values(drafts).forEach(draft => {
      (draft.exercises || []).forEach(ex => {
        if (hasSource(ex.name)) {
          ex.name = toName;
          draftsTouched = true;
        }
        ['tmLink', 'linkedTM'].forEach((field) => {
          if (hasSource(ex[field])) {
            ex[field] = toName;
            draftsTouched = true;
          }
        });
      });
    });
    if (draftsTouched) writeDraftsObject(drafts);
  };

  const markDirtyForSync = () => {
    if (user?.id) {
      markSyncPending(user.id);
      setCloudSync({ phase: 'pending', detail: '' });
    }
  };

  const renameExercise = (oldName, newName) => {
    const oldTrim = normalizeExerciseName(oldName);
    const n = normalizeExerciseName(newName);
    if (!oldTrim || !n) return;
    if (String(oldName) === String(newName)) return;
    const conflict = allKnownExerciseNames.find(
      (k) => normalizeExerciseName(k).toLowerCase() === n.toLowerCase() && normalizeExerciseName(k) !== oldTrim
    );
    if (conflict) {
      mergeExercises([oldTrim], conflict);
      return;
    }
    const matchesOld = (val) => typeof val === 'string' && val.trim() === oldTrim;
    setWorkoutLogs(prev => {
      const updated = {};
      Object.entries(prev).forEach(([key, log]) => {
        updated[key] = {
          ...log,
          exercises: log.exercises?.map(ex => {
            const renameName = matchesOld(ex.name);
            const renameLink = matchesOld(ex.tmLink);
            if (!renameName && !renameLink) return ex;
            return {
              ...ex,
              ...(renameName ? { name: n } : {}),
              ...(renameLink ? { tmLink: n } : {}),
            };
          }) || []
        };
      });
      return updated;
    });
    setPersonalRecords(prev => {
      const matchedKeys = Object.keys(prev).filter(k => k.trim() === oldTrim);
      if (matchedKeys.length === 0) return prev;
      const updated = { ...prev };
      const entry = updated[oldTrim] ?? updated[matchedKeys[0]];
      matchedKeys.forEach(k => delete updated[k]);
      updated[n] = entry;
      return updated;
    });
    setTrainingMaxes(prev => {
      const matchedKeys = Object.keys(prev).filter(k => k.trim() === oldTrim);
      if (matchedKeys.length === 0) return prev;
      const updated = { ...prev };
      const entry = updated[oldTrim] ?? updated[matchedKeys[0]];
      matchedKeys.forEach(k => delete updated[k]);
      updated[n] = entry;
      return updated;
    });
    relabelMetadataAndDrafts(new Set([oldTrim]), n);
    if (selectedExerciseHistory && selectedExerciseHistory.trim() === oldTrim) setSelectedExerciseHistory(n);
    markDirtyForSync();
  };

  const deleteTrainingMax = (name) => {
    const targetTrim = normalizeExerciseName(name);
    if (!targetTrim) return;
    const matchesTarget = (val) => typeof val === 'string' && normalizeExerciseName(val) === targetTrim;
    setTrainingMaxes((prev) => {
      const key = Object.keys(prev).find((k) => normalizeExerciseName(k) === targetTrim);
      if (!key) return prev;
      const updated = { ...prev };
      delete updated[key];
      return updated;
    });
    setBlocks((prev) => {
      const nb = structuredClone(prev);
      Object.values(nb[0]?.template || {}).forEach((day) => {
        if (!Array.isArray(day.exercises)) return;
        day.exercises.forEach((ex) => {
          if (matchesTarget(ex.tmLink)) ex.tmLink = undefined;
          if (matchesTarget(ex.linkedTM)) ex.linkedTM = undefined;
        });
      });
      return nb;
    });
    setWorkoutLogs((prev) => {
      let touched = false;
      const updated = {};
      Object.entries(prev).forEach(([key, log]) => {
        const exercises = (log.exercises || []).map((ex) => {
          let next = ex;
          if (matchesTarget(ex.tmLink)) {
            next = { ...next, tmLink: undefined };
            touched = true;
          }
          if (matchesTarget(ex.linkedTM)) {
            next = { ...next, linkedTM: undefined };
            touched = true;
          }
          return next;
        });
        updated[key] = touched ? { ...log, exercises } : log;
      });
      return touched ? updated : prev;
    });
    setBlockMetadata((prev) => {
      const cleared = { ...prev };
      let metaTouched = false;
      Object.entries(cleared).forEach(([blockKey, meta]) => {
        if (!meta) return;
        let nextMeta = meta;
        if (meta.trainingMaxSnapshot) {
          const snapKey = Object.keys(meta.trainingMaxSnapshot).find((k) => normalizeExerciseName(k) === targetTrim);
          if (snapKey) {
            const newSnap = { ...meta.trainingMaxSnapshot };
            delete newSnap[snapKey];
            nextMeta = { ...nextMeta, trainingMaxSnapshot: newSnap };
            metaTouched = true;
          }
        }
        if (meta.plans) {
          let plansChanged = false;
          const newPlans = {};
          Object.entries(meta.plans).forEach(([pk, plan]) => {
            const nextEx = (plan.exercises || []).map((ex) => {
              let n = ex;
              if (matchesTarget(ex.tmLink)) {
                n = { ...n, tmLink: undefined };
                plansChanged = true;
              }
              if (matchesTarget(ex.linkedTM)) {
                n = { ...n, linkedTM: undefined };
                plansChanged = true;
              }
              return n;
            });
            newPlans[pk] = plansChanged ? { ...plan, exercises: nextEx } : plan;
          });
          if (plansChanged) {
            nextMeta = { ...nextMeta, plans: newPlans };
            metaTouched = true;
          }
        }
        if (nextMeta !== meta) cleared[blockKey] = nextMeta;
      });
      return metaTouched ? cleared : prev;
    });
    const drafts = readDrafts();
    let draftsTouched = false;
    Object.values(drafts).forEach((draft) => {
      (draft.exercises || []).forEach((ex) => {
        if (matchesTarget(ex.tmLink)) {
          ex.tmLink = undefined;
          draftsTouched = true;
        }
        if (matchesTarget(ex.linkedTM)) {
          ex.linkedTM = undefined;
          draftsTouched = true;
        }
      });
    });
    if (draftsTouched) writeDraftsObject(drafts);
    markDirtyForSync();
  };

  const renameTrainingMax = (oldName, newName) => {
    const n = normalizeExerciseName(newName);
    const tmKey = Object.keys(trainingMaxes).find((k) => k === oldName)
      || Object.keys(trainingMaxes).find((k) => normalizeExerciseName(k) === normalizeExerciseName(oldName))
      || normalizeExerciseName(oldName);
    if (!n || !tmKey) return;
    if (n === tmKey) return;
    const hasLogs = Object.values(workoutLogs).some((log) =>
      (log.exercises || []).some((ex) => normalizeExerciseName(ex.name) === normalizeExerciseName(tmKey))
    );
    if (hasLogs || personalRecords[tmKey] || personalRecords[n]) {
      renameExercise(tmKey, n);
      return;
    }
    setTrainingMaxes((prev) => {
      const key = Object.keys(prev).find((k) => k === tmKey) || Object.keys(prev).find((k) => normalizeExerciseName(k) === normalizeExerciseName(tmKey));
      if (!key) return prev;
      const conflictKey = Object.keys(prev).find((k) => normalizeExerciseName(k) === n && k !== key);
      if (conflictKey) {
        return mergeTrainingMaxMapKeys(prev, [key], n);
      }
      const updated = { ...prev };
      updated[n] = updated[key];
      delete updated[key];
      return updated;
    });
    relabelMetadataAndDrafts(new Set([tmKey]), n);
    markDirtyForSync();
  };

  const deleteExercise = (name) => {
    const targetTrim = normalizeExerciseName(name);
    if (!targetTrim) return;
    const matchesTarget = (val) => typeof val === 'string' && normalizeExerciseName(val) === targetTrim;
    setWorkoutLogs(prev => {
      const updated = {};
      Object.entries(prev).forEach(([key, log]) => {
        const filtered = (log.exercises?.filter(ex => !matchesTarget(ex.name)) || [])
          .map(ex => (matchesTarget(ex.tmLink) ? { ...ex, tmLink: undefined } : ex));
        updated[key] = { ...log, exercises: filtered };
      });
      return updated;
    });
    setPersonalRecords(prev => {
      const matchedKeys = Object.keys(prev).filter(k => k.trim() === targetTrim);
      if (matchedKeys.length === 0) return prev;
      const updated = { ...prev };
      matchedKeys.forEach(k => delete updated[k]);
      return updated;
    });
    setTrainingMaxes(prev => {
      const matchedKeys = Object.keys(prev).filter(k => k.trim() === targetTrim);
      if (matchedKeys.length === 0) return prev;
      const updated = { ...prev };
      matchedKeys.forEach(k => delete updated[k]);
      return updated;
    });
    setBlocks(prev => {
      const nb = structuredClone(prev);
      Object.values(nb[0]?.template || {}).forEach(day => {
        if (!Array.isArray(day.exercises)) return;
        day.exercises = day.exercises
          .filter(ex => !matchesTarget(ex.name))
          .map(ex => (matchesTarget(ex.tmLink) ? { ...ex, tmLink: undefined } : ex));
      });
      return nb;
    });
    setBlockMetadata(prev => removeExerciseFromBlockMetadata(prev, targetTrim));
    const drafts = readDrafts();
    let draftsTouched = false;
    Object.values(drafts).forEach(draft => {
      if (!Array.isArray(draft.exercises)) return;
      let changed = false;
      const filtered = [];
      draft.exercises.forEach(ex => {
        if (matchesTarget(ex.name)) {
          changed = true;
          return;
        }
        if (matchesTarget(ex.tmLink)) {
          changed = true;
          filtered.push({ ...ex, tmLink: undefined });
          return;
        }
        filtered.push(ex);
      });
      if (changed) {
        draft.exercises = filtered;
        draftsTouched = true;
      }
    });
    if (draftsTouched) writeDraftsObject(drafts);
    if (selectedExerciseHistory && selectedExerciseHistory.trim() === targetTrim) setSelectedExerciseHistory(null);
    markDirtyForSync();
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
    if (user?.id) {
      markSyncPending(user.id);
      setCloudSync({ phase: 'pending', detail: '' });
    }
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
          const tm = lookupTrainingMax(tmKey);
          if (tm && Number.isFinite(tm.trainingMax) && tm.trainingMax > 0 && weights.length > 0) {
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
    markDirtyForSync();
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
    signingOutRef.current = true;
    clearAllPendingTimers();
    queuedUpsertRef.current = false;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        signingOutRef.current = false;
        setSaveNotice({ kind: 'error', message: error.message || 'Could not sign out. Please try again.' });
        return;
      }
    } catch (err) {
      signingOutRef.current = false;
      setSaveNotice({ kind: 'error', message: err?.message || 'Could not sign out. Please try again.' });
      return;
    }
    syncPayloadRef.current = { ...syncPayloadRef.current, user: null, dataLoaded: false };
    setDataLoaded(false);
    setUser(null);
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
    setBlocks([createEmptyBlock()]);
    setWorkoutLogs({});
    setPersonalRecords({});
    setTrainingMaxes({});
    setBlockMetadata({ 1: { name: 'Cycle 1', startDate: todayLocalISO(), currentWeek: 1 } });
    setCurrentBlock(1);
    setCurrentWeek(1);
    setSelectedDay(null);
    setExercises([]);
    setSelectedExerciseHistory(null);
    setView('calendar');
    setCloudSync({ phase: 'idle', detail: '' });
    setSessionTimer(null);
    stopRestTimer();
    setPrefilled(false);
    setLogDate('');
    setDraftSavedAt(null);
    setDraftBanner(null);
    setPlanBanner(null);
    openedSnapshotRef.current = null;
    setDraftsVersion(v => v + 1);
    signingOutRef.current = false;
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
      const name = normalizeExerciseName(n);
      if (!name) return;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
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
          const k = trainingMaxCycleGroupKey(name);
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
    markDirtyForSync();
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
    setRolloverSelected(rows.reduce((acc, _, i) => { acc[i] = false; return acc; }, {}));
    setRolloverEdits({});
    setRolloverUntrained(untrained);
    setShowRolloverModal(true);
  };

  // Merge one or more exercises' entire history into another (relabel logs, recompute PRs, fold TMs & template).
  // fromNames may be a single name or an array; all are folded into toName in one pass.
  const mergeExercises = (fromNames, toName) => {
    const cleanTarget = normalizeExerciseName(toName);
    const sources = new Set(
      (Array.isArray(fromNames) ? fromNames : [fromNames])
        .map((n) => normalizeExerciseName(n))
        .filter((n) => n && n !== cleanTarget)
    );
    if (!cleanTarget || sources.size === 0) return;
    // Relabel logs (both exercise name and tmLink).
    const newLogs = {};
    Object.entries(workoutLogs).forEach(([key, log]) => {
      newLogs[key] = {
        ...log,
        exercises: (log.exercises || []).map(ex => {
          const renameName = sources.has(String(ex.name || '').trim());
          const linkFields = ['tmLink', 'linkedTM'];
          const linkHits = linkFields.filter((f) => sources.has(String(ex[f] || '').trim()));
          if (!renameName && linkHits.length === 0) return ex;
          const patch = { ...(renameName ? { name: cleanTarget } : {}) };
          linkHits.forEach((f) => { patch[f] = cleanTarget; });
          return { ...ex, ...patch };
        })
      };
    });
    setWorkoutLogs(newLogs);
    // Recompute PRs from the merged logs so nothing is lost or double-counted.
    setPersonalRecords(migrateHistoricalPRs(newLogs));
    setTrainingMaxes((prev) => mergeTrainingMaxMapKeys(prev, Array.from(sources), cleanTarget));
    relabelMetadataAndDrafts(sources, cleanTarget);
    if (selectedExerciseHistory && sources.has(String(selectedExerciseHistory).trim())) {
      setSelectedExerciseHistory(cleanTarget);
    }
    markDirtyForSync();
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

  // O(N_logs) single-pass lookup map so rendering exercise cards is O(1) per card instead of
  // rescanning every workout log on every keystroke or render.
  const previousSessionMap = useMemo(
    () => buildPreviousSessionMap(workoutLogs, currentLogKey),
    [workoutLogs, currentLogKey]
  );

  const getPreviousSession = (exerciseName) => {
    const k = String(exerciseName || '').toLowerCase().trim();
    return k ? (previousSessionMap.get(k) || null) : null;
  };

  // Memoize fuzzy duplicate-name matches against the exercise library so numeric set edits
  // never re-tokenize or re-score Jaccard similarity across all known names.
  const currentExerciseNamesKey = useMemo(
    () => exercises.map(ex => String(ex.name || '').trim()).join('\u0000'),
    [exercises]
  );
  const similarExerciseByName = useMemo(() => {
    const map = new Map();
    const names = new Set(currentExerciseNamesKey.split('\u0000').filter(n => n.length >= 3));
    names.forEach(name => {
      const lower = name.toLowerCase();
      if (map.has(lower)) return;
      const candidates = allKnownExerciseNames.filter(n => n.toLowerCase().trim() !== lower);
      const similar = findSimilarExercise(name, candidates);
      if (similar) map.set(lower, similar);
    });
    return map;
  }, [allKnownExerciseNames, currentExerciseNamesKey]);

  // Parse first number from a reps string like "8-12" or "6" for pre-filling set inputs
  const parseTargetReps = (repsStr) => {
    if (!repsStr) return '';
    const match = String(repsStr).match(/\d+/);
    return match ? match[0] : '';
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
    if (!selectedDay || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {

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
    if (user?.id) {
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

    // Committed: cancel any pending debounced draft write BEFORE deleting so it can't resurrect
    // 500ms later (e.g. when a PR or TM modal keeps view === 'log' after Save).
    clearPendingDraft();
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
      message: `Saved ${DAY_LABELS[selectedDay]} \u00b7 Week ${currentWeek} \u00b7 ${formatDate(date)}`
    });

    // Build training-max suggestions from what was just logged (applied only on user confirm)
    const suggestions = buildTMSuggestions(cleaned);
    setTmSuggestions(suggestions);
    setTmSuggestSelected(suggestions.reduce((acc, _, i) => { acc[i] = true; return acc; }, {}));
    setPrTMSaved({});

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
    } finally {
      saveBusyRef.current = false;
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
    if (user?.id) {
      markSyncPending(user.id);
      setCloudSync({ phase: 'pending', detail: '' });
    }

    clearPendingDraft();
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
      message: `Planned ${DAY_LABELS[selectedDay]} \u00b7 Week ${currentWeek}`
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
      renameTrainingMax,
      deleteTrainingMax,
      startNewCycle,
      buildCycleRolloverSuggestions: () => buildCycleRolloverSuggestions(currentBlock),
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
  }, [trainingMaxes, workoutLogs, blockMetadata, sessionTimer, exercises, blocks, personalRecords, currentBlock, currentWeek, mergeExercises, loadDayIntoLogView, renameTrainingMax, deleteTrainingMax, startNewCycle, buildCycleRolloverSuggestions]);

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
      const previousSession = getPreviousSession(exercise.name);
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

  const closePRModal = () => {
    setShowPRModal(false);
    setNewPRs([]);
    setPrTMSaved({});
    if (tmSuggestions.length > 0) {
      setShowTMSuggestModal(true);
    } else {
      setPrefilled(false);
      setView('calendar');
    }
  };

  const closeTMSuggestModal = () => {
    setShowTMSuggestModal(false);
    setTmSuggestions([]);
    setTmSuggestSelected({});
    setPrefilled(false);
    setView('calendar');
  };

  React.useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (showTMModal) setShowTMModal(false);
      else if (importReview) setImportReview(null);
      else if (showAuthModal) closeAuthModal();
      else if (showExitConfirm) setShowExitConfirm(false);
      else if (showPRModal) closePRModal();
      else if (showOnboarding) {
        setShowOnboarding(false);
        localStorage.setItem('onboarding-complete', 'true');
      } else if (showRolloverModal) {
        setShowRolloverModal(false);
        setRolloverSuggestions([]);
        setRolloverSelected({});
        setRolloverEdits({});
        setRolloverUntrained(0);
      } else if (showTMSuggestModal) closeTMSuggestModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showTMModal, importReview, showAuthModal, showExitConfirm, showPRModal, tmSuggestions.length, showOnboarding, showRolloverModal, showTMSuggestModal]);

  const switchView = (nextView) => {
    flushPendingDraft();
    setView(nextView);
  };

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
          onClick={() => switchView('calendar')}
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
          onClick={() => switchView('progress')}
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
          onClick={() => switchView('template')}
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
            <p className="text-gray-400 text-sm">{authLoading ? 'Checking sign-in...' : 'Syncing your workouts...'}</p>
          </div>
        ) : (
        <>
        {view === 'progress' && (
          <ErrorBoundary key={progressAttempt} compact label="Progress charts" onReset={retryProgressView}>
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
                    markDirtyForSync();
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
                onRenameTrainingMax={renameTrainingMax}
                onDeleteTrainingMax={deleteTrainingMax}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Template Editor View */}
        {view === 'template' && (
          <ErrorBoundary key={templateAttempt} compact label="Template editor" onReset={retryTemplateView}>
            <Suspense fallback={(
              <div className="flex flex-col items-center justify-center py-20 gap-3" role="status" aria-live="polite">
                <RefreshCw className="w-8 h-8 text-emerald-400 animate-spin" aria-hidden="true" />
                <p className="text-gray-400 text-sm">Loading template editor...</p>
              </div>
            )}>
              <TemplateView
                blocks={blocks}
                blockMetadata={blockMetadata}
                currentBlock={currentBlock}
                trainingMaxes={trainingMaxes}
                expandedTemplateItem={expandedTemplateItem}
                setExpandedTemplateItem={setExpandedTemplateItem}
                lookupTrainingMax={lookupTrainingMax}
                getPercentageWeight={getPercentageWeight}
                updateTemplateBlock={(mutator) => {
                  updateTemplateBlock(mutator);
                  markDirtyForSync();
                }}
                onUpdateBlockName={(name) => {
                  setBlockMetadata(prev => ({
                    ...prev,
                    [currentBlock]: { ...prev[currentBlock], name },
                  }));
                  markDirtyForSync();
                }}
                onResetTemplate={(emptyBlock) => {
                  setBlocks(prev => [emptyBlock, ...prev.slice(1)]);
                  markDirtyForSync();
                }}
                onFullReset={() => {
                  clearAllPendingTimers();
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
                  markDirtyForSync();
                }}
                onExportData={exportData}
                onImportData={importData}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Calendar View */}
        {view === 'calendar' && (
          <CalendarView
            currentBlock={currentBlock}
            currentWeek={currentWeek}
            setCurrentWeek={setCurrentWeek}
            blockMetadata={blockMetadata}
            blocks={blocks}
            workoutLogs={workoutLogs}
            visibleDays={visibleDays}
            nextUpSlot={nextUpSlot}
            uncommittedDrafts={uncommittedDrafts}
            timeAgo={timeAgo}
            getPlan={getPlan}
            onLoadDay={loadDayIntoLogView}
            onDeleteDraft={deleteDraft}
            onSetWeek1AsTemplate={handleSetWeek1AsTemplate}
            onNewCycleClick={handleNewCycleClick}
            onOpenTemplate={() => switchView('template')}
          />
        )}

        {/* Log View */}
        {view === 'log' && selectedDay && (
          <ErrorBoundary compact label="Workout log">
            <LogView
                selectedDay={selectedDay}
                currentBlock={currentBlock}
                currentWeek={currentWeek}
                template={getCurrentTemplate()}
                workoutLogs={workoutLogs}
                currentLogKey={currentLogKey}
                logDate={logDate}
                setLogDate={setLogDate}
                exercises={exercises}
                setExercises={setExercises}
                expandedExIdx={expandedExIdx}
                setExpandedExIdx={setExpandedExIdx}
                prefilled={prefilled}
                setPrefilled={setPrefilled}
                draftBanner={draftBanner}
                setDraftBanner={setDraftBanner}
                draftSavedAt={draftSavedAt}
                setDraftSavedAt={setDraftSavedAt}
                draftSaving={draftSaving}
                planBanner={planBanner}
                setPlanBanner={setPlanBanner}
                sessionTimer={sessionTimer}
                pauseResumeSession={pauseResumeSession}
                resetSession={resetSession}
                restTimer={restTimer}
                restDuration={restDuration}
                restMuted={restMuted}
                setRestMuted={setRestMuted}
                startRestTimer={startRestTimer}
                pauseResumeRestTimer={pauseResumeRestTimer}
                stopRestTimer={stopRestTimer}
                adjustRestTimer={adjustRestTimer}
                adjustRestDuration={adjustRestDuration}
                fuse={fuse}
                exerciseSuggestions={exerciseSuggestions}
                setExerciseSuggestions={setExerciseSuggestions}
                activeSuggestionIndex={activeSuggestionIndex}
                setActiveSuggestionIndex={setActiveSuggestionIndex}
                draggedExIdx={draggedExIdx}
                setDraggedExIdx={setDraggedExIdx}
                dragOverExIdx={dragOverExIdx}
                setDragOverExIdx={setDragOverExIdx}
                similarExerciseByName={similarExerciseByName}
                isPlanningDay={isPlanningDay}
                hasSaveableExercise={hasSaveableExercise}
                getPreviousSession={getPreviousSession}
                lookupTrainingMax={lookupTrainingMax}
                parseTargetReps={parseTargetReps}
                buildExercisesFromTemplate={buildExercisesFromTemplate}
                updateExercise={updateExercise}
                updateExerciseSet={updateExerciseSet}
                moveExercise={moveExercise}
                toggleSetCompleted={toggleSetCompleted}
                deleteDraft={deleteDraft}
                deletePlan={deletePlan}
                loadDayIntoLogView={loadDayIntoLogView}
                handleSaveWorkout={handleSaveWorkout}
                handleSavePlan={handleSavePlan}
                timeAgo={timeAgo}
                onRequestClose={() => {
                  const isDirty = openedSnapshotRef.current !== null && JSON.stringify({ exercises, logDate }) !== openedSnapshotRef.current;
                  if (isDirty) {
                    setShowExitConfirm(true);
                  } else {
                    setPrefilled(false);
                    setView('calendar');
                  }
                }}
              />
          </ErrorBoundary>
        )}
        </>
        )}
      </div>

      {/* Save outcome. Success auto-clears; an error stays until dismissed: a failed save is
          exactly the case where a toast that disappears would leave the user thinking it worked. */}
      <NoticeToast notice={importNotice} onDismiss={() => setImportNotice(null)} testId="import-notice" />
      <NoticeToast notice={saveNotice} onDismiss={() => setSaveNotice(null)} />

      {showExitConfirm && (
        <ExitConfirmModal
          isPlanningDay={isPlanningDay}
          onClose={() => setShowExitConfirm(false)}
          onSavePlan={() => { setShowExitConfirm(false); handleSavePlan(); }}
          onLeaveKeepDraft={() => {
            flushPendingDraft();
            setShowExitConfirm(false);
            setPrefilled(false);
            setView('calendar');
          }}
          onDiscardDraft={() => {
            if (currentLogKey) deleteDraft(currentLogKey);
            setDraftSavedAt(null);
            setShowExitConfirm(false);
            setPrefilled(false);
            setView('calendar');
          }}
        />
      )}

      {showPRModal && newPRs.length > 0 && (
        <PRCelebrationModal
          newPRs={newPRs}
          trainingMaxes={trainingMaxes}
          prTMSaved={prTMSaved}
          onSavePRAsTM={(pr, idx) => {
            const existingPct = lookupTrainingMax(pr.exerciseName)?.trainingMaxPercent || DEFAULT_TM_PERCENT;
            saveTrainingMax(pr.exerciseName, pr.value, existingPct);
            setPrTMSaved(prev => ({ ...prev, [idx]: true }));
          }}
          onContinue={closePRModal}
        />
      )}

      {showTMSuggestModal && tmSuggestions.length > 0 && (
        <TMSuggestionsModal
          tmSuggestions={tmSuggestions}
          tmSuggestSelected={tmSuggestSelected}
          setTmSuggestSelected={setTmSuggestSelected}
          onSkip={closeTMSuggestModal}
          onApply={() => {
            tmSuggestions.forEach((s, idx) => {
              if (tmSuggestSelected[idx]) saveTrainingMax(s.targetKey, s.suggestedTrue1RM, s.pct);
            });
            closeTMSuggestModal();
          }}
        />
      )}

      {showRolloverModal && rolloverSuggestions.length > 0 && (
        <CycleRolloverModal
          rolloverSuggestions={rolloverSuggestions}
          rolloverSelected={rolloverSelected}
          setRolloverSelected={setRolloverSelected}
          rolloverEdits={rolloverEdits}
          setRolloverEdits={setRolloverEdits}
          rolloverUntrained={rolloverUntrained}
          onSkip={() => startNewCycle([])}
          onApply={() => {
            startNewCycle(applyCycleRolloverRows(rolloverSuggestions, rolloverSelected, rolloverEdits));
          }}
        />
      )}

      {showTMModal && (
        <TrainingMaxModal
          tmModalIsNew={tmModalIsNew}
          tmModalExercise={tmModalExercise}
          setTmModalExercise={setTmModalExercise}
          tmModalCalcWeight={tmModalCalcWeight}
          setTmModalCalcWeight={setTmModalCalcWeight}
          tmModalCalcReps={tmModalCalcReps}
          setTmModalCalcReps={setTmModalCalcReps}
          tmModalTrueRM={tmModalTrueRM}
          setTmModalTrueRM={setTmModalTrueRM}
          tmModalPercent={tmModalPercent}
          setTmModalPercent={setTmModalPercent}
          getAllExerciseNames={getAllExerciseNames}
          personalRecords={personalRecords}
          onSave={() => {
            saveTrainingMax(normalizeExerciseName(tmModalExercise), tmModalTrueRM, tmModalPercent);
            setShowTMModal(false);
          }}
          onClose={() => setShowTMModal(false)}
        />
      )}

      {showAuthModal && (
        <AuthModal
          authMode={authMode}
          setAuthMode={setAuthMode}
          authEmail={authEmail}
          setAuthEmail={setAuthEmail}
          authPassword={authPassword}
          setAuthPassword={setAuthPassword}
          authError={authError}
          setAuthError={setAuthError}
          authNotice={authNotice}
          setAuthNotice={setAuthNotice}
          userEmail={user?.email}
          signupAllowed={isSignupAllowed()}
          onSubmit={handleAuth}
          onClose={closeAuthModal}
        />
      )}

      {importReview && (
        <ImportReviewModal
          importReview={importReview}
          onCancel={() => setImportReview(null)}
          onConfirm={confirmImport}
        />
      )}

      {showOnboarding && (
        <OnboardingModal
          onSelectPreset={(preset) => {
            setBlocks([{ id: 1, name: preset.label, weeks: 4, template: preset.build() }]);
            setShowOnboarding(false);
            localStorage.setItem('onboarding-complete', 'true');
          }}
          onBuildOwn={() => {
            setShowOnboarding(false);
            localStorage.setItem('onboarding-complete', 'true');
            setView('template');
          }}
          onImportBackup={(e) => {
            importData(e, () => {
              setShowOnboarding(false);
              localStorage.setItem('onboarding-complete', 'true');
            });
          }}
          onClose={() => {
            setShowOnboarding(false);
            localStorage.setItem('onboarding-complete', 'true');
          }}
        />
      )}
    </div>
  );
};

export default WorkoutTracker;
