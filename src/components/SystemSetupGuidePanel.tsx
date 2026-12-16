import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Database,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import type { AuthAccountSession } from '../services/sheetAuthClient';
import type { AiStatusSnapshot } from '../utils/aiTaskParser';
import type { StorageConfigRecord, StorageEnvStatus } from '../types/domain';
import { DEFAULT_STORAGE_CONFIG } from '../types/domain';
import {
  autoConfigureFreeAi,
  fetchAiStatus,
  getSavedAiModelPreference,
  subscribeAiModelPreference,
  subscribeAiStatusSnapshot,
  type AiAutoConfigureResult,
} from '../services/aiClient';
import { fetchStorageEnvStatus } from '../services/storageApiClient';
import {
  AI_MODEL_PREFERENCE_OPTIONS,
  type AiModelPreference,
  formatGeminiModelHumanName,
} from '../utils/aiModelPolicy';
import { formatUserFacingError } from '../utils/errorFormat';
import {
  buildEnvSnippetForSection,
  buildFullEnvTemplate,
  computeSetupReadiness,
  filterSetupGuideSections,
  SETUP_GUIDE_CATEGORY_OPTIONS,
  SETUP_GUIDE_SECTIONS,
  type SetupGuideCategory,
  type SetupGuideSectionId,
  type SetupGuideTargetTab,
  type SetupReadinessStatus,
} from '../utils/setupGuideLogic';
import { SectionCard } from './InteractiveCard';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SystemSetupGuidePanelProps {
  isAdmin: boolean;
  authUser: AuthAccountSession | null;
  sheetConnected: boolean;
  storageConfig?: StorageConfigRecord | null;
  driveTokenReady?: boolean;
  driveConnectedEmail?: string;
  driveConnecting?: boolean;
  onConnectGoogleDrive?: () => Promise<boolean>;
  activeUnitsCount: number;
  totalUnitsCount: number;
  pendingUsersCount: number;
  unlinkedRecordsCount: number;
  onNavigateTab: (tab: SetupGuideTargetTab) => void;
  onNotify?: (message: string) => void;
}

function getSectionIcon(id: SetupGuideSectionId) {
  switch (id) {
    case 'ai':
      return Sparkles;
    case 'storage':
      return FileSpreadsheet;
    case 'auth':
      return KeyRound;
    case 'supabase':
      return Server;
    case 'workspace':
      return Building2;
  }
}

function getReadinessToneClasses(status: SetupReadinessStatus): {
  text: string;
  icon: string;
  border: string;
} {
  if (status === 'ready') {
    return {
      text: 'text-[#166534]',
      icon: 'text-[#16A34A]',
      border: 'border-[#CBD5E1] hover:border-[#86EFAC]',
    };
  }
  if (status === 'attention') {
    return {
      text: 'text-[#B45309]',
      icon: 'text-[#D97706]',
      border: 'border-[#FCD34D] hover:border-[#D97706]',
    };
  }
  return {
    text: 'text-[#475569]',
    icon: 'text-[#64748B]',
    border: 'border-[#CBD5E1] hover:border-[#94A3B8]',
  };
}

