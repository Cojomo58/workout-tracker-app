import React, { useState, useEffect } from 'react';
import { Plus, Minus, X, Volume2, VolumeX, RefreshCw } from 'lucide-react';
import { formatSecondsToTime } from '../prEngine.js';
import { elapsedSessionMs } from '../workoutPure.js';

const SYNC_CHIP = {
  guest: {
    label: 'Guest',
    title: 'Not signed in. Workouts stay on this device.',
    className: 'bg-gray-800 text-gray-300 border-gray-600',
  },
  synced: {
    label: 'Synced',
    title: 'Cloud copy is up to date.',
    className: 'bg-emerald-950/80 text-emerald-300 border-emerald-800',
  },
  pending: {
    label: 'Pending',
    title: 'Saved on this device. Waiting to sync.',
    className: 'bg-amber-950/80 text-amber-200 border-amber-700',
  },
  error: {
    label: 'Error',
    title: 'Cloud save failed. Your workouts are still on this device. Tap to try again.',
    className: 'bg-red-950/80 text-red-300 border-red-800',
  },
  'signed-out': {
    label: 'Signed out',
    title: 'Session ended. Sign in to sync again.',
    className: 'bg-amber-950/80 text-amber-100 border-amber-600',
  },
};

export function SyncStatusChip({ status, detail, onRetry }) {
  const chip = SYNC_CHIP[status] || SYNC_CHIP.guest;
  const title = status === 'error' && detail ? `${chip.title} ${detail}` : chip.title;
  const className = `shrink-0 text-xs font-medium px-2 py-0.5 rounded-full border ${chip.className}`;
  if (status === 'error') {
    return (
      <button
        type="button"
        data-sync-status={status}
        onClick={onRetry}
        role="status"
        aria-live="polite"
        aria-label={`Sync status: ${chip.label}`}
        title={title}
        className={className}
      >
        {chip.label}
      </button>
    );
  }
  return (
    <span
      data-sync-status={status}
      role="status"
      aria-live="polite"
      aria-label={`Sync status: ${chip.label}`}
      title={title}
      className={className}
    >
      {chip.label}
    </span>
  );
}

export function ExerciseTypeBadge({ type }) {
  const label = type || 'strength';
  const styles = {
    cardio: 'bg-blue-900/50 text-blue-400',
    tabata: 'bg-orange-900/50 text-orange-400',
    bodyweight: 'bg-violet-900/50 text-violet-400',
  };
  return (
    <span className={`text-xs px-2 py-0.5 rounded ${styles[label] ?? 'bg-emerald-900/50 text-emerald-400'}`}>
      {label}
    </span>
  );
}

export function ModalHeader({ title, onClose }) {
  return (
    <div className="flex justify-between items-center mb-4">
      <h2 className="text-lg font-bold text-gray-100">{title}</h2>
      <button type="button" onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-200">
        <X className="w-5 h-5" />
      </button>
    </div>
  );
}

export function AuthFeedback({ error, notice }) {
  return (
    <>
      {error && <p id="auth-error" role="alert" className="text-red-400 text-xs">{error}</p>}
      {notice && <p id="auth-notice" role="status" className="text-emerald-400 text-xs">{notice}</p>}
    </>
  );
}

// Compact numeric input with +/- steppers for mobile-first set entry.
export function NumberField({ value, onChange, step = 1, placeholder = '', ariaLabel, min = 0 }) {
  const val = value === undefined || value === null ? '' : value;
  const bump = (delta) => {
    const base = parseFloat(val);
    const start = Number.isFinite(base) ? base : (parseFloat(placeholder) || 0);
    let next = start + delta;
    if (min !== null && next < min) next = min;
    const rounded = Math.round(next * 100) / 100;
    onChange(String(rounded));
  };
  return (
    <div className="flex items-center bg-gray-700 border border-gray-600 rounded-lg overflow-hidden h-11 w-full min-w-0">
      <button
        type="button"
        onClick={() => bump(-step)}
        className="w-7 h-11 flex items-center justify-center text-gray-300 hover:bg-gray-600 active:bg-gray-500 shrink-0"
        aria-label={`Decrease ${ariaLabel || ''}`}
        tabIndex={-1}
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <input
        type="text"
        inputMode="decimal"
        value={val}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        className="flex-1 min-w-0 text-center text-base bg-transparent text-gray-100 h-11 px-0.5 focus:outline-none"
      />
      <button
        type="button"
        onClick={() => bump(step)}
        className="w-7 h-11 flex items-center justify-center text-gray-300 hover:bg-gray-600 active:bg-gray-500 shrink-0"
        aria-label={`Increase ${ariaLabel || ''}`}
        tabIndex={-1}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

// Self-ticking session clock readout so the 1s interval never re-renders the root WorkoutTracker.
// Elapsed time is always derived from wall-clock timestamps (lock-safe).
export function SessionClockDisplay({ timer, onPauseResume, onReset }) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!timer || !timer.running) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [timer?.running, timer?.startedAt]);

  if (!timer) return null;
  const elapsedMs = elapsedSessionMs(timer, Date.now());
  const isRecorded = timer.seeded && !timer.running;
  const isPaused = !timer.running;
  const clockState = timer.running ? 'running' : (timer.seeded ? 'recorded-paused' : 'paused');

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
          {formatSecondsToTime(Math.round(elapsedMs / 1000))}
        </span>
        <button
          type="button"
          onClick={onPauseResume}
          className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
          title={timer.running ? 'Pause session timer' : 'Resume session timer'}
        >
          {timer.running ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          onClick={onReset}
          className="p-1.5 hover:bg-gray-700 text-gray-400 rounded-lg transition-colors"
          title="Reset session timer"
          aria-label="Reset session timer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

// Self-ticking draft status label so the 30s "timeAgo" refresh never re-renders the root app.
export function DraftStatusLabel({ draftSaving, draftSavedAt, timeAgo }) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!draftSavedAt || draftSaving) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, [draftSavedAt, draftSaving]);

  return (
    <span
      className="truncate max-w-[7rem] sm:max-w-none text-amber-500/80"
      title="Autosaved draft: the workout isn't logged until you press Save Workout"
    >
      {draftSaving ? 'Saving draft...' : draftSavedAt ? `Draft · ${timeAgo(draftSavedAt)}` : ''}
    </span>
  );
}

