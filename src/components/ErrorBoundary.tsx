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
        <div className="min-h-screen bg-[#0B0D10] text-[#F4F3EF] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#13161B] border border-[#262B35] p-6 space-y-4">
            <h1 className="font-display text-xl font-bold text-[#F4F3EF]">
              Something interrupted Companion
            </h1>
            <p className="text-sm text-[#9EA4B0] leading-relaxed">
              Your locally saved captures and routines remain safe on this device.
            </p>
            <p className="text-xs font-mono text-amber-400 break-words bg-[#0B0D10] p-3 rounded-xl border border-[#262B35]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] rounded-xl bg-[#F59E0B] text-[#0B0D10] font-semibold text-sm hover:bg-[#FBBF24] transition-colors"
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
