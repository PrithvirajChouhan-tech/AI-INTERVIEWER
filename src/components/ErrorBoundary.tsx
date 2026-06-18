/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends React.Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error caught by boundary:", error, errorInfo);
  }

  private handleReset = () => {
    (this as any).setState({ hasError: false, error: null });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-neutral-50 flex flex-col items-center justify-center p-6 text-center font-sans" id="error-boundary-screen">
          <div className="bg-white border border-neutral-200 rounded-3xl p-8 max-w-md w-full shadow-xl">
            <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mx-auto mb-4">
              <AlertCircle className="text-red-500" size={24} />
            </div>
            <h1 className="text-lg font-bold text-neutral-900 mb-2 font-display">Something went wrong</h1>
            <p className="text-xs text-neutral-500 mb-6">
              The application encountered an unexpected runtime error. We've captured the diagnostics below.
            </p>
            <div className="bg-neutral-50 rounded-2xl p-4 border border-neutral-100 text-left mb-6 overflow-x-auto max-h-40">
              <p className="text-xs font-mono text-red-600 font-bold break-all">
                {this.state.error?.name}: {this.state.error?.message}
              </p>
              {this.state.error?.stack && (
                <pre className="text-[10px] font-mono text-neutral-400 mt-2 whitespace-pre-wrap leading-tight">
                  {this.state.error.stack.split("\n").slice(0, 5).join("\n")}
                </pre>
              )}
            </div>
            <div className="flex gap-3 justify-center">
              <button
                onClick={this.handleReset}
                className="flex items-center gap-2 px-5 py-2.5 bg-cyan-500 hover:bg-cyan-600 transition text-xs font-bold font-display rounded-full text-white shadow-sm shadow-cyan-400/20"
                id="reset-app-btn"
              >
                <RefreshCw size={13} />
                Restart Application
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (this as any).props.children;
  }
}