// Compact rest-timer countdown rendered inline under the set row or minimal in the sticky bar.
// Derives remaining time from endsAt/Date.now() with a local 1s tick when running so the root
// WorkoutTracker component stays idle while resting.
export function RestTimerBar({
  endsAt,
  remainingMs: remainingMsProp,
  remainingSeconds: remainingSecondsProp,
  running,
  label,
  muted,
  minimal,
  onAdjust,
  onPauseResume,
  onToggleMute,
  onStop,
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!running || !endsAt) return undefined;
    if (Date.now() >= endsAt) return undefined;
    const id = setInterval(() => {
      setTick((t) => t + 1);
      if (Date.now() >= endsAt) {
        clearInterval(id);
      }
    }, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setTick((t) => t + 1);
        if (Date.now() >= endsAt) {
          clearInterval(id);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [running, endsAt]);

  const remainingMs = endsAt != null
    ? (running ? Math.max(0, endsAt - Date.now()) : Math.max(0, remainingMsProp ?? 0))
    : Math.max(0, remainingMsProp ?? 0);
  const remainingSeconds = remainingSecondsProp != null && endsAt == null
    ? remainingSecondsProp
    : Math.ceil(remainingMs / 1000);

  if (minimal) {
    return (
      <div className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border min-w-0 ${remainingMs === 0 ? 'timer-warning border-red-700/50' : 'bg-gray-800 border-gray-700'}`}>
        <span
          className={`text-sm font-mono font-bold tabular-nums shrink-0 ${remainingMs === 0 ? 'text-red-400' : remainingSeconds <= 10 ? 'text-red-400 animate-timer-pulse' : 'text-emerald-400'}`}
        >
          {formatSecondsToTime(remainingSeconds)}
        </span>
        {label && <span className="text-[10px] text-gray-400 truncate hidden sm:inline">{label}</span>}
        <button
          type="button"
          onClick={onPauseResume}
          className="px-1.5 py-0.5 bg-gray-700 hover:bg-gray-600 text-gray-300 text-[10px] rounded shrink-0"
          title={running ? 'Pause rest timer' : 'Resume rest timer'}
        >
          {running ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          onClick={onStop}
          className="p-1 hover:bg-red-600/20 text-red-400 rounded transition-colors shrink-0"
          title="Stop rest timer"
          aria-label="Stop rest timer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className={`p-2 rounded-lg border flex items-center justify-between gap-2 flex-wrap ${remainingMs === 0 ? 'timer-warning border-red-700/50' : 'bg-gray-800 border-gray-700'}`}>
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`text-lg font-mono font-bold tabular-nums shrink-0 ${remainingMs === 0 ? 'text-red-400' : remainingSeconds <= 10 ? 'text-red-400 animate-timer-pulse' : 'text-emerald-400'}`}
        >
          {formatSecondsToTime(remainingSeconds)}
        </span>
        {label && <span className="text-xs text-gray-400 truncate">rest &middot; {label}</span>}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => onAdjust(-15)}
          className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
          title="Subtract 15 seconds"
        >
          -15s
        </button>
        <button
          type="button"
          onClick={() => onAdjust(15)}
          className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded-lg"
          title="Add 15 seconds"
        >
          +15s
        </button>
        <button
          type="button"
          onClick={onPauseResume}
          className="px-3 py-1 bg-emerald-700 hover:bg-emerald-600 text-white text-xs rounded-lg font-medium"
        >
          {running ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          className="p-1.5 hover:bg-gray-700 text-gray-400 rounded-lg transition-colors"
          title={muted ? 'Unmute rest timer sound' : 'Mute rest timer sound'}
          aria-label={muted ? 'Unmute rest timer sound' : 'Mute rest timer sound'}
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={onStop}
          className="p-1.5 hover:bg-red-600/20 text-red-400 rounded-lg transition-colors"
          title="Stop rest timer"
          aria-label="Stop rest timer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