export function SystemSetupGuidePanel({
  isAdmin,
  authUser,
  sheetConnected,
  storageConfig = null,
  driveTokenReady = false,
  driveConnectedEmail = '',
  driveConnecting = false,
  onConnectGoogleDrive,
  activeUnitsCount,
  totalUnitsCount,
  pendingUsersCount,
  unlinkedRecordsCount,
  onNavigateTab,
  onNotify,
}: SystemSetupGuidePanelProps) {
  const [category, setCategory] = useState<SetupGuideCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [aiStatus, setAiStatus] = useState<AiStatusSnapshot | null>(null);
  const [storageEnvStatus, setStorageEnvStatus] = useState<StorageEnvStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [autoConfiguringAi, setAutoConfiguringAi] = useState(false);
  const [aiAutoResult, setAiAutoResult] = useState<AiAutoConfigureResult | null>(null);
  const [aiAutoError, setAiAutoError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [aiModelPref, setAiModelPref] = useState<AiModelPreference>(() =>
    getSavedAiModelPreference()
  );

  useEffect(() => {
    const unsubPref = subscribeAiModelPreference((nextPref) => {
      setAiModelPref(nextPref);
    });
    const unsubStatus = subscribeAiStatusSnapshot((snapshot) => {
      setAiStatus(snapshot);
      setStatusError(null);
    });
    return () => {
      unsubPref();
      unsubStatus();
    };
  }, []);

  const refreshLiveStatus = useCallback(
    async (force = false) => {
      setLoadingStatus(true);
      setStatusError(null);
      try {
        const [aiRes, envRes] = await Promise.allSettled([
          fetchAiStatus(force, aiModelPref),
          isAdmin && authUser ? fetchStorageEnvStatus(authUser) : Promise.resolve(null),
        ]);

        if (aiRes.status === 'fulfilled') {
          setAiStatus(aiRes.value);
        } else {
          setStatusError(
            formatUserFacingError(
              aiRes.reason,
              'Không thể đọc trạng thái Trợ lý AI từ máy chủ.'
            )
          );
        }

        if (envRes.status === 'fulfilled' && envRes.value) {
          setStorageEnvStatus(envRes.value);
        }
      } finally {
        setLoadingStatus(false);
      }
    },
    [aiModelPref, authUser, isAdmin]
  );

  useEffect(() => {
    void refreshLiveStatus(false);
  }, [refreshLiveStatus]);

  const handleCopyText = async (id: string, text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify?.(`Đã sao chép ${label} vào bộ nhớ tạm.`);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 2200);
    } catch {
      onNotify?.('Trình duyệt không hỗ trợ sao chép tự động. Vui lòng bôi đen để sao chép.');
    }
  };

  const handleRunAiAutoConfigure = async () => {
    setAutoConfiguringAi(true);
    setAiAutoError(null);
    try {
      const result = await autoConfigureFreeAi();
      setAiAutoResult(result);
      if (result.statusSnapshot) {
        setAiStatus(result.statusSnapshot);
        setStatusError(null);
      } else {
        await refreshLiveStatus(true);
      }
      onNotify?.(
        result.ok
          ? `Đã tự động cấu hình Gemini AI miễn phí (${result.activeModel}).`
          : 'Đã kiểm tra AI miễn phí: vui lòng xem thông báo chi tiết.'
      );
    } catch (err) {
      setAiAutoError(
        formatUserFacingError(err, 'Không thể tự động cấu hình Gemini AI miễn phí lúc này.')
      );
    } finally {
      setAutoConfiguringAi(false);
    }
  };

  const driveFoldersReady = Boolean(
    storageConfig?.googleDrive?.rootFolderId?.trim() &&
      storageConfig?.googleDrive?.docsFolderId?.trim() &&
      storageConfig?.googleDrive?.backupsFolderId?.trim()
  );

  const readiness = useMemo(
    () =>
      computeSetupReadiness({
        aiConfigured: aiStatus ? aiStatus.configured : loadingStatus ? null : false,
        aiActiveModel: aiStatus?.activeModel || 'gemini-4-hydrogen',
        sheetConnected,
        driveTokenReady,
        driveConnectedEmail:
          driveConnectedEmail || storageConfig?.googleDrive?.linkedAccountEmail || '',
        driveFoldersReady,
        driveAutoArchiveAiDocs: Boolean(
          storageConfig?.googleDrive?.autoArchiveAiDocs
        ),
        firebaseProjectId: firebaseAppletConfig.projectId || 'oceanic-list-098sv',
        firebaseAuthDomain:
          firebaseAppletConfig.authDomain || 'oceanic-list-098sv.firebaseapp.com',
        supabaseConfigured: storageEnvStatus ? storageEnvStatus.supabaseConfigured : null,
        supabaseHost: storageEnvStatus?.supabaseHost || '',
        activeUnitsCount,
        totalUnitsCount,
        pendingUsersCount,
        unlinkedRecordsCount,
      }),
    [
      aiStatus,
      loadingStatus,
      sheetConnected,
      driveTokenReady,
      driveConnectedEmail,
      driveFoldersReady,
      storageConfig?.googleDrive?.linkedAccountEmail,
      storageConfig?.googleDrive?.autoArchiveAiDocs,
      storageEnvStatus,
      activeUnitsCount,
      totalUnitsCount,
      pendingUsersCount,
      unlinkedRecordsCount,
    ]
  );

  const filteredSections = useMemo(
    () => filterSetupGuideSections(SETUP_GUIDE_SECTIONS, category, searchQuery),
    [category, searchQuery]
  );

  const canOpenTargetTab = (tab?: SetupGuideTargetTab): boolean => {
    if (!tab) return false;
    if ((tab === 'storage' || tab === 'api_usage') && !isAdmin) return false;
    return true;
  };

  return (
    <div className="space-y-6">
      {/* Top Overview & Readiness Summary */}
      <SectionCard accent="crimson">
        <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-[#CBD5E1] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight text-[#09090B]">
              Hướng dẫn cấu hình Trợ lý AI &amp; hệ thống
            </h2>
            <p className="text-[13px] font-medium text-[#334155] mt-1">
              Kiểm tra nhanh trạng thái sẵn sàng của <span className="font-mono font-bold tabular-nums text-[#09090B]">{readiness.coreReadyCount}/{readiness.coreTotalCount}</span> hạng mục cốt lõi · Mọi khóa bí mật được khai báo an toàn qua biến môi trường máy chủ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleCopyText(
                  'full-env',
                  buildFullEnvTemplate(),
                  'mẫu tệp .env đầy đủ'
                )
              }
              className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0"
            >
              {copiedId === 'full-env' ? (
                <Check className="w-4 h-4 text-[#16A34A]" aria-hidden="true" />
              ) : (
                <Copy className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {copiedId === 'full-env' ? 'Đã sao chép .env' : 'Sao chép mẫu .env'}
              </span>
            </button>

            <button
              type="button"
              disabled={loadingStatus}
              onClick={() => void refreshLiveStatus(true)}
              className="btn-3d-primary gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{loadingStatus ? 'Đang kiểm tra…' : 'Làm mới trạng thái'}</span>
            </button>
          </div>
        </div>

        {statusError && (
          <div className="px-4 sm:px-6 py-3 bg-[#FFFBEB] border-b border-[#FDE68A] text-xs font-semibold text-[#92400E] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{statusError}</span>
          </div>
        )}

        {/* 5-item Readiness Strip (Flat 1px dividers, single-elevation) */}
        <div
          aria-label="Trạng thái sẵn sàng từng nhóm cấu hình"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]"
        >
          {readiness.items.map((item) => {
            const Icon = getSectionIcon(item.id);
            const tone = getReadinessToneClasses(item.status);
            const isSelected = category === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  setCategory((prev) => (prev === item.id ? 'all' : item.id))
                }
                className={`min-w-0 text-left p-4 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#991B1B] ${
                  isSelected ? 'bg-[#FFF5F5]' : 'hover:bg-[#F8FAFC]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#09090B] min-w-0">
                    <Icon className="w-3.5 h-3.5 text-[#991B1B] shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.title}</span>
                  </span>
                  {item.status === 'ready' ? (
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 ${tone.icon}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className={`w-4 h-4 shrink-0 ${tone.icon}`}
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className={`text-xs font-bold mt-1.5 ${tone.text}`}>
                  {item.statusLabel}
                </div>
                <p className="text-[12px] text-[#475569] mt-1 leading-snug line-clamp-2 break-words">
                  {item.summary}
                </p>
              </button>
            );
          })}
        </div>
      </SectionCard>

      {/* Search & Category Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm biến môi trường, hướng dẫn AI, Google Sheet, Firebase…"
            aria-label="Tìm kiếm trong hướng dẫn cấu hình"
            className="w-full pl-10 pr-4 py-2 text-sm input-modern placeholder:text-[#64748B]"
          />
        </div>

        <ScrollableSegmentedTrack
          activeKey={category}
          role="tablist"
          aria-label="Lọc nhóm hướng dẫn cấu hình"
          className="segmented-3d w-full lg:w-fit"
        >
          {SETUP_GUIDE_CATEGORY_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={category === opt.id}
              onClick={() => setCategory(opt.id)}
              className={`segmented-3d-btn px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap shrink-0 ${
                category === opt.id ? 'segmented-3d-btn-active' : 'segmented-3d-btn-idle'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </ScrollableSegmentedTrack>
      </div>

      {/* Empty Search State */}
      {filteredSections.length === 0 ? (
        <SectionCard accent="slate" className="p-8 text-center">
          <Wrench
            className="w-8 h-8 text-[#64748B] mx-auto mb-2.5"
            aria-hidden="true"
          />
          <h3 className="text-base font-bold text-[#09090B]">
            Không tìm thấy mục hướng dẫn phù hợp
          </h3>
          <p className="text-sm text-[#475569] mt-1">
            Thử tìm theo tên biến như GEMINI_API_KEY, GOOGLE_APPS_SCRIPT_URL, Firebase hoặc đặt lại bộ lọc.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setSearchQuery('');
            }}
            className="btn-3d-secondary mt-4 px-4 py-2 text-sm whitespace-nowrap"
          >
            Xem tất cả hướng dẫn
          </button>
        </SectionCard>
      ) : (
        <div className="space-y-6">
          {filteredSections.map((section) => {
            const Icon = getSectionIcon(section.id);
            const readinessItem = readiness.items.find((r) => r.id === section.id);
            const tone = getReadinessToneClasses(readinessItem?.status ?? 'optional');
            const envSnippet = buildEnvSnippetForSection(section.id);
            const showPrimaryAction = canOpenTargetTab(section.primaryTargetTab);
            const showSecondaryAction = canOpenTargetTab(section.secondaryTargetTab);

            return (
              <SectionCard
                key={section.id}
                accent={section.id === 'ai' ? 'crimson' : 'slate'}
              >
                {/* Section Header */}
                <div className="px-4 sm:px-6 py-4 border-b border-[#CBD5E1] flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-[#475569]">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#991B1B]">
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{section.scopeBadge}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-bold ${tone.text}`}>
                        {readinessItem?.statusLabel}
                      </span>
                      {section.envVars.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {section.envVars.length} biến môi trường
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-[#09090B] mt-1">
                      {section.title}
                    </h3>
                    <p className="text-[13px] font-medium text-[#334155] mt-1 leading-relaxed">
                      {section.subtitle}
                    </p>
                  </div>

                  {/* Direct Navigation / Auto-Configure Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {section.id === 'ai' && (
                      <button
                        type="button"
                        disabled={autoConfiguringAi}
                        onClick={() => void handleRunAiAutoConfigure()}
                        className="btn-3d-primary gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0"
                      >
                        <Activity
                          className={`w-4 h-4 ${autoConfiguringAi ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {autoConfiguringAi
                            ? 'Đang tự động cấu hình…'
                            : 'Tự động cấu hình AI miễn phí'}
                        </span>
                      </button>
                    )}

                    {section.id === 'storage' && onConnectGoogleDrive && !driveTokenReady && (
                      <GoogleSignInButton
                        size="sm"
                        loading={driveConnecting}
                        onClick={() => void onConnectGoogleDrive()}
                        label="Kết nối Google Drive"
                      />
                    )}

                    {showPrimaryAction && section.primaryTargetTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(section.primaryTargetTab!)}
                        className={`${
                          section.id === 'ai'
                            ? 'btn-3d-secondary'
                            : 'btn-3d-outline-crimson'
                        } gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0`}
                      >
                        <span>{section.primaryTargetLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}

                    {showSecondaryAction && section.secondaryTargetTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(section.secondaryTargetTab!)}
                        className="btn-3d-secondary gap-1.5 px-3.5 py-2 text-xs sm:text-sm whitespace-nowrap shrink-0"
                      >
                        <span>{section.secondaryTargetLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4 sm:p-6 space-y-6">
                  {/* AI-specific Live Runtime & Model Policy Block */}
                  {section.id === 'ai' && (
                    <div className="space-y-4">
                      {/* Live AI Runtime Facts */}
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 border border-[#CBD5E1] rounded-xl p-3.5 bg-[#F8FAFC]">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                            Khóa Gemini API
                          </div>
                          <div
                            className={`text-sm font-extrabold mt-0.5 ${
                              aiStatus?.configured ? 'text-[#166534]' : 'text-[#B45309]'
                            }`}
                          >
                            {loadingStatus
                              ? 'Đang kiểm tra…'
                              : aiStatus?.configured
                                ? 'Đã cấu hình'
                                : 'Chưa thiết lập'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                            Mô hình hiện tại
                          </div>
                          <div className="text-sm font-bold text-[#09090B] mt-0.5 truncate">
                            {formatGeminiModelHumanName(
                              aiStatus?.activeModel || 'gemini-4-hydrogen'
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                            Giới hạn tải tệp
                          </div>
                          <div className="text-sm font-mono font-bold tabular-nums text-[#09090B] mt-0.5">
                            8 tệp · 25 MB/tệp
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                            Bộ đệm tiết kiệm
                          </div>
                          <div className="text-sm font-mono font-bold tabular-nums text-[#09090B] mt-0.5">
                            30 phút ({aiStatus?.cache?.savedCalls ?? 0} lần)
                          </div>
                        </div>
                      </div>

                      {/* Live AI Auto-Configure Result */}
                      {aiAutoError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs sm:text-sm font-semibold text-[#991B1B] flex items-start gap-2"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{aiAutoError}</span>
                        </div>
                      )}

                      {aiAutoResult && (
                        <div
                          role="status"
                          className={`p-3.5 rounded-xl border text-xs sm:text-sm ${
                            aiAutoResult.ok
                              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                            <span className="inline-flex items-center gap-1.5">
                              {aiAutoResult.ok ? (
                                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                              ) : (
                                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>
                                {aiAutoResult.ok
                                  ? 'Đã tự động cấu hình Gemini AI miễn phí thành công'
                                  : `Kiểm tra AI miễn phí báo mã: ${aiAutoResult.code}`}
                              </span>
                            </span>
                            <span className="font-mono text-xs tabular-nums">
                              {aiAutoResult.activeModel}
                              {aiAutoResult.fallbackModel
                                ? ` · Dự phòng: ${aiAutoResult.fallbackModel}`
                                : ''}
                              {aiAutoResult.latencyMs !== null
                                ? ` · ${aiAutoResult.latencyMs} ms`
                                : ''}
                            </span>
                          </div>
                          <p className="mt-1 font-medium leading-relaxed">
                            {aiAutoResult.message}
                          </p>
                        </div>
                      )}

                      {/* Supported Free Model Policy Table */}
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155] mb-2">
                          Chính sách mô hình Gemini miễn phí hỗ trợ sẵn
                        </h4>
                        <div className="border border-[#CBD5E1] rounded-xl overflow-hidden">
                          <div className="divide-y divide-[#E2E8F0]">
                            {AI_MODEL_PREFERENCE_OPTIONS.map((opt) => (
                              <div
                                key={opt.id}
                                className="px-4 py-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span className="text-sm font-bold text-[#09090B]">
                                      {opt.label}
                                    </span>
                                    <span className="text-xs font-mono text-[#475569]">
                                      {opt.id}
                                    </span>
                                  </div>
                                  <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">
                                    {opt.description}
                                  </p>
                                </div>
                                <span className="text-xs font-semibold text-[#166534] whitespace-nowrap shrink-0">
                                  {opt.tierLabel}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Google Drive Live Readiness Summary inside Storage Section */}
                  {section.id === 'storage' && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border border-[#CBD5E1] rounded-xl p-3.5 bg-[#F8FAFC] text-xs">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Phiên Google Drive trình duyệt
                        </div>
                        <div
                          className={`text-sm font-extrabold mt-1 ${
                            driveTokenReady ? 'text-[#166534]' : 'text-[#B45309]'
                          }`}
                        >
                          {driveTokenReady ? 'Đang kết nối' : 'Chưa kết nối phiên'}
                        </div>
                        <div className="text-[#475569] mt-0.5 truncate">
                          {driveConnectedEmail ||
                            storageConfig?.googleDrive?.linkedAccountEmail ||
                            'Phạm vi tối thiểu drive.file (lưu token trong RAM)'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Cây thư mục chuẩn
                        </div>
                        <div
                          className={`font-mono font-bold mt-1 ${
                            driveFoldersReady ? 'text-[#166534]' : 'text-[#09090B]'
                          }`}
                        >
                          {storageConfig?.googleDrive?.rootFolderName ||
                            DEFAULT_STORAGE_CONFIG.googleDrive.rootFolderName}
                        </div>
                        <div className="text-[#475569] mt-0.5 font-mono text-[11px]">
                          {storageConfig?.googleDrive?.docsFolderName ||
                            DEFAULT_STORAGE_CONFIG.googleDrive.docsFolderName}{' '}
                          ·{' '}
                          {storageConfig?.googleDrive?.backupsFolderName ||
                            DEFAULT_STORAGE_CONFIG.googleDrive.backupsFolderName}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Lưu văn bản AI &amp; Đính kèm
                        </div>
                        <div
                          className={`text-sm font-extrabold mt-1 ${
                            storageConfig?.googleDrive?.autoArchiveAiDocs
                              ? 'text-[#166534]'
                              : 'text-[#334155]'
                          }`}
                        >
                          {storageConfig?.googleDrive?.autoArchiveAiDocs
                            ? 'Tự động lưu đang bật'
                            : 'Đang chờ kích hoạt'}
                        </div>
                        <div className="text-[#475569] mt-0.5">
                          Hỗ trợ PDF, DOCX, XLSX, CSV, ảnh ≤ 25 MB
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Auth & Firebase Live Config Summary */}
                  {section.id === 'auth' && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border border-[#CBD5E1] rounded-xl p-3.5 bg-[#F8FAFC] text-xs">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Tài khoản quản trị mặc định
                        </div>
                        <div className="font-mono font-bold text-[#09090B] mt-1">
                          admin / 123456
                        </div>
                        <div className="text-[#475569] mt-0.5">
                          Nên đổi ngay trong Nhật ký &amp; Tài khoản
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Dự án Firebase Google Auth
                        </div>
                        <div className="font-mono font-bold text-[#09090B] mt-1 break-all">
                          {firebaseAppletConfig.projectId}
                        </div>
                        <div className="text-[#475569] mt-0.5 break-all">
                          {firebaseAppletConfig.authDomain}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                          Hàng chờ duyệt tài khoản
                        </div>
                        <div
                          className={`font-mono font-extrabold tabular-nums text-sm mt-1 ${
                            pendingUsersCount > 0 ? 'text-[#B45309]' : 'text-[#166534]'
                          }`}
                        >
                          {pendingUsersCount} tài khoản chờ duyệt
                        </div>
                        <div className="text-[#475569] mt-0.5">
                          Cần thêm domain thật vào Authorized domains
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Step-by-step Instructions */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155] mb-3">
                      Các bước thực hiện
                    </h4>
                    <ol className="divide-y divide-[#E2E8F0] border border-[#CBD5E1] rounded-xl bg-white">
                      {section.steps.map((step, idx) => (
                        <li
                          key={step.title}
                          className="p-4 flex items-start gap-3"
                        >
                          <span className="w-6 h-6 rounded-full bg-[#FFF5F5] border border-[#F3C6C6] text-[#991B1B] font-mono text-xs font-extrabold tabular-nums flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#09090B]">
                              {step.title}
                            </div>
                            <p className="text-[13px] text-[#334155] mt-1 leading-relaxed">
                              {step.detail}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>

                  {/* Environment Variables Table & Copyable .env Snippet */}
                  {section.envVars.length > 0 && (
                    <div className="space-y-4">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155] mb-2">
                          Danh mục biến môi trường liên quan
                        </h4>

                        {/* Mobile stacked list */}
                        <div className="md:hidden divide-y divide-[#E2E8F0] border border-[#CBD5E1] rounded-xl bg-white">
                          {section.envVars.map((envVar) => (
                            <div key={envVar.key} className="p-3.5 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <code className="font-mono text-xs font-bold text-[#991B1B] break-all">
                                  {envVar.key}
                                </code>
                                <span className="text-[11px] font-semibold text-[#475569] whitespace-nowrap shrink-0">
                                  {envVar.required}
                                </span>
                              </div>
                              <div className="text-xs text-[#334155] leading-relaxed">
                                {envVar.description}
                              </div>
                              <div className="text-[11px] text-[#64748B]">
                                Mặc định: <span className="font-mono">{envVar.defaultValue}</span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Desktop compact high-density table */}
                        <div className="hidden md:block border border-[#CBD5E1] rounded-xl overflow-hidden bg-white">
                          <table className="w-full text-left border-collapse text-sm">
                            <thead>
                              <tr className="border-b border-[#CBD5E1] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wide text-[#334155]">
                                <th className="py-2.5 px-4 w-64">Tên biến</th>
                                <th className="py-2.5 px-3 w-44">Mức độ</th>
                                <th className="py-2.5 px-3 w-44">Mặc định</th>
                                <th className="py-2.5 px-4">Ý nghĩa &amp; phạm vi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {section.envVars.map((envVar) => (
                                <tr
                                  key={envVar.key}
                                  className="hover:bg-[#F8FAFC] transition-colors"
                                >
                                  <td className="py-2.5 px-4 font-mono text-xs font-bold text-[#991B1B]">
                                    {envVar.key}
                                  </td>
                                  <td className="py-2.5 px-3 text-xs font-semibold text-[#334155]">
                                    {envVar.required}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-xs text-[#475569]">
                                    {envVar.defaultValue}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-[#334155] leading-relaxed">
                                    {envVar.description}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Copyable .env Snippet Block */}
                      {envSnippet && (
                        <div className="rounded-xl border border-[#1E293B] bg-[#0F172A] overflow-hidden">
                          <div className="px-4 py-2.5 border-b border-[#1E293B] flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-semibold text-slate-300">
                              Mẫu khai báo .env · {section.shortTitle}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(
                                  `env-${section.id}`,
                                  envSnippet,
                                  `mẫu cấu hình ${section.shortTitle}`
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {copiedId === `env-${section.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {copiedId === `env-${section.id}`
                                  ? 'Đã sao chép'
                                  : 'Sao chép'}
                              </span>
                            </button>
                          </div>
                          <pre className="p-4 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
                            <code>{envSnippet}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Operational Notes */}
                  {section.notes.length > 0 && (
                    <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5">
                      {section.notes.map((note) => (
                        <div
                          key={note}
                          className="flex items-start gap-2 text-xs text-[#475569] leading-relaxed"
                        >
                          <ShieldCheck
                            className="w-3.5 h-3.5 text-[#991B1B] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{note}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </SectionCard>
            );
          })}
        </div>
      )}

      {/* Non-admin note if viewing guide without admin privileges */}
      {!isAdmin && (
        <div className="p-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] flex items-start gap-2.5 text-xs text-[#334155]">
          <Database className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Một số thao tác kiểm tra trực tiếp máy chủ (Kiểm tra kết nối AI, Quản lý lưu trữ Google Sheet/Supabase và Mức sử dụng API) chỉ hiển thị cho tài khoản có vai trò Quản trị viên.
          </span>
        </div>
      )}
    </div>
  );
}
