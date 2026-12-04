import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  copied: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('KrytoCode UI crash:', error, info);
  }

  private copyError = async () => {
    const err = this.state.error;
    if (!err) return;
    const text = `${err.name}: ${err.message}\n${err.stack ?? ''}`.trim();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const box = document.createElement('textarea');
      box.value = text;
      box.style.cssText = 'position:fixed;opacity:0';
      document.body.append(box);
      box.select();
      document.execCommand('copy');
      box.remove();
    }
    this.setState({ copied: true });
    setTimeout(() => this.setState({ copied: false }), 1800);
  };

  private resetAndReload = () => {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex h-full min-h-screen items-center justify-center bg-[#0B0C0E] p-6 text-[#F3F4F6]">
        <div className="w-full max-w-lg rounded-2xl border border-[rgba(255,255,255,0.075)] bg-[#16181D] p-6 shadow-2xl">
          <div className="mb-3 flex items-center gap-2.5">
            <span className="grid size-7 place-items-center rounded-lg bg-[#F3F4F6] text-xs font-bold text-[#0B0C0E]">K</span>
            <h1 className="text-base font-semibold">KrytoCode encountered an error</h1>
          </div>
          <p className="mb-3 text-xs text-[#989DA8]">
            Something unexpected prevented the interface from rendering. You can copy the error details or reset cached local state to recover cleanly.
          </p>
          <pre className="mb-4 max-h-40 overflow-auto rounded-xl border border-[rgba(255,255,255,0.075)] bg-[#0B0C0E] p-3 font-mono text-xs text-[#eb9a94] whitespace-pre-wrap break-words">
            {error.message || String(error)}
          </pre>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={this.copyError}
              className="inline-flex min-h-8 items-center justify-center rounded-lg border border-[rgba(255,255,255,0.14)] px-3 text-xs font-medium hover:bg-[#1F2229]"
            >
              {copied ? 'Copied ✓' : 'Copy Error'}
            </button>
            <button
              type="button"
              onClick={this.resetAndReload}
              className="inline-flex min-h-8 items-center justify-center rounded-lg bg-[#F3F4F6] px-3 text-xs font-semibold text-[#0B0C0E] hover:opacity-90"
            >
              Reset Local Cache & Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
