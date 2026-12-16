import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Eye, EyeOff, FileText, Lock } from "lucide-react";
import { exitDesktopApp, verifyDesktopPassword } from "../lib/tauriBridge";

interface DesktopPasscodeGateProps {
  onUnlocked: () => Promise<void> | void;
}

export const DesktopPasscodeGate: React.FC<DesktopPasscodeGateProps> = ({
  onUnlocked,
}) => {
  const [passcode, setPasscode] = useState("");
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lockedOut, setLockedOut] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void exitDesktopApp();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || lockedOut) return;
    const trimmed = passcode.trim();
    if (!trimmed) {
      setErrorMsg("请输入密码");
      setShakeTick((n) => n + 1);
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await verifyDesktopPassword(trimmed);
      if (res.ok && res.unlocked) {
        setErrorMsg(null);
        await onUnlocked();
        return;
      }

      setPasscode("");
      setShakeTick((n) => n + 1);

      if (res.locked || res.remaining_tries <= 0) {
        setLockedOut(true);
        setErrorMsg("已超过允许输错次数，无法进入，正在退出…");
        window.setTimeout(() => {
          void exitDesktopApp();
        }, 1200);
        return;
      }

      if (res.remaining_tries === 1) {
        setErrorMsg(
          `密码错误（已错 ${res.wrong_count}/${res.max_wrong_allowed} 次，最后一次机会）`
        );
      } else {
        setErrorMsg(
          `密码错误（已错 ${res.wrong_count}/${res.max_wrong_allowed} 次，还可再试 ${res.remaining_tries} 次）`
        );
      }
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "密码校验失败");
      setShakeTick((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-screen w-screen select-none flex-col items-center justify-center bg-[#141621] px-6 text-dy-text">
      <div className="w-full max-w-[330px]">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4A78D6]/18 text-[#6E9BF2] ring-1 ring-[#4A78D6]/35">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold tracking-wide text-white">
              简记
            </h1>
            <p className="text-[11px] text-dy-muted">
              请输入访问密码以继续打开
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div
            key={shakeTick}
            className={`relative ${shakeTick > 0 ? "dpf-shake" : ""}`}
          >
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dy-muted/75" />
            <input
              ref={inputRef}
              type={showPasscode ? "text" : "password"}
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              disabled={lockedOut || submitting}
              value={passcode}
              onChange={(e) => {
                setPasscode(e.target.value);
                if (errorMsg && !lockedOut) setErrorMsg(null);
              }}
              placeholder="请输入密码"
              className={`w-full rounded-xl border bg-[#1B1E2D] py-2.5 pl-9 pr-10 text-sm tracking-widest text-white placeholder:tracking-normal placeholder:text-dy-muted/55 transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                errorMsg
                  ? "border-rose-500/70 focus:border-rose-400"
                  : "border-white/10 focus:border-[#4A78D6]"
              }`}
            />
            <button
              type="button"
              tabIndex={-1}
              disabled={lockedOut}
              onClick={() => {
                setShowPasscode((v) => !v);
                inputRef.current?.focus();
              }}
              aria-label={showPasscode ? "隐藏密码" : "显示密码"}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-dy-muted/70 transition hover:text-white disabled:opacity-40"
            >
              {showPasscode ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex min-h-[20px] items-center gap-1.5 text-[11px]">
            {errorMsg ? (
              <>
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="text-rose-300">{errorMsg}</span>
              </>
            ) : (
              <span className="text-dy-muted/75">
                允许输错 2 次，超过后将自动退出
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void exitDesktopApp()}
              className="flex-1 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-xs font-medium text-dy-muted transition hover:bg-white/[0.08] hover:text-white active:scale-[0.98]"
            >
              退出
            </button>
            <button
              type="submit"
              disabled={lockedOut || submitting || passcode.trim().length === 0}
              className="flex-[1.4] rounded-xl bg-[#4A78D6] py-2 text-xs font-medium text-white shadow-lg shadow-[#4A78D6]/20 transition hover:bg-[#5785E3] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {lockedOut ? "已锁定" : submitting ? "验证中…" : "确认进入"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
