import { useEffect, useMemo, useState } from 'react';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  History,
  Table2,
} from 'lucide-react';
import {
  ActivityLogItem,
  STANDING_LEADERS,
  StorageConfigRecord,
  TargetItem,
  TaskFilterState,
  TaskItem,
  UnitConfig,
  UserProfileRecord,
} from '../types/domain';
import {
  BreakdownDimension,
  computeBreakdown,
  computeKpiSummary,
  computeMonthlyBuckets,
  formatVnDate,
  formatVnDateTime,
  getDaysRemaining,
  getDerivedTaskStatus,
} from '../utils/taskLogic';
import {
  AiExtractionDraftSnapshot,
  AiExtractionHistoryEntry,
  AiStatusSnapshot,
  clearAiExtractionDraft,
  loadAiExtractionDraft,
  loadAiExtractionHistory,
} from '../utils/aiTaskParser';
import {
  autoConfigureFreeAi,
  fetchAiStatus,
  getSavedAiModelPreference,
  saveAiModelPreference,
  subscribeAiModelPreference,
  subscribeAiStatusSnapshot,
  updateCachedAiStatus,
} from '../services/aiClient';
import { AiModelPreference } from '../utils/aiModelPolicy';
import type { AiExtractionFocus } from '../utils/aiWorkspaceUi';
import { StatusText } from './StatusText';
import { OverviewAnalyticsCharts } from './OverviewAnalyticsCharts';
import { InteractiveSurface, MetricCard, SectionCard } from './InteractiveCard';
import { AiDocumentExtractorModal } from './AiDocumentExtractorModal';
import { OverviewAiWorkspace } from './OverviewAiWorkspace';
import { OverviewHeroBanner } from './OverviewHeroBanner';
import {
  DEFAULT_HERO_DISPLAY_CONFIG,
  HeroCustomSlideRecord,
  HeroDisplayConfig,
} from '../utils/heroDisplayConfig';

const EMPTY_HERO_CUSTOM_SLIDES: HeroCustomSlideRecord[] = [];

const EMPTY_FILES: File[] = [];

interface OverviewViewProps {
  tasks: TaskItem[];
  targets: TargetItem[];
  logs: ActivityLogItem[];
  units: UnitConfig[];
  users: UserProfileRecord[];
  canCreateTask: boolean;
  canManageTargets: boolean;
  isAdmin?: boolean;
  isCloudActive?: boolean;
  storageConfig?: StorageConfigRecord | null;
  driveTokenReady?: boolean;
  historyScopeKey: string;
  referenceDateIso: string;
  onDrillDownTasks: (partialFilter: Partial<TaskFilterState>) => void;
  onSelectTask: (task: TaskItem) => void;
  onOpenLogs: () => void;
  onCreateExtractedTasks: (
    payloads: Array<
      Omit<TaskItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ) => Promise<number>;
  onCreateExtractedTargets: (
    payloads: Array<
      Omit<TargetItem, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>
    >
  ) => Promise<number>;
  onArchiveSourceFiles?: (files: File[]) => Promise<void>;
  onConnectGoogleDrive?: () => Promise<boolean> | void;
  onEnableAiDriveSync?: () => Promise<void> | void;
  onOpenStorageSettings?: () => void;
  heroDisplayConfig?: HeroDisplayConfig;
  heroCustomSlides?: HeroCustomSlideRecord[];
  onSaveHeroDisplayConfig?: (config: HeroDisplayConfig) => Promise<void>;
  onUploadHeroCustomSlide?: (payload: {
    alt: string;
    imageDataUrl: string;
    objectPosition: string;
  }) => Promise<HeroCustomSlideRecord>;
  onDeleteHeroCustomSlide?: (slideId: string, slideAlt: string) => Promise<void>;
}

type ActionCenterTab = 'overdue' | 'due_soon' | 'priority' | 'units';

const BREAKDOWN_TABS: { id: BreakdownDimension; label: string }[] = [
  { id: 'leadUnit', label: 'Đơn vị chủ trì' },
  { id: 'source', label: 'Nguồn giao' },
  { id: 'leader', label: 'Thường trực chủ trì' },
  { id: 'field', label: 'Lĩnh vực' },
  { id: 'documentRef', label: 'Văn bản giao' },
  { id: 'focalAgency', label: 'Cơ quan đầu mối' },
];

