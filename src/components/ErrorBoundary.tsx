import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F0F6FF] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
          <div className="chunky-card max-w-md w-full p-6 space-y-4">
            <h1 className="text-xl font-black tracking-tight text-slate-900 dark:text-slate-100">
              Something interrupted Companion
            </h1>
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
              Your locally saved captures and routines remain safe on this device.
            </p>
            <p className="text-xs font-mono text-[#C2410C] dark:text-[#FDBA74] break-words bg-[#FFF7ED] dark:bg-[#29170F] p-3.5 rounded-[14px] border-2 border-[#FED7AA] dark:border-[#7C2D12]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="chunky-btn chunky-btn-primary w-full min-h-[48px] text-sm font-black"
            >
              Reload Companion
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
