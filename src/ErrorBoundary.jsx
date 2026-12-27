import React from 'react';
import { RefreshCw, WifiOff, RotateCcw } from 'lucide-react';
import { isChunkLoadError } from './storage.js';

export { isChunkLoadError };

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  handleRetry = () => {
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
      return;
    }
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      const chunkError = isChunkLoadError(this.state.error);
      const compact = !!this.props.compact;
      const label = this.props.label || 'this view';

      if (compact) {
        return (
          <div
            role="alert"
            data-testid="chunk-error-fallback"
            className="flex flex-col items-center justify-center py-16 px-6 text-center space-y-4"
          >
            {chunkError ? (
              <WifiOff className="w-9 h-9 text-amber-400" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-9 h-9 text-red-400" aria-hidden="true" />
            )}
            <div className="space-y-1 max-w-sm">
              <h2 className="text-lg font-semibold text-gray-100">
                {chunkError ? `Could not load ${label}` : `Something went wrong in ${label}`}
              </h2>
              <p className="text-sm text-gray-400">
                {chunkError
                  ? 'You may be offline or the app updated in the background. Your workouts are safe on this device.'
                  : 'Your workout data is safe in local storage. Try again or reload the page.'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap justify-center">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium flex items-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 text-sm font-medium"
              >
                Reload app
              </button>
            </div>
          </div>
        );
      }

      return (
        <div
          role="alert"
          data-testid="app-error-boundary"
          className="min-h-screen bg-gray-900 text-gray-100 flex items-center justify-center p-6"
        >
          <div className="max-w-sm text-center space-y-4">
            <h1 className="text-xl font-semibold">
              {chunkError ? 'Update or connection needed' : 'Something went wrong'}
            </h1>
            <p className="text-gray-400 text-sm">
              {chunkError
                ? 'A required app file could not be downloaded. Your workout data is safe in local storage.'
                : 'Your workout data is safe in local storage. Reloading usually fixes this.'}
            </p>
            <div className="flex items-center gap-2 justify-center">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-100 font-medium"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
              >
                Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