export function OverviewView({
  tasks,
  targets,
  logs,
  units,
  users,
  canCreateTask,
  canManageTargets,
  isAdmin = false,
  isCloudActive = false,
  storageConfig = null,
  driveTokenReady = false,
  historyScopeKey,
  referenceDateIso,
  onDrillDownTasks,
  onSelectTask,
  onOpenLogs,
  onCreateExtractedTasks,
  onCreateExtractedTargets,
  onArchiveSourceFiles,
  onConnectGoogleDrive,
  onEnableAiDriveSync,
  onOpenStorageSettings,
  heroDisplayConfig = DEFAULT_HERO_DISPLAY_CONFIG,
  heroCustomSlides = EMPTY_HERO_CUSTOM_SLIDES,
  onSaveHeroDisplayConfig,
  onUploadHeroCustomSlide,
  onDeleteHeroCustomSlide,
}: OverviewViewProps) {
  const [selectedLeader, setSelectedLeader] = useState<string>('');
  const [breakdownDim, setBreakdownDim] = useState<BreakdownDimension>('leadUnit');
  const [showEmptyCatalog, setShowEmptyCatalog] = useState(false);
  const [actionTab, setActionTab] = useState<ActionCenterTab>('overdue');
  const [showMonthlyTable, setShowMonthlyTable] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiInitialFiles, setAiInitialFiles] = useState<File[]>(EMPTY_FILES);
  const [aiInitialMode, setAiInitialMode] = useState<
    'upload' | 'paste' | 'gemini_web' | 'resume'
  >('upload');
  const [aiExtractionFocus, setAiExtractionFocus] = useState<AiExtractionFocus>('all');
  const [aiInitialFocus, setAiInitialFocus] = useState<AiExtractionFocus>('all');
  const [aiStatus, setAiStatus] = useState<AiStatusSnapshot | null>(null);
  const [aiStatusError, setAiStatusError] = useState<string | null>(null);
  const [aiModelPref, setAiModelPref] = useState<AiModelPreference>(() =>
    getSavedAiModelPreference()
  );
  const [autoConfiguringAi, setAutoConfiguringAi] = useState(false);
  const [autoConfigNotice, setAutoConfigNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savedDraft, setSavedDraft] = useState<AiExtractionDraftSnapshot | null>(() =>
    loadAiExtractionDraft(historyScopeKey)
  );
  const [extractionHistory, setExtractionHistory] = useState<AiExtractionHistoryEntry[]>(
    () => loadAiExtractionHistory(historyScopeKey)
  );

  const refreshAiStorageState = () => {
    setSavedDraft(loadAiExtractionDraft(historyScopeKey));
    setExtractionHistory(loadAiExtractionHistory(historyScopeKey));
  };

  useEffect(() => {
    setSavedDraft(loadAiExtractionDraft(historyScopeKey));
    setExtractionHistory(loadAiExtractionHistory(historyScopeKey));
  }, [historyScopeKey]);

  useEffect(() => {
    const unsubPref = subscribeAiModelPreference((nextPref) => {
      setAiModelPref(nextPref);
    });
    const unsubStatus = subscribeAiStatusSnapshot((snapshot) => {
      setAiStatus(snapshot);
      setAiStatusError(null);
    });
    return () => {
      unsubPref();
      unsubStatus();
    };
  }, []);

  useEffect(() => {
    if (!canCreateTask) return;
    let cancelled = false;
    fetchAiStatus(false, aiModelPref)
      .then((snapshot) => {
        if (!cancelled) {
          setAiStatus(snapshot);
          setAiStatusError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAiStatusError(
            err instanceof Error ? err.message : 'Chưa kết nối được máy chủ Gemini.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canCreateTask, aiModelPref]);

  const handleAutoConfigureFreeAi = async () => {
    setAutoConfiguringAi(true);
    setAutoConfigNotice(null);
    try {
      const result = await autoConfigureFreeAi();
      if (result.statusSnapshot) {
        setAiStatus(result.statusSnapshot);
        setAiStatusError(null);
      }
      if (result.ok) {
        setAiModelPref('auto');
      }
      setAutoConfigNotice({
        ok: result.ok,
        message: result.message,
      });
    } catch (err) {
      setAutoConfigNotice({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể tự động cấu hình Gemini AI miễn phí lúc này.',
      });
    } finally {
      setAutoConfiguringAi(false);
    }
  };

  const leaderFilteredTasks = useMemo(() => {
    if (!selectedLeader) return tasks;
    return tasks.filter((t) => t.primaryLeader === selectedLeader);
  }, [tasks, selectedLeader]);

  const kpi = useMemo(
    () => computeKpiSummary(leaderFilteredTasks, referenceDateIso),
    [leaderFilteredTasks, referenceDateIso]
  );

  const overdueTasks = useMemo(
    () =>
      leaderFilteredTasks
        .filter((t) => getDerivedTaskStatus(t, referenceDateIso) === 'overdue')
        .sort((a, b) => a.deadline.localeCompare(b.deadline)),
    [leaderFilteredTasks, referenceDateIso]
  );

  const dueSoonTasks = useMemo(
    () =>
      leaderFilteredTasks
        .filter((t) => getDerivedTaskStatus(t, referenceDateIso) === 'due_soon')
        .sort((a, b) => a.deadline.localeCompare(b.deadline)),
    [leaderFilteredTasks, referenceDateIso]
  );

  const monthlyBuckets = useMemo(
    () => computeMonthlyBuckets(leaderFilteredTasks, referenceDateIso),
    [leaderFilteredTasks, referenceDateIso]
  );

  const maxMonthlyTotal = useMemo(
    () => Math.max(4, ...monthlyBuckets.map((b) => b.total)),
    [monthlyBuckets]
  );

  const breakdownRows = useMemo(
    () =>
      computeBreakdown(
        leaderFilteredTasks,
        breakdownDim,
        referenceDateIso,
        showEmptyCatalog,
        units
      ),
    [leaderFilteredTasks, breakdownDim, referenceDateIso, showEmptyCatalog, units]
  );

  const urgentUnits = useMemo(() => {
    const map = new Map<string, { unit: string; overdue: number; dueSoon: number }>();
    for (const t of leaderFilteredTasks) {
      const st = getDerivedTaskStatus(t, referenceDateIso);
      if (st !== 'overdue' && st !== 'due_soon') continue;
      const key = t.leadUnit || 'Chưa phân công';
      const cur = map.get(key) ?? { unit: key, overdue: 0, dueSoon: 0 };
      if (st === 'overdue') cur.overdue += 1;
      else cur.dueSoon += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.overdue - a.overdue || b.dueSoon - a.dueSoon
    );
  }, [leaderFilteredTasks, referenceDateIso]);

  const leaderCounts = useMemo(() => {
    const counts: Record<string, number> = { '': tasks.length };
    for (const leader of STANDING_LEADERS) {
      counts[leader] = tasks.filter((t) => t.primaryLeader === leader).length;
    }
    return counts;
  }, [tasks]);

  const priorityTasks = useMemo(() => {
    return [...leaderFilteredTasks]
      .sort((a, b) => {
        const aSt = getDerivedTaskStatus(a, referenceDateIso);
        const bSt = getDerivedTaskStatus(b, referenceDateIso);
        const order = { overdue: 0, due_soon: 1, on_track: 2, paused: 3, completed: 4 };
        if (order[aSt] !== order[bSt]) return order[aSt] - order[bSt];
        return (a.deadline || '9999').localeCompare(b.deadline || '9999');
      })
      .slice(0, 6);
  }, [leaderFilteredTasks, referenceDateIso]);

  const handleBreakdownClick = (label: string, status?: TaskFilterState['status']) => {
    const patch: Partial<TaskFilterState> = {
      leader: selectedLeader,
      status: status ?? 'all',
    };
    if (breakdownDim === 'source') patch.source = label;
    else if (breakdownDim === 'leader') patch.leader = label;
    else if (breakdownDim === 'leadUnit') patch.leadUnit = label;
    else if (breakdownDim === 'field') patch.field = label;
    else if (breakdownDim === 'documentRef') patch.documentRef = label;
    else if (breakdownDim === 'focalAgency') patch.focalAgency = label;
    onDrillDownTasks(patch);
  };

  const pct = (n: number) => (kpi.total > 0 ? Math.round((n / kpi.total) * 100) : 0);

  const actionTabFooterFilter = (): Partial<TaskFilterState> => {
    if (actionTab === 'overdue') return { status: 'overdue', leader: selectedLeader };
    if (actionTab === 'due_soon') return { status: 'due_soon', leader: selectedLeader };
    if (actionTab === 'units') return { status: 'urgent', leader: selectedLeader };
    return { leader: selectedLeader };
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Executive Command Hero Banner with Frosted Glass & 24-Photo 10s Slideshow */}
      <OverviewHeroBanner
        totalTasks={kpi.total}
        completionRate={kpi.completionRate}
        selectedLeader={selectedLeader}
        leaderCounts={leaderCounts}
        onSelectLeader={setSelectedLeader}
        isAdmin={isAdmin}
        isCloudActive={isCloudActive}
        displayConfig={heroDisplayConfig}
        customSlides={heroCustomSlides}
        onSaveDisplayConfig={async (cfg) => {
          if (onSaveHeroDisplayConfig) {
            await onSaveHeroDisplayConfig(cfg);
          }
        }}
        onUploadCustomSlide={async (payload) => {
          if (!onUploadHeroCustomSlide) {
            throw new Error('Chức năng tải ảnh chưa sẵn sàng.');
          }
          return onUploadHeroCustomSlide(payload);
        }}
        onDeleteCustomSlide={async (slideId, slideAlt) => {
          if (onDeleteHeroCustomSlide) {
            await onDeleteHeroCustomSlide(slideId, slideAlt);
          }
        }}
      />

      {/* AI Document Upload & Task/Target Extraction Workspace (2-Column) */}
      {canCreateTask && (
        <OverviewAiWorkspace
          canManageTargets={canManageTargets}
          isAdmin={isAdmin}
          isCloudActive={isCloudActive}
          storageConfig={storageConfig}
          driveTokenReady={driveTokenReady}
          referenceDateIso={referenceDateIso}
          aiStatus={aiStatus}
          aiStatusError={aiStatusError}
          aiModelPref={aiModelPref}
          autoConfiguring={autoConfiguringAi}
          autoConfigNotice={autoConfigNotice}
          extractionFocus={aiExtractionFocus}
          savedDraft={savedDraft}
          extractionHistory={extractionHistory}
          onChangeModelPref={(nextPref) => {
            const saved = saveAiModelPreference(nextPref);
            setAiModelPref(saved);
          }}
          onAutoConfigureFreeAi={handleAutoConfigureFreeAi}
          onChangeExtractionFocus={setAiExtractionFocus}
          onPickFiles={(files, focus) => {
            setAiInitialFiles(files);
            setAiInitialMode('upload');
            setAiInitialFocus(focus);
            setAiModalOpen(true);
          }}
          onOpenPaste={(focus) => {
            setAiInitialFiles(EMPTY_FILES);
            setAiInitialMode('paste');
            setAiInitialFocus(focus);
            setAiModalOpen(true);
          }}
          onOpenGeminiWeb={(focus) => {
            setAiInitialFiles(EMPTY_FILES);
            setAiInitialMode('gemini_web');
            setAiInitialFocus(focus);
            setAiModalOpen(true);
          }}
          onResumeDraft={() => {
            const hasTasks = (savedDraft?.drafts?.length ?? 0) > 0;
            const hasTargets = (savedDraft?.targetDrafts?.length ?? 0) > 0;
            setAiInitialFiles(EMPTY_FILES);
            setAiInitialMode('resume');
            setAiInitialFocus(!hasTasks && hasTargets ? 'targets' : 'all');
            setAiModalOpen(true);
          }}
          onClearDraft={() => {
            clearAiExtractionDraft(historyScopeKey);
            setSavedDraft(null);
          }}
          onDrillDownTasks={onDrillDownTasks}
          onConnectGoogleDrive={onConnectGoogleDrive}
          onEnableAiDriveSync={onEnableAiDriveSync}
          onOpenStorageSettings={onOpenStorageSettings}
        />
      )}

      {/* SECTION 1 (FIRST & PRIMARY): THỐNG KÊ NHIỆM VỤ */}
      <div className="space-y-5">
        {/* Multi-Dimensional Task Statistics Table — Elevated to Top Priority */}
        <SectionCard accent="crimson" ariaLabel="Thống kê nhiệm vụ">
          <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-[#CBD5E1] bg-gradient-to-b from-[#FFFFFF] to-[#FAFBFD] space-y-3.5 sm:space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="w-9 h-9 rounded-xl bg-[#FFF5F5] border border-[#F3C1C1] shadow-[0_1px_2px_rgba(153,27,27,0.06)] text-[#991B1B] flex items-center justify-center shrink-0 mt-0.5"
                >
                  <ClipboardCheck className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-[#09090B]">
                    Thống kê nhiệm vụ
                  </h2>
                  <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                    Bấm vào tên mục hoặc từng con số trạng thái để mở ngay danh sách nhiệm vụ tương ứng
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-[13px] font-semibold text-[#1E293B] cursor-pointer select-none hover:border-[#94A3B8] transition-colors">
                  <input
                    type="checkbox"
                    checked={showEmptyCatalog}
                    onChange={(e) => setShowEmptyCatalog(e.target.checked)}
                    className="w-4 h-4 rounded border-[#64748B] text-[#991B1B] focus:ring-[#991B1B]"
                  />
                  <span>Hiện cả mục chưa có nhiệm vụ</span>
                </label>
                <button
                  type="button"
                  onClick={() => onDrillDownTasks({ leader: selectedLeader })}
                  className="btn-3d-outline-crimson btn-3d-sm gap-1.5 px-3.5 py-1.5 text-sm whitespace-nowrap"
                >
                  <span>Mở toàn bộ danh sách</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <ScrollableSegmentedTrack
                activeKey={breakdownDim}
                role="group"
                aria-label="Thống kê theo"
                className="segmented-3d w-full sm:w-fit"
              >
                {BREAKDOWN_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={breakdownDim === tab.id}
                    onClick={() => setBreakdownDim(tab.id)}
                    className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap shrink-0 ${
                      breakdownDim === tab.id
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </ScrollableSegmentedTrack>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-[#334155]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#B91C1C]" aria-hidden="true" />
                  Quá hạn
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#D97706]" aria-hidden="true" />
                  7 ngày tới
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2563EB]" aria-hidden="true" />
                  Trong hạn
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#15803D]" aria-hidden="true" />
                  Hoàn thành
                </span>
              </div>
            </div>
          </div>

          {/* Native Mobile Breakdown Card List (<768px) */}
          <div className="md:hidden divide-y divide-[#CBD5E1]/65">
            {breakdownRows.length === 0 ? (
              <div className="py-10 px-4 text-center text-sm font-medium text-[#334155]">
                Chưa có dữ liệu nhiệm vụ trong phạm vi đang chọn.
              </div>
            ) : (
              breakdownRows.map((row) => (
                <div key={row.label} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleBreakdownClick(row.label)}
                      className="text-left text-[14px] font-bold text-[#09090B] active:text-[#991B1B] leading-snug cursor-pointer"
                    >
                      {row.label}
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs font-bold tabular-nums text-[#334155]">
                        {row.total} NV
                      </span>
                      <span
                        className={`font-mono text-[13.5px] font-extrabold tabular-nums ${
                          row.completionRate === 100 && row.total > 0
                            ? 'text-[#166534]'
                            : row.overdue > 0
                              ? 'text-[#991B1B]'
                              : 'text-[#09090B]'
                        }`}
                      >
                        {row.completionRate}%
                      </span>
                    </div>
                  </div>

                  <div
                    className="h-2 w-full rounded-full overflow-hidden bg-[#E2E8F0] flex gap-[1px]"
                    role="img"
                    aria-label={`${row.label}: ${row.overdue} quá hạn, ${row.dueSoon} đến hạn 7 ngày, ${row.onTrack} trong hạn, ${row.completed} hoàn thành`}
                  >
                    {row.total > 0 && (
                      <>
                        {row.overdue > 0 && (
                          <div
                            style={{ width: `${(row.overdue / row.total) * 100}%` }}
                            className="bg-[#B91C1C]"
                          />
                        )}
                        {row.dueSoon > 0 && (
                          <div
                            style={{ width: `${(row.dueSoon / row.total) * 100}%` }}
                            className="bg-[#D97706]"
                          />
                        )}
                        {row.onTrack > 0 && (
                          <div
                            style={{ width: `${(row.onTrack / row.total) * 100}%` }}
                            className="bg-[#2563EB]"
                          />
                        )}
                        {row.completed > 0 && (
                          <div
                            style={{ width: `${(row.completed / row.total) * 100}%` }}
                            className="bg-[#15803D]"
                          />
                        )}
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      disabled={row.overdue === 0}
                      onClick={() => handleBreakdownClick(row.label, 'overdue')}
                      className={`rounded-lg py-1.5 px-1 text-center border transition-colors ${
                        row.overdue > 0
                          ? 'bg-[#FEF2F2]/90 border-[#F5C2C2] text-[#991B1B] active:scale-[0.97] cursor-pointer'
                          : 'bg-white/40 border-white/60 text-[#94A3B8] cursor-default'
                      }`}
                    >
                      <div className="text-[10px] font-semibold leading-tight">Quá hạn</div>
                      <div className="font-mono text-[13px] font-extrabold tabular-nums">
                        {row.overdue}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={row.dueSoon === 0}
                      onClick={() => handleBreakdownClick(row.label, 'due_soon')}
                      className={`rounded-lg py-1.5 px-1 text-center border transition-colors ${
                        row.dueSoon > 0
                          ? 'bg-[#FFFBEB]/90 border-[#F6D28B] text-[#92400E] active:scale-[0.97] cursor-pointer'
                          : 'bg-white/40 border-white/60 text-[#94A3B8] cursor-default'
                      }`}
                    >
                      <div className="text-[10px] font-semibold leading-tight">7 ngày</div>
                      <div className="font-mono text-[13px] font-extrabold tabular-nums">
                        {row.dueSoon}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={row.onTrack === 0}
                      onClick={() => handleBreakdownClick(row.label, 'on_track')}
                      className={`rounded-lg py-1.5 px-1 text-center border transition-colors ${
                        row.onTrack > 0
                          ? 'bg-[#EFF6FF]/90 border-[#BFDBFE] text-[#1E40AF] active:scale-[0.97] cursor-pointer'
                          : 'bg-white/40 border-white/60 text-[#94A3B8] cursor-default'
                      }`}
                    >
                      <div className="text-[10px] font-semibold leading-tight">Trong hạn</div>
                      <div className="font-mono text-[13px] font-extrabold tabular-nums">
                        {row.onTrack}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={row.completed === 0}
                      onClick={() => handleBreakdownClick(row.label, 'completed')}
                      className={`rounded-lg py-1.5 px-1 text-center border transition-colors ${
                        row.completed > 0
                          ? 'bg-[#F0FDF4]/90 border-[#BBF7D0] text-[#166534] active:scale-[0.97] cursor-pointer'
                          : 'bg-white/40 border-white/60 text-[#94A3B8] cursor-default'
                      }`}
                    >
                      <div className="text-[10px] font-semibold leading-tight">Xong</div>
                      <div className="font-mono text-[13px] font-extrabold tabular-nums">
                        {row.completed}
                      </div>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop 8-Column Breakdown Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="table-head-modern">
                  <th className="py-3.5 px-5">
                    {BREAKDOWN_TABS.find((t) => t.id === breakdownDim)?.label}
                  </th>
                  <th className="py-3.5 px-4 w-48">Cơ cấu trạng thái</th>
                  <th className="py-3.5 px-3 text-right w-20">Tổng</th>
                  <th className="py-3.5 px-3 text-right w-24">Quá hạn</th>
                  <th className="py-3.5 px-3 text-right w-24">7 ngày tới</th>
                  <th className="py-3.5 px-3 text-right w-24">Trong hạn</th>
                  <th className="py-3.5 px-3 text-right w-24">Hoàn thành</th>
                  <th className="py-3.5 px-5 text-right w-24">% HT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {breakdownRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-sm font-medium text-[#334155]">
                      Chưa có dữ liệu nhiệm vụ trong phạm vi đang chọn.
                    </td>
                  </tr>
                ) : (
                  breakdownRows.map((row) => (
                    <tr key={row.label} className="table-row-modern group">
                      <td className="py-3.5 px-5">
                        <button
                          type="button"
                          onClick={() => handleBreakdownClick(row.label)}
                          className="font-bold text-[#09090B] group-hover:text-[#991B1B] hover:underline text-left cursor-pointer"
                        >
                          {row.label}
                        </button>
                      </td>
                      <td className="py-3.5 px-4">
                        <div
                          className="h-2.5 w-full rounded-[4px] overflow-hidden bg-[#E2E8F0] shadow-[inset_0_1px_2px_rgba(15,23,42,0.08)] flex gap-[1px]"
                          role="img"
                          aria-label={`${row.label}: ${row.overdue} quá hạn, ${row.dueSoon} đến hạn 7 ngày, ${row.onTrack} trong hạn, ${row.completed} hoàn thành`}
                        >
                          {row.total > 0 && (
                            <>
                              {row.overdue > 0 && (
                                <div
                                  style={{ width: `${(row.overdue / row.total) * 100}%` }}
                                  className="bg-[#B91C1C]"
                                />
                              )}
                              {row.dueSoon > 0 && (
                                <div
                                  style={{ width: `${(row.dueSoon / row.total) * 100}%` }}
                                  className="bg-[#D97706]"
                                />
                              )}
                              {row.onTrack > 0 && (
                                <div
                                  style={{ width: `${(row.onTrack / row.total) * 100}%` }}
                                  className="bg-[#2563EB]"
                                />
                              )}
                              {row.completed > 0 && (
                                <div
                                  style={{ width: `${(row.completed / row.total) * 100}%` }}
                                  className="bg-[#15803D]"
                                />
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleBreakdownClick(row.label)}
                          className="stat-cell-btn bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#CBD5E1] text-[#09090B]"
                        >
                          {row.total}
                        </button>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.overdue > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleBreakdownClick(row.label, 'overdue')}
                            className="stat-cell-btn bg-[#FEF2F2] hover:bg-[#FEE2E2] border-[#F5C2C2] text-[#991B1B]"
                            title={`Xem ${row.overdue} nhiệm vụ quá hạn`}
                          >
                            {row.overdue}
                          </button>
                        ) : (
                          <span className="text-[#94A3B8] pr-2">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.dueSoon > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleBreakdownClick(row.label, 'due_soon')}
                            className="stat-cell-btn bg-[#FFFBEB] hover:bg-[#FEF3C7] border-[#F6D28B] text-[#92400E]"
                            title={`Xem ${row.dueSoon} nhiệm vụ đến hạn 7 ngày`}
                          >
                            {row.dueSoon}
                          </button>
                        ) : (
                          <span className="text-[#94A3B8] pr-2">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.onTrack > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleBreakdownClick(row.label, 'on_track')}
                            className="stat-cell-btn bg-[#EFF6FF] hover:bg-[#DBEAFE] border-[#BFDBFE] text-[#1E40AF]"
                            title={`Xem ${row.onTrack} nhiệm vụ trong hạn`}
                          >
                            {row.onTrack}
                          </button>
                        ) : (
                          <span className="text-[#94A3B8] pr-2">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.completed > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleBreakdownClick(row.label, 'completed')}
                            className="stat-cell-btn bg-[#F0FDF4] hover:bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]"
                            title={`Xem ${row.completed} nhiệm vụ đã hoàn thành`}
                          >
                            {row.completed}
                          </button>
                        ) : (
                          <span className="text-[#94A3B8] pr-2">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <span
                          className={`inline-flex items-center justify-end font-mono tabular-nums font-extrabold ${
                            row.completionRate === 100 && row.total > 0
                              ? 'text-[#166534]'
                              : row.overdue > 0
                                ? 'text-[#991B1B]'
                                : 'text-[#09090B]'
                          }`}
                        >
                          {row.completionRate}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#94A3B8] bg-gradient-to-b from-[#F8FAFC] to-[#F1F5F9] font-bold">
                  <td className="py-3.5 px-5 text-[#09090B]">
                    Tổng cộng ({breakdownRows.length} mục)
                  </td>
                  <td className="py-3.5 px-4">
                    <div
                      className="h-2.5 w-full rounded-[4px] overflow-hidden bg-[#CBD5E1] flex gap-[1px]"
                      role="img"
                      aria-label={`Tổng cơ cấu ${kpi.total} nhiệm vụ: ${kpi.overdue} quá hạn, ${kpi.dueSoon} đến hạn 7 ngày, ${kpi.onTrack} trong hạn, ${kpi.completed} hoàn thành`}
                    >
                      {kpi.total > 0 && (
                        <>
                          {kpi.overdue > 0 && (
                            <div
                              style={{ width: `${(kpi.overdue / kpi.total) * 100}%` }}
                              className="bg-[#B91C1C]"
                            />
                          )}
                          {kpi.dueSoon > 0 && (
                            <div
                              style={{ width: `${(kpi.dueSoon / kpi.total) * 100}%` }}
                              className="bg-[#D97706]"
                            />
                          )}
                          {kpi.onTrack > 0 && (
                            <div
                              style={{ width: `${(kpi.onTrack / kpi.total) * 100}%` }}
                              className="bg-[#2563EB]"
                            />
                          )}
                          {kpi.completed > 0 && (
                            <div
                              style={{ width: `${(kpi.completed / kpi.total) * 100}%` }}
                              className="bg-[#15803D]"
                            />
                          )}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#09090B] pr-5">
                    {kpi.total}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#991B1B] pr-5">
                    {kpi.overdue}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#92400E] pr-5">
                    {kpi.dueSoon}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#1E40AF] pr-5">
                    {kpi.onTrack}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#166534] pr-5">
                    {kpi.completed}
                  </td>
                  <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#166534] font-extrabold">
                    {kpi.completionRate}%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Operational Coverage Summary Footer inside Statistics Card */}
          <div className="px-6 py-3.5 bg-[#F8FAFC] border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-3 text-[13px] font-medium text-[#1E293B]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <strong className="font-mono tabular-nums text-[#09090B]">
                  {kpi.assignedCount}/{kpi.total}
                </strong>{' '}
                đã phân công đơn vị chủ trì
              </span>
              <span aria-hidden="true" className="text-[#94A3B8]">·</span>
              <button
                type="button"
                onClick={() => onDrillDownTasks({ onlyHasResult: true, leader: selectedLeader })}
                className="hover:text-[#991B1B] underline decoration-[#64748B] underline-offset-2 cursor-pointer"
              >
                <strong className="font-mono tabular-nums text-[#09090B]">
                  {kpi.withResultCount}/{kpi.total}
                </strong>{' '}
                đã có báo cáo kết quả
              </button>
              <span aria-hidden="true" className="text-[#94A3B8]">·</span>
              <button
                type="button"
                onClick={() => onDrillDownTasks({ onlyNoDeadline: true, leader: selectedLeader })}
                className="hover:text-[#991B1B] underline decoration-[#64748B] underline-offset-2 cursor-pointer"
              >
                <strong className="font-mono tabular-nums text-[#09090B]">
                  {kpi.noDeadlineCount}
                </strong>{' '}
                chưa có hạn cụ thể
              </button>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FEF2F2] border border-[#F5C2C2] text-xs font-bold text-[#991B1B]">
              <span>Cần đôn đốc ngay:</span>
              <strong className="font-mono tabular-nums">{kpi.urgent}</strong>
              <span>nhiệm vụ</span>
            </span>
          </div>
        </SectionCard>

        {/* 4-Column Quick Status Drill-Down KPI Cards */}
        <section
          aria-label="Chỉ số tình hình thực hiện nhiệm vụ"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4"
        >
          <MetricCard
            label="Quá hạn"
            value={kpi.overdue}
            accent="crimson"
            valueTone="accent"
            shareText={`${pct(kpi.overdue)}% tổng số`}
            sharePercent={pct(kpi.overdue)}
            sublabel={
              kpi.overdue > 0 ? 'Cần đôn đốc khẩn trương' : 'Không có nhiệm vụ quá hạn'
            }
            onClick={() => onDrillDownTasks({ status: 'overdue', leader: selectedLeader })}
          />

          <MetricCard
            label="Đến hạn trong 7 ngày"
            value={kpi.dueSoon}
            accent="amber"
            valueTone="accent"
            shareText={`${pct(kpi.dueSoon)}% tổng số`}
            sharePercent={pct(kpi.dueSoon)}
            sublabel={
              kpi.nearestDeadline
                ? `Hạn gần nhất ${formatVnDate(kpi.nearestDeadline)} (${kpi.nearestDeadlineCount} NV)`
                : 'Chưa có hạn sắp tới'
            }
            onClick={() => onDrillDownTasks({ status: 'due_soon', leader: selectedLeader })}
          />

          <MetricCard
            label="Trong hạn"
            value={kpi.onTrack}
            accent="blue"
            shareText={`${pct(kpi.onTrack)}% tổng số`}
            sharePercent={pct(kpi.onTrack)}
            sublabel="Đang triển khai đúng kế hoạch"
            onClick={() => onDrillDownTasks({ status: 'on_track', leader: selectedLeader })}
          />

          <MetricCard
            label="Đã hoàn thành"
            value={kpi.completed}
            accent="green"
            valueTone="accent"
            shareText={`${pct(kpi.completed)}% tổng số`}
            sharePercent={pct(kpi.completed)}
            sublabel={`${kpi.withResultCount}/${kpi.total} đã cập nhật báo cáo kết quả`}
            onClick={() => onDrillDownTasks({ status: 'completed', leader: selectedLeader })}
          />
        </section>
      </div>

      {/* SECTION 2: CẦN ĐÔN ĐỐC XỬ LÝ & DIỄN BIẾN GẦN ĐÂY (Balanced 7 / 5 Grid) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 cols: Unified Action Center (Overdue / Due Soon / Priority / Urgent Units) */}
        <SectionCard as="div" accent="amber" className="lg:col-span-7 flex flex-col">
          <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-[#CBD5E1] bg-gradient-to-b from-[#FFFFFF] to-[#FAFBFD] space-y-3 sm:space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="w-9 h-9 rounded-xl bg-[#FFFBEB] border border-[#F5D08A] shadow-[0_1px_2px_rgba(180,83,9,0.06)] text-[#92400E] flex items-center justify-center shrink-0 mt-0.5"
                >
                  <AlertTriangle className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                    Trọng tâm đôn đốc &amp; Xử lý
                  </h2>
                  <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                    Theo dõi nhanh đầu việc quá hạn, sắp đến hạn và đơn vị cần nhắc việc
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDrillDownTasks(actionTabFooterFilter())}
                className="btn-3d-secondary btn-3d-sm gap-1 px-3 py-1.5 text-xs font-bold text-[#991B1B] whitespace-nowrap"
              >
                <span>Xem trong danh sách</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <ScrollableSegmentedTrack
              activeKey={actionTab}
              role="group"
              aria-label="Nhóm nhiệm vụ cần đôn đốc"
              className="segmented-3d w-full sm:w-fit"
            >
              <button
                type="button"
                aria-pressed={actionTab === 'overdue'}
                onClick={() => setActionTab('overdue')}
                className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap shrink-0 ${
                  actionTab === 'overdue'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                Quá hạn{' '}
                <span className="font-mono tabular-nums ml-1">{overdueTasks.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={actionTab === 'due_soon'}
                onClick={() => setActionTab('due_soon')}
                className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap shrink-0 ${
                  actionTab === 'due_soon'
                    ? 'segmented-3d-btn-active !text-[#92400E]'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                7 ngày tới{' '}
                <span className="font-mono tabular-nums ml-1">{dueSoonTasks.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={actionTab === 'priority'}
                onClick={() => setActionTab('priority')}
                className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap shrink-0 ${
                  actionTab === 'priority'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                Trọng tâm{' '}
                <span className="font-mono tabular-nums ml-1">{priorityTasks.length}</span>
              </button>
              <button
                type="button"
                aria-pressed={actionTab === 'units'}
                onClick={() => setActionTab('units')}
                className={`segmented-3d-btn px-3 py-1.5 text-sm whitespace-nowrap shrink-0 ${
                  actionTab === 'units'
                    ? 'segmented-3d-btn-active'
                    : 'segmented-3d-btn-idle'
                }`}
              >
                Đơn vị đôn đốc{' '}
                <span className="font-mono tabular-nums ml-1">{urgentUnits.length}</span>
              </button>
            </ScrollableSegmentedTrack>
          </div>

          <div className="p-4 sm:p-6 flex-1">
            {actionTab === 'overdue' &&
              (overdueTasks.length === 0 ? (
                <div className="py-10 text-center text-sm font-medium text-[#334155]">
                  Không có nhiệm vụ quá hạn trong phạm vi đang xem.
                </div>
              ) : (
                <ul className="space-y-3">
                  {overdueTasks.map((task) => {
                    const diff = getDaysRemaining(task.deadline, referenceDateIso);
                    return (
                      <li key={task.id}>
                        <InteractiveSurface
                          accent="crimson"
                          onClick={() => onSelectTask(task)}
                          className="space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="code-chip group-hover:border-[#991B1B]">
                              {task.code}
                            </span>
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#F5C2C2] font-mono tabular-nums text-xs text-[#991B1B] font-bold">
                              <span>
                                Quá {Math.abs(diff ?? 0)} ngày · {formatVnDate(task.deadline)}
                              </span>
                              <ChevronRight
                                className="w-3.5 h-3.5 text-[#991B1B] transition-transform duration-150 group-hover:translate-x-[3px]"
                                aria-hidden="true"
                              />
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#09090B] line-clamp-2 group-hover:text-[#991B1B] transition-colors">
                            {task.title}
                          </p>
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-[#334155]">
                            <div className="flex flex-wrap items-center gap-x-2">
                              <span className="font-semibold text-[#1E293B]">{task.leadUnit}</span>
                              <span aria-hidden="true">·</span>
                              <span>{task.primaryLeader}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="w-16 h-1.5 rounded-sm bg-[#E2E8F0] overflow-hidden">
                                <div
                                  style={{ width: `${task.progress}%` }}
                                  className="h-full bg-[#B91C1C]"
                                />
                              </div>
                              <span className="font-mono tabular-nums font-bold text-[#09090B]">
                                Tiến độ {task.progress}%
                              </span>
                            </div>
                          </div>
                        </InteractiveSurface>
                      </li>
                    );
                  })}
                </ul>
              ))}

            {actionTab === 'due_soon' &&
              (dueSoonTasks.length === 0 ? (
                <div className="py-10 text-center text-sm font-medium text-[#334155]">
                  Không có nhiệm vụ nào đến hạn trong 7 ngày tới.
                </div>
              ) : (
                <ul className="space-y-3">
                  {dueSoonTasks.map((task) => {
                    const diff = getDaysRemaining(task.deadline, referenceDateIso);
                    return (
                      <li key={task.id}>
                        <InteractiveSurface
                          accent="amber"
                          onClick={() => onSelectTask(task)}
                          className="space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="code-chip">{task.code}</span>
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#F6D28B] font-mono tabular-nums text-xs text-[#92400E] font-bold">
                              <span>
                                {diff === 0 ? 'Hạn hôm nay' : `Còn ${diff} ngày`} ·{' '}
                                {formatVnDate(task.deadline)}
                              </span>
                              <ChevronRight
                                className="w-3.5 h-3.5 text-[#92400E] transition-transform duration-150 group-hover:translate-x-[3px]"
                                aria-hidden="true"
                              />
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#09090B] line-clamp-2 group-hover:text-[#991B1B] transition-colors">
                            {task.title}
                          </p>
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-[#334155]">
                            <div className="flex flex-wrap items-center gap-x-2">
                              <span className="font-semibold text-[#1E293B]">{task.leadUnit}</span>
                              <span aria-hidden="true">·</span>
                              <span>{task.primaryLeader}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="w-16 h-1.5 rounded-sm bg-[#E2E8F0] overflow-hidden">
                                <div
                                  style={{ width: `${task.progress}%` }}
                                  className="h-full bg-[#D97706]"
                                />
                              </div>
                              <span className="font-mono tabular-nums font-bold text-[#09090B]">
                                Tiến độ {task.progress}%
                              </span>
                            </div>
                          </div>
                        </InteractiveSurface>
                      </li>
                    );
                  })}
                </ul>
              ))}

            {actionTab === 'priority' &&
              (priorityTasks.length === 0 ? (
                <div className="py-10 text-center text-sm font-medium text-[#334155]">
                  Chưa có nhiệm vụ nào phù hợp với đồng chí Thường trực đang chọn.
                </div>
              ) : (
                <ul className="space-y-3">
                  {priorityTasks.map((task) => {
                    const derived = getDerivedTaskStatus(task, referenceDateIso);
                    const surfaceAccent =
                      derived === 'overdue'
                        ? 'crimson'
                        : derived === 'due_soon'
                          ? 'amber'
                          : derived === 'completed'
                            ? 'green'
                            : 'blue';
                    return (
                      <li key={task.id}>
                        <InteractiveSurface
                          accent={surfaceAccent}
                          onClick={() => onSelectTask(task)}
                          className="space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                            <div className="flex items-center gap-2">
                              <span className="code-chip">{task.code}</span>
                              <StatusText status={derived} compact />
                            </div>
                            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs text-[#09090B] font-bold">
                              <span>Hạn {formatVnDate(task.deadline)}</span>
                              <ChevronRight
                                className="w-3.5 h-3.5 text-[#475569] group-hover:text-[#991B1B] transition-transform duration-150 group-hover:translate-x-[3px]"
                                aria-hidden="true"
                              />
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#09090B] line-clamp-2 group-hover:text-[#991B1B] transition-colors">
                            {task.title}
                          </p>
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-[#334155]">
                            <div className="flex flex-wrap items-center gap-x-2">
                              <span className="font-semibold text-[#1E293B]">{task.leadUnit}</span>
                              <span aria-hidden="true">·</span>
                              <span>{task.primaryLeader}</span>
                            </div>
                            <span className="font-mono tabular-nums font-bold text-[#09090B]">
                              Tiến độ {task.progress}%
                            </span>
                          </div>
                        </InteractiveSurface>
                      </li>
                    );
                  })}
                </ul>
              ))}

            {actionTab === 'units' &&
              (urgentUnits.length === 0 ? (
                <div className="py-10 text-center text-sm font-medium text-[#334155]">
                  Không có đơn vị nào có nhiệm vụ quá hạn hoặc sắp đến hạn.
                </div>
              ) : (
                <>
                  {/* Mobile Urgent Units Cards */}
                  <ul className="sm:hidden space-y-2.5">
                    {urgentUnits.map((u) => (
                      <li key={`m-${u.unit}`}>
                        <button
                          type="button"
                          onClick={() =>
                            onDrillDownTasks({
                              leadUnit: u.unit,
                              status: 'urgent',
                              leader: selectedLeader,
                            })
                          }
                          className="w-full text-left rounded-xl border border-[#DCE4EE] bg-white/75 px-3.5 py-3 active:scale-[0.99] transition-transform cursor-pointer space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-sm text-[#09090B] leading-snug">
                              {u.unit}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs font-extrabold tabular-nums text-[#991B1B] shrink-0">
                              {u.overdue + u.dueSoon} việc
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-lg bg-[#FEF2F2]/80 border border-[#FECACA]/70 px-2.5 py-1.5 flex items-center justify-between">
                              <span className="font-semibold text-[#7F1D1D]">Quá hạn</span>
                              <span className="font-mono tabular-nums font-extrabold text-[#991B1B]">
                                {u.overdue}
                              </span>
                            </div>
                            <div className="rounded-lg bg-[#FFFBEB]/85 border border-[#FDE68A]/80 px-2.5 py-1.5 flex items-center justify-between">
                              <span className="font-semibold text-[#92400E]">7 ngày tới</span>
                              <span className="font-mono tabular-nums font-extrabold text-[#92400E]">
                                {u.dueSoon}
                              </span>
                            </div>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>

                  {/* Desktop Urgent Units Table */}
                  <div className="hidden sm:block overflow-x-auto modern-scroll rounded-xl border border-[#D4DDE8]">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="table-head-modern">
                          <th className="py-3 px-4">Đơn vị chủ trì</th>
                          <th className="py-3 px-3 text-right">Quá hạn</th>
                          <th className="py-3 px-3 text-right">7 ngày tới</th>
                          <th className="py-3 px-4 text-right">Cộng</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {urgentUnits.map((u) => (
                          <tr key={u.unit} className="table-row-modern">
                            <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() =>
                                  onDrillDownTasks({
                                    leadUnit: u.unit,
                                    status: 'urgent',
                                    leader: selectedLeader,
                                  })
                                }
                                className="font-bold text-[#09090B] hover:text-[#991B1B] hover:underline text-left cursor-pointer"
                              >
                                {u.unit}
                              </button>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#991B1B] font-bold">
                              {u.overdue}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#92400E] font-bold">
                              {u.dueSoon}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-extrabold text-[#09090B]">
                              {u.overdue + u.dueSoon}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ))}
          </div>
        </SectionCard>

        {/* Right 5 cols: Recent Updates Feed */}
        <SectionCard as="div" accent="slate" className="lg:col-span-5 flex flex-col">
          <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-[#CBD5E1] bg-gradient-to-b from-[#FFFFFF] to-[#FAFBFD] flex items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="w-9 h-9 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-[#1E293B] flex items-center justify-center shrink-0 mt-0.5"
              >
                <History className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                  Cập nhật gần đây
                </h2>
                <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                  Diễn biến tiến độ mới nhất từ các đơn vị đầu mối
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenLogs}
              className="btn-3d-secondary btn-3d-sm px-3 py-1.5 text-xs font-bold text-[#991B1B] whitespace-nowrap"
            >
              Xem nhật ký
            </button>
          </div>

          <div className="p-4 sm:p-6 flex-1">
            {logs.length === 0 ? (
              <div className="py-12 text-center text-sm font-medium text-[#334155]">
                Chưa có lịch sử cập nhật nào.
              </div>
            ) : (
              <ul className="space-y-3">
                {logs.slice(0, 5).map((log) => {
                  const matchedTask = tasks.find(
                    (t) => t.id === log.taskId || t.code === log.taskCode
                  );
                  return (
                    <li key={log.id}>
                      {matchedTask ? (
                        <InteractiveSurface
                          accent="slate"
                          onClick={() => onSelectTask(matchedTask)}
                          className="space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="code-chip">{log.taskCode}</span>
                            <time className="font-mono text-xs font-semibold tabular-nums text-[#475569]">
                              {formatVnDateTime(log.createdAtIso)}
                            </time>
                          </div>
                          <p className="text-sm font-medium text-[#09090B] leading-relaxed line-clamp-2 group-hover:text-[#991B1B] transition-colors">
                            {log.summary}
                          </p>
                          <div className="text-xs font-semibold text-[#334155] flex flex-wrap items-center gap-2 pt-0.5">
                            <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#CBD5E1] text-[#1E293B]">
                              {log.statusLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{log.actorName}</span>
                          </div>
                        </InteractiveSurface>
                      ) : (
                        <div className="rounded-xl border border-[#DCE4EE] bg-[#F8FAFC] px-4 py-3.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <span className="code-chip">{log.taskCode}</span>
                            <time className="font-mono text-xs font-semibold tabular-nums text-[#475569]">
                              {formatVnDateTime(log.createdAtIso)}
                            </time>
                          </div>
                          <p className="text-sm font-medium text-[#09090B] leading-relaxed line-clamp-2">
                            {log.summary}
                          </p>
                          <div className="text-xs font-semibold text-[#334155] flex items-center gap-2">
                            <span>{log.statusLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{log.actorName}</span>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </SectionCard>
      </section>

      {/* SECTION 3: PHÂN TÍCH TRỰC QUAN THEO BAN NGÀNH, LĨNH VỰC & THÁNG */}
      <OverviewAnalyticsCharts
        tasks={leaderFilteredTasks}
        referenceDateIso={referenceDateIso}
        selectedLeader={selectedLeader}
        onSelectUnit={(leadUnit) => onDrillDownTasks({ leadUnit, leader: selectedLeader })}
        onSelectField={(field) => onDrillDownTasks({ field, leader: selectedLeader })}
      />

      {/* Monthly Deadline Distribution */}
      <SectionCard accent="blue">
        <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-[#CBD5E1] bg-gradient-to-b from-[#FFFFFF] to-[#FAFBFD] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] shadow-[0_1px_2px_rgba(29,78,216,0.06)] text-[#1E40AF] flex items-center justify-center shrink-0 mt-0.5"
            >
              <CalendarClock className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-[#09090B]">
                Hạn hoàn thành theo tháng
              </h2>
              <p className="text-[13px] font-medium text-[#334155] mt-0.5">
                Bấm vào cột tháng để mở danh sách nhiệm vụ đến hạn trong tháng đó
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowMonthlyTable((v) => !v)}
            className="btn-3d-secondary btn-3d-sm gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap"
          >
            {showMonthlyTable ? (
              <>
                <BarChart3 className="w-4 h-4 text-[#1E40AF]" aria-hidden="true" />
                Xem biểu đồ cột
              </>
            ) : (
              <>
                <Table2 className="w-4 h-4 text-[#1E40AF]" aria-hidden="true" />
                Xem bảng số liệu
              </>
            )}
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-[13px] font-bold text-[#1E293B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#B91C1C]" aria-hidden="true" /> Quá hạn
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#D97706]" aria-hidden="true" /> Đến hạn 7 ngày
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#2563EB]" aria-hidden="true" /> Trong hạn
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#15803D]" aria-hidden="true" /> Đã hoàn thành
            </span>
          </div>

          {monthlyBuckets.length === 0 ? (
            <div className="py-10 text-center text-sm font-medium text-[#334155]">
              Chưa có nhiệm vụ gắn hạn hoàn thành cụ thể.
            </div>
          ) : showMonthlyTable ? (
            <>
              {/* Mobile Monthly Cards */}
              <div className="sm:hidden space-y-2.5">
                {monthlyBuckets.map((b) => (
                  <button
                    key={`m-${b.monthKey}`}
                    type="button"
                    onClick={() =>
                      onDrillDownTasks({ month: b.monthKey, leader: selectedLeader })
                    }
                    className="w-full text-left rounded-xl border border-[#DCE4EE] bg-white/75 p-3.5 active:scale-[0.99] transition-transform cursor-pointer space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-[#991B1B]">
                        Tháng {b.monthLabel.slice(1)}/{b.yearLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] font-mono text-xs font-extrabold tabular-nums text-[#09090B]">
                        Tổng {b.total}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-center">
                      <div className="rounded-lg bg-[#FEF2F2]/80 px-1.5 py-1.5">
                        <div className="text-[10px] font-bold text-[#7F1D1D]">Quá hạn</div>
                        <div className="font-mono text-xs font-extrabold tabular-nums text-[#991B1B] mt-0.5">
                          {b.overdue}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#FFFBEB]/85 px-1.5 py-1.5">
                        <div className="text-[10px] font-bold text-[#92400E]">7 ngày</div>
                        <div className="font-mono text-xs font-extrabold tabular-nums text-[#92400E] mt-0.5">
                          {b.dueSoon}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#EFF6FF]/85 px-1.5 py-1.5">
                        <div className="text-[10px] font-bold text-[#1E40AF]">Trong hạn</div>
                        <div className="font-mono text-xs font-extrabold tabular-nums text-[#1E40AF] mt-0.5">
                          {b.onTrack}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#F0FDF4]/85 px-1.5 py-1.5">
                        <div className="text-[10px] font-bold text-[#166534]">Xong</div>
                        <div className="font-mono text-xs font-extrabold tabular-nums text-[#166534] mt-0.5">
                          {b.completed}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {/* Desktop Monthly Table */}
              <div className="hidden sm:block overflow-x-auto modern-scroll rounded-xl border border-[#D4DDE8]">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="table-head-modern">
                      <th className="py-3 px-4">Tháng</th>
                      <th className="py-3 px-3 text-right">Tổng</th>
                      <th className="py-3 px-3 text-right">Quá hạn</th>
                      <th className="py-3 px-3 text-right">7 ngày</th>
                      <th className="py-3 px-3 text-right">Trong hạn</th>
                      <th className="py-3 px-4 text-right">Hoàn thành</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] font-mono tabular-nums">
                    {monthlyBuckets.map((b) => (
                      <tr key={b.monthKey} className="table-row-modern">
                        <td className="py-3 px-4 font-sans">
                          <button
                            type="button"
                            onClick={() =>
                              onDrillDownTasks({ month: b.monthKey, leader: selectedLeader })
                            }
                            className="font-bold text-[#991B1B] hover:underline cursor-pointer"
                          >
                            Tháng {b.monthLabel.slice(1)}/{b.yearLabel}
                          </button>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-[#09090B]">
                          {b.total}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-[#991B1B]">
                          {b.overdue}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-[#92400E]">
                          {b.dueSoon}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-[#1E40AF]">
                          {b.onTrack}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-[#166534]">
                          {b.completed}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            /* Unified Scrollable Bar Chart + Synchronized Labels */
            <div className="pt-2 overflow-x-auto modern-scroll -mx-1 px-1">
              <div className="inline-flex min-w-full items-end gap-4 sm:gap-6 px-3 sm:px-6 pt-2 pb-1">
                {monthlyBuckets.map((b) => {
                  const totalHeightPct = Math.max(
                    16,
                    Math.round((b.total / maxMonthlyTotal) * 100)
                  );
                  return (
                    <button
                      key={b.monthKey}
                      type="button"
                      onClick={() =>
                        onDrillDownTasks({ month: b.monthKey, leader: selectedLeader })
                      }
                      aria-label={`Tháng ${b.monthLabel.slice(1)}/${b.yearLabel}: ${b.total} nhiệm vụ (${b.overdue} quá hạn, ${b.dueSoon} đến hạn 7 ngày, ${b.onTrack} trong hạn, ${b.completed} hoàn thành)`}
                      className="flex flex-col items-center flex-1 min-w-[68px] sm:min-w-[74px] max-w-[104px] group cursor-pointer"
                    >
                      <div className="h-44 sm:h-52 w-full flex flex-col items-center justify-end gap-2 border-b-2 border-[#CBD5E1] bg-gradient-to-b from-transparent to-[#F8FAFC]/80 rounded-t-xl pb-2 px-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] font-mono text-xs font-bold tabular-nums text-[#09090B] group-hover:bg-[#FEF2F2] group-hover:border-[#F5C2C2] group-hover:text-[#991B1B] transition-colors">
                          {b.total}
                        </span>
                        <div
                          style={{ height: `${totalHeightPct}%` }}
                          className="w-10 sm:w-12 rounded-t-lg overflow-hidden flex flex-col-reverse bg-[#CBD5E1] shadow-[0_2px_8px_-2px_rgba(15,23,42,0.18)] group-hover:scale-[1.03] transition-transform"
                        >
                          {b.completed > 0 && (
                            <div style={{ flexGrow: b.completed }} className="bg-[#15803D]" />
                          )}
                          {b.onTrack > 0 && (
                            <div style={{ flexGrow: b.onTrack }} className="bg-[#2563EB]" />
                          )}
                          {b.dueSoon > 0 && (
                            <div style={{ flexGrow: b.dueSoon }} className="bg-[#D97706]" />
                          )}
                          {b.overdue > 0 && (
                            <div style={{ flexGrow: b.overdue }} className="bg-[#B91C1C]" />
                          )}
                        </div>
                      </div>
                      <div className="pt-2 text-center">
                        <div className="text-xs sm:text-sm font-extrabold text-[#09090B] group-hover:text-[#991B1B] transition-colors">
                          {b.monthLabel}
                        </div>
                        <div className="text-[11px] sm:text-xs font-mono font-semibold text-[#475569]">
                          {b.yearLabel}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </SectionCard>

      {canCreateTask && (
        <AiDocumentExtractorModal
          open={aiModalOpen}
          initialFiles={aiInitialFiles}
          initialMode={aiInitialMode}
          initialFocus={aiInitialFocus}
          existingTasks={tasks}
          existingTargets={targets}
          units={units}
          users={users}
          canSaveTargets={canManageTargets}
          historyScopeKey={historyScopeKey}
          referenceDateIso={referenceDateIso}
          onClose={() => {
            setAiModalOpen(false);
            refreshAiStorageState();
          }}
          onSaveTasksBatch={onCreateExtractedTasks}
          onSaveTargetsBatch={onCreateExtractedTargets}
          onExtractionCommitted={() => refreshAiStorageState()}
          onGeminiStatusUpdated={(snapshot) => {
            updateCachedAiStatus(snapshot);
            setAiStatus(snapshot);
            setAiStatusError(null);
          }}
          onArchiveSourceFiles={onArchiveSourceFiles}
          isAdmin={isAdmin}
          isCloudActive={isCloudActive}
          storageConfig={storageConfig}
          driveTokenReady={driveTokenReady}
          onConnectGoogleDrive={onConnectGoogleDrive}
          onEnableAiDriveSync={onEnableAiDriveSync}
          onOpenStorageSettings={onOpenStorageSettings}
        />
      )}
    </div>
  );
}
