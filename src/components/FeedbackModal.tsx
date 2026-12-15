import React, { useState } from 'react';
import { Bug, Check, Copy, FolderOpen, Lightbulb, Mail, MessageSquare, X } from 'lucide-react';

interface FeedbackModalProps {
  onClose: () => void;
  onExportLogs?: () => Promise<void> | void;
  appVersion?: string;
}

type FeedbackKind = 'bug' | 'feature' | 'general';

const FEEDBACK_EMAIL = 'gage.ewalt@gmail.com';

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  onClose,
  onExportLogs,
  appVersion,
}) => {
  const [kind, setKind] = useState<FeedbackKind>('bug');
  const [message, setMessage] = useState('');
  const [includeLogs, setIncludeLogs] = useState(true);
  const [exported, setExported] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.droidHud?.isElectron);

  const kindLabel =
    kind === 'bug' ? 'Bug Report' : kind === 'feature' ? 'Feature Request' : 'Feedback';

  const handleExportLogs = async () => {
    setExporting(true);
    try {
      await onExportLogs?.();
      setExported(true);
    } finally {
      setExporting(false);
    }
  };

  const handleOpenLogsFolder = () => {
    void window.droidHud?.openLogsFolder?.();
  };

  const handleSendEmail = () => {
    const subject = `[Droid Tycoon HUD${appVersion ? ` v${appVersion}` : ''}] ${kindLabel}`;
    const bodyLines = [
      message.trim() || '(Describe what happened or what you would like to see here)',
      '',
      '---',
      `Type: ${kindLabel}`,
      ...(appVersion ? [`App Version: v${appVersion}`] : []),
      ...(includeLogs
        ? ['Attachments: (Drag & drop your exported bug-report .json or diagnostic.log file here!)']
        : []),
    ];
    const mailtoUrl = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
    if (isElectron && window.droidHud?.openExternal) {
      void window.droidHud.openExternal(mailtoUrl);
    } else {
      window.open(mailtoUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(FEEDBACK_EMAIL);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Send Feedback"
    >
      <div className="glass-shell flex max-h-[92vh] w-full max-w-[400px] flex-col overflow-hidden rounded-2xl border border-white/[0.16] text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-sky-300" />
            <h2 className="font-display text-sm font-bold text-white">Send Feedback</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <p className="text-[11px] leading-relaxed text-slate-300">
            This is a passion project — bug reports and feature requests are always welcome!
          </p>

          {/* Type Selector */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'bug', label: 'Bug', icon: Bug },
                { id: 'feature', label: 'Idea', icon: Lightbulb },
                { id: 'general', label: 'Other', icon: MessageSquare },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = kind === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setKind(opt.id);
                    if (opt.id === 'bug') setIncludeLogs(true);
                  }}
                  className={`flex items-center justify-center gap-1 rounded-xl border py-1.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'border-sky-400/50 bg-sky-500/15 text-sky-100'
                      : 'border-white/[0.1] bg-white/[0.03] text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Message */}
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              kind === 'bug'
                ? 'What happened? (e.g. which droid, tier, or Rebirth screen)'
                : 'What would you like to see added or changed?'
            }
            rows={3}
            className="glass-input w-full resize-none rounded-xl px-3 py-2 text-[11.5px] text-white placeholder:text-slate-500 outline-none"
          />

          {/* Guided Log Attachment Walkthrough */}
          {isElectron && (
            <div className="rounded-xl border border-white/[0.1] bg-white/[0.03] p-2.5 space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-200">
                <input
                  type="checkbox"
                  checked={includeLogs}
                  onChange={(e) => setIncludeLogs(e.target.checked)}
                  className="accent-sky-400"
                />
                Attach diagnostic logs (helps fix bugs fast)
              </label>

              {includeLogs && (
                <div className="space-y-1.5 pl-1 text-[10.5px] text-slate-300">
                  <div className="flex items-center justify-between gap-2">
                    <span>1. Export your logs bundle:</span>
                    <button
                      type="button"
                      onClick={handleExportLogs}
                      disabled={exporting}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                    >
                      {exported ? <Check className="h-3 w-3 text-emerald-300" /> : <FolderOpen className="h-3 w-3" />}
                      {exporting ? 'Exporting…' : exported ? 'Exported!' : 'Export Logs'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>2. Drag the `.json` or `diagnostic.log` into your email.</span>
                    <button
                      type="button"
                      onClick={handleOpenLogsFolder}
                      className="shrink-0 text-[10px] font-semibold text-sky-300 hover:underline"
                    >
                      Open Folder
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleSendEmail}
              className="glass-btn-ice flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-all"
            >
              <Mail className="h-3.5 w-3.5" />
              Open Email Draft
            </button>
            <button
              type="button"
              onClick={handleCopyEmail}
              title={`Copy ${FEEDBACK_EMAIL}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.04] px-2.5 py-2 text-[11px] font-semibold text-slate-300 hover:bg-white/[0.09] hover:text-white"
            >
              {copiedEmail ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedEmail ? 'Copied' : 'Email'}
            </button>
          </div>
          <div className="text-center font-mono-tabular text-[10px] text-slate-500">
            {FEEDBACK_EMAIL}
          </div>
        </div>
      </div>
    </div>
  );
};
