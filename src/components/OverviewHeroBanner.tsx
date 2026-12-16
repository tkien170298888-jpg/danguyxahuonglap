import {
  ChangeEvent,
  CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { STANDING_LEADERS } from '../types/domain';
import {
  HERO_SLIDE_INTERVAL_MS,
  OVERVIEW_HERO_SLIDES,
  shuffleHeroSlides,
} from '../data/heroSlides';
import {
  areHeroDisplayConfigsEqual,
  compressImageFileForHero,
  DEFAULT_HERO_DISPLAY_CONFIG,
  getDefaultSlideCrop,
  HERO_DISPLAY_LIMITS,
  HeroCustomSlideRecord,
  HeroDisplayConfig,
  HeroSlideCropConfig,
  isCropEqualToDefault,
  isSlideCropCustomized,
  ManagedHeroSlide,
  resolveActiveHeroSlides,
  resolveSlideCrop,
} from '../utils/heroDisplayConfig';
import { getSliderTrackStyle } from '../utils/sliderUtils';
import { ScrollableSegmentedTrack } from './ScrollableSegmentedTrack';

interface OverviewHeroBannerProps {
  totalTasks: number;
  completionRate: number;
  selectedLeader: string;
  leaderCounts: Record<string, number>;
  onSelectLeader: (leader: string) => void;
  isAdmin: boolean;
  isCloudActive: boolean;
  displayConfig: HeroDisplayConfig;
  customSlides: HeroCustomSlideRecord[];
  onSaveDisplayConfig: (config: HeroDisplayConfig) => Promise<void>;
  onUploadCustomSlide: (payload: {
    alt: string;
    imageDataUrl: string;
    objectPosition: string;
  }) => Promise<HeroCustomSlideRecord>;
  onDeleteCustomSlide: (slideId: string, slideAlt: string) => Promise<void>;
}

interface SlideshowState {
  playlist: ManagedHeroSlide[];
  currentIndex: number;
  previousSlide: ManagedHeroSlide | null;
  cycleKey: number;
}

const FOCAL_GRID_PRESETS: ReadonlyArray<{
  label: string;
  posX: number;
  posY: number;
}> = [
  { label: 'Trên - Trái', posX: 20, posY: 18 },
  { label: 'Trên - Giữa', posX: 50, posY: 18 },
  { label: 'Trên - Phải', posX: 80, posY: 18 },
  { label: 'Giữa - Trái', posX: 20, posY: 50 },
  { label: 'Chính giữa', posX: 50, posY: 50 },
  { label: 'Giữa - Phải', posX: 80, posY: 50 },
  { label: 'Dưới - Trái', posX: 20, posY: 82 },
  { label: 'Dưới - Giữa', posX: 50, posY: 82 },
  { label: 'Dưới - Phải', posX: 80, posY: 82 },
];

const GLASS_QUICK_PRESETS: ReadonlyArray<{
  label: string;
  glassBlurPx: number;
  glassOpacity: number;
  scrimOpacity: number;
}> = [
  { label: 'Trong nhẹ', glassBlurPx: 10, glassOpacity: 64, scrimOpacity: 16 },
  { label: 'Cân bằng', glassBlurPx: 14, glassOpacity: 80, scrimOpacity: 24 },
  { label: 'Kính dày rõ chữ', glassBlurPx: 20, glassOpacity: 90, scrimOpacity: 32 },
];

export function OverviewHeroBanner({
  totalTasks,
  completionRate,
  selectedLeader,
  leaderCounts,
  onSelectLeader,
  isAdmin,
  isCloudActive,
  displayConfig,
  customSlides,
  onSaveDisplayConfig,
  onUploadCustomSlide,
  onDeleteCustomSlide,
}: OverviewHeroBannerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusSlideIdRef = useRef<string | null>(null);

  // Admin WYSIWYG customization state (draft-only until Save)
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [draftConfig, setDraftConfig] = useState<HeroDisplayConfig>(displayConfig);
  const [savingConfig, setSavingConfig] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Photo gallery upload & deletion states
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [galleryFeedback, setGalleryFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmDeleteCustomSlide, setConfirmDeleteCustomSlide] =
    useState<ManagedHeroSlide | null>(null);
  const [deletingCustomId, setDeletingCustomId] = useState<string | null>(null);

  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [failedSrcs, setFailedSrcs] = useState<Record<string, true>>({});

  // Close editor immediately if user switches away from Admin role
  useEffect(() => {
    if (!isAdmin && isEditorOpen) {
      setIsEditorOpen(false);
      setSaveError(null);
      setGalleryFeedback(null);
      setConfirmDeleteCustomSlide(null);
    }
  }, [isAdmin, isEditorOpen]);

  // Keep draft synchronized with remote saved config when editor is closed
  useEffect(() => {
    if (!isEditorOpen) {
      setDraftConfig({
        ...displayConfig,
        slideCrops: { ...displayConfig.slideCrops },
        hiddenSlideIds: [...displayConfig.hiddenSlideIds],
      });
    }
  }, [displayConfig, isEditorOpen]);

  const effectiveConfig = isAdmin && isEditorOpen ? draftConfig : displayConfig;

  const activeGallerySlides = useMemo(
    () => resolveActiveHeroSlides(customSlides, effectiveConfig.hiddenSlideIds),
    [customSlides, effectiveConfig.hiddenSlideIds]
  );

  const hiddenBuiltInSlides = useMemo(() => {
    const hiddenSet = new Set(effectiveConfig.hiddenSlideIds);
    return OVERVIEW_HERO_SLIDES.filter((s) => hiddenSet.has(s.id));
  }, [effectiveConfig.hiddenSlideIds]);

  const [slideState, setSlideState] = useState<SlideshowState>(() => ({
    playlist: shuffleHeroSlides(
      resolveActiveHeroSlides(customSlides, displayConfig.hiddenSlideIds)
    ) as ManagedHeroSlide[],
    currentIndex: 0,
    previousSlide: null,
    cycleKey: 0,
  }));

  // Keep slideshow playlist synchronized when slides are uploaded, hidden, deleted, or restored
  useEffect(() => {
    setSlideState((prev) => {
      const activeById = new Map(activeGallerySlides.map((s) => [s.id, s]));
      const currentActiveId = prev.playlist[prev.currentIndex]?.id;

      // Preserve existing order for surviving slides so editing never causes jarring jumps
      const preserved: ManagedHeroSlide[] = [];
      const seen = new Set<string>();
      for (const item of prev.playlist) {
        const fresh = activeById.get(item.id);
        if (fresh) {
          preserved.push(fresh);
          seen.add(fresh.id);
        }
      }

      // Add newly uploaded or restored slides
      const newlyAdded = activeGallerySlides.filter((s) => !seen.has(s.id));
      const nextPlaylist =
        newlyAdded.length > 0 ? [...newlyAdded, ...preserved] : preserved;
      const safePlaylist =
        nextPlaylist.length > 0 ? nextPlaylist : activeGallerySlides;

      // Check if an upload requested immediate preview focus
      const pendingFocusId = pendingFocusSlideIdRef.current;
      if (pendingFocusId) {
        const focusIdx = safePlaylist.findIndex((s) => s.id === pendingFocusId);
        if (focusIdx !== -1) {
          pendingFocusSlideIdRef.current = null;
          return {
            playlist: safePlaylist,
            currentIndex: focusIdx,
            previousSlide: prev.playlist[prev.currentIndex] ?? null,
            cycleKey: prev.cycleKey + 1,
          };
        }
      }

      // Check if playlist composition actually changed
      const sameLength = safePlaylist.length === prev.playlist.length;
      const sameOrder =
        sameLength &&
        safePlaylist.every(
          (s, idx) =>
            s.id === prev.playlist[idx]?.id &&
            s.src === prev.playlist[idx]?.src &&
            s.alt === prev.playlist[idx]?.alt
        );
      if (sameOrder) return prev;

      const keptIdx = currentActiveId
        ? safePlaylist.findIndex((s) => s.id === currentActiveId)
        : -1;
      const nextIndex =
        keptIdx !== -1
          ? keptIdx
          : Math.min(prev.currentIndex, Math.max(0, safePlaylist.length - 1));

      return {
        playlist: safePlaylist,
        currentIndex: nextIndex,
        previousSlide: null,
        cycleKey: prev.cycleKey + 1,
      };
    });
  }, [activeGallerySlides]);

  const { playlist, currentIndex, previousSlide, cycleKey } = slideState;
  const activeSlide = playlist[currentIndex] ?? activeGallerySlides[0];
  const nextSlide = playlist[(currentIndex + 1) % Math.max(1, playlist.length)];
  const isAnimating = !isEditorOpen && isTabVisible && playlist.length > 1;

  const activeCrop = useMemo(
    () => resolveSlideCrop(activeSlide, effectiveConfig),
    [activeSlide, effectiveConfig]
  );

  const prevCrop = useMemo(
    () => (previousSlide ? resolveSlideCrop(previousSlide, effectiveConfig) : null),
    [previousSlide, effectiveConfig]
  );

  const activeSlideCustomized = useMemo(
    () => isSlideCropCustomized(activeSlide, effectiveConfig),
    [activeSlide, effectiveConfig]
  );

  const customizedSlideCount = useMemo(
    () =>
      activeGallerySlides.filter((s) => isSlideCropCustomized(s, effectiveConfig))
        .length,
    [activeGallerySlides, effectiveConfig]
  );

  const hasUnsavedChanges = useMemo(
    () => !areHeroDisplayConfigsEqual(draftConfig, displayConfig),
    [draftConfig, displayConfig]
  );

  const advanceSlide = useCallback(
    (direction: 1 | -1) => {
      setSlideState((prev) => {
        const total = prev.playlist.length;
        if (total <= 1) return prev;

        const current = prev.playlist[prev.currentIndex] ?? null;
        if (direction === 1) {
          if (prev.currentIndex + 1 < total) {
            return {
              playlist: prev.playlist,
              currentIndex: prev.currentIndex + 1,
              previousSlide: current,
              cycleKey: prev.cycleKey + 1,
            };
          }
          return {
            playlist: shuffleHeroSlides(
              activeGallerySlides,
              current?.id
            ) as ManagedHeroSlide[],
            currentIndex: 0,
            previousSlide: current,
            cycleKey: prev.cycleKey + 1,
          };
        }

        const prevIndex = (prev.currentIndex - 1 + total) % total;
        return {
          playlist: prev.playlist,
          currentIndex: prevIndex,
          previousSlide: current,
          cycleKey: prev.cycleKey + 1,
        };
      });
    },
    [activeGallerySlides]
  );

  const jumpToPlaylistIndex = useCallback((targetIndex: number) => {
    setSlideState((prev) => {
      if (
        targetIndex < 0 ||
        targetIndex >= prev.playlist.length ||
        targetIndex === prev.currentIndex
      ) {
        return prev;
      }
      return {
        playlist: prev.playlist,
        currentIndex: targetIndex,
        previousSlide: prev.playlist[prev.currentIndex] ?? null,
        cycleKey: prev.cycleKey + 1,
      };
    });
  }, []);

  const jumpToSlideById = useCallback((slideId: string) => {
    setSlideState((prev) => {
      const idx = prev.playlist.findIndex((s) => s.id === slideId);
      if (idx === -1 || idx === prev.currentIndex) return prev;
      return {
        playlist: prev.playlist,
        currentIndex: idx,
        previousSlide: prev.playlist[prev.currentIndex] ?? null,
        cycleKey: prev.cycleKey + 1,
      };
    });
  }, []);

  // Pause auto-advance & motion when browser tab is hidden
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // 10-second auto-advance timer (resets cleanly on dot clicks or editor close)
  useEffect(() => {
    if (!isAnimating) return;
    const timer = window.setTimeout(() => {
      advanceSlide(1);
    }, HERO_SLIDE_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [isAnimating, cycleKey, advanceSlide]);

  // Preload the upcoming photo so crossfade is instant with zero blank frame
  useEffect(() => {
    if (!nextSlide?.src || failedSrcs[nextSlide.src]) return;
    const preloader = new Image();
    preloader.referrerPolicy = 'no-referrer';
    preloader.src = nextSlide.src;
  }, [nextSlide?.src, failedSrcs]);

  const handleImageError = useCallback(
    (src: string) => {
      setFailedSrcs((prev) => {
        if (prev[src]) return prev;
        const next = { ...prev, [src]: true as const };
        if (Object.keys(next).length < activeGallerySlides.length) {
          window.setTimeout(() => advanceSlide(1), 50);
        }
        return next;
      });
    },
    [advanceSlide, activeGallerySlides.length]
  );

  const handleToggleEditor = () => {
    if (!isAdmin) return;
    if (isEditorOpen) {
      setDraftConfig({
        ...displayConfig,
        slideCrops: { ...displayConfig.slideCrops },
        hiddenSlideIds: [...displayConfig.hiddenSlideIds],
      });
      setSaveError(null);
      setGalleryFeedback(null);
      setConfirmDeleteCustomSlide(null);
      setIsEditorOpen(false);
    } else {
      setDraftConfig({
        ...displayConfig,
        slideCrops: { ...displayConfig.slideCrops },
        hiddenSlideIds: [...displayConfig.hiddenSlideIds],
      });
      setSaveError(null);
      setGalleryFeedback(null);
      setConfirmDeleteCustomSlide(null);
      setIsEditorOpen(true);
    }
  };

  const updateCurrentSlideCrop = (patch: Partial<HeroSlideCropConfig>) => {
    if (!activeSlide) return;
    setDraftConfig((prev) => {
      const current = resolveSlideCrop(activeSlide, prev);
      const nextCrop: HeroSlideCropConfig = {
        posX: patch.posX ?? current.posX,
        posY: patch.posY ?? current.posY,
        zoom: patch.zoom ?? current.zoom,
      };
      const nextCrops = { ...prev.slideCrops };
      if (isCropEqualToDefault(activeSlide, nextCrop)) {
        delete nextCrops[activeSlide.id];
      } else {
        nextCrops[activeSlide.id] = nextCrop;
      }
      return {
        ...prev,
        slideCrops: nextCrops,
      };
    });
  };

  const handleResetCurrentSlide = () => {
    if (!activeSlide) return;
    const def = getDefaultSlideCrop(activeSlide);
    updateCurrentSlideCrop(def);
  };

  const handleResetAllDefaults = () => {
    setDraftConfig({
      ...DEFAULT_HERO_DISPLAY_CONFIG,
      slideCrops: {},
      hiddenSlideIds: [],
    });
    setGalleryFeedback({
      type: 'success',
      message:
        'Đã đặt bản nháp về mặc định (gồm cả 24 ảnh gốc). Bấm "Lưu cấu hình chung" để áp dụng.',
    });
  };

  const handleHideBuiltInSlide = (slide: ManagedHeroSlide) => {
    if (slide.isCustom) return;
    if (activeGallerySlides.length <= 1) {
      setGalleryFeedback({
        type: 'error',
        message: 'Cần giữ lại tối thiểu 1 ảnh đang chiếu trong khung Tổng quan.',
      });
      return;
    }
    setDraftConfig((prev) => {
      if (prev.hiddenSlideIds.includes(slide.id)) return prev;
      const nextHidden = [...prev.hiddenSlideIds, slide.id].sort();
      return {
        ...prev,
        hiddenSlideIds: nextHidden,
      };
    });
    setGalleryFeedback({
      type: 'success',
      message: `Đã gỡ "${slide.alt}" khỏi bản nháp trình chiếu (có thể khôi phục bất kỳ lúc nào; bấm "Lưu cấu hình chung" để áp dụng).`,
    });
  };

  const handleRestoreBuiltInSlide = (slideId: string) => {
    pendingFocusSlideIdRef.current = slideId;
    setDraftConfig((prev) => ({
      ...prev,
      hiddenSlideIds: prev.hiddenSlideIds.filter((id) => id !== slideId),
    }));
    setGalleryFeedback({
      type: 'success',
      message: 'Đã khôi phục ảnh mặc định vào bản nháp. Bấm "Lưu cấu hình chung" để lưu.',
    });
  };

  const handleRestoreAllBuiltInSlides = () => {
    setDraftConfig((prev) => ({
      ...prev,
      hiddenSlideIds: [],
    }));
    setGalleryFeedback({
      type: 'success',
      message: 'Đã khôi phục toàn bộ 24 ảnh mặc định vào bản nháp. Bấm "Lưu cấu hình chung" để lưu.',
    });
  };

  const handleRequestRemoveSlide = (slide: ManagedHeroSlide) => {
    if (activeGallerySlides.length <= 1) {
      setGalleryFeedback({
        type: 'error',
        message: 'Cần giữ lại tối thiểu 1 ảnh đang chiếu trong khung Tổng quan.',
      });
      return;
    }
    if (slide.isCustom) {
      setConfirmDeleteCustomSlide(slide);
      setGalleryFeedback(null);
    } else {
      handleHideBuiltInSlide(slide);
    }
  };

  const handleConfirmDeleteCustomSlide = async () => {
    if (!confirmDeleteCustomSlide || deletingCustomId) return;
    const target = confirmDeleteCustomSlide;
    if (activeGallerySlides.length <= 1) {
      setConfirmDeleteCustomSlide(null);
      setGalleryFeedback({
        type: 'error',
        message: 'Cần giữ lại tối thiểu 1 ảnh đang chiếu trong khung Tổng quan.',
      });
      return;
    }
    setDeletingCustomId(target.id);
    setGalleryFeedback(null);
    try {
      await onDeleteCustomSlide(target.id, target.alt);
      setDraftConfig((prev) => {
        if (!prev.slideCrops[target.id]) return prev;
        const nextCrops = { ...prev.slideCrops };
        delete nextCrops[target.id];
        return { ...prev, slideCrops: nextCrops };
      });
      setConfirmDeleteCustomSlide(null);
      setGalleryFeedback({
        type: 'success',
        message: `Đã xóa ảnh tải lên "${target.alt}".`,
      });
    } catch (err) {
      setGalleryFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Không thể xóa ảnh tải lên lúc này.',
      });
    } finally {
      setDeletingCustomId(null);
    }
  };

  const handleUploadFilesChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';

    const remainingSlots = HERO_DISPLAY_LIMITS.maxCustomSlides - customSlides.length;
    if (remainingSlots <= 0) {
      setGalleryFeedback({
        type: 'error',
        message: `Đã đạt giới hạn tối đa ${HERO_DISPLAY_LIMITS.maxCustomSlides} ảnh tải lên. Hãy xóa bớt ảnh cũ trước khi tải thêm.`,
      });
      return;
    }

    const batch = files.slice(0, remainingSlots);
    setUploadingPhotos(true);
    setGalleryFeedback(null);
    let uploadedCount = 0;
    let lastUploadedId: string | null = null;
    const errors: string[] = [];

    try {
      for (const file of batch) {
        try {
          const compressed = await compressImageFileForHero(file);
          const created = await onUploadCustomSlide(compressed);
          uploadedCount += 1;
          lastUploadedId = created.id;
        } catch (err) {
          errors.push(
            `${file.name}: ${
              err instanceof Error ? err.message : 'Không thể xử lý ảnh.'
            }`
          );
        }
      }

      if (lastUploadedId) {
        pendingFocusSlideIdRef.current = lastUploadedId;
      }

      if (uploadedCount > 0 && errors.length === 0) {
        const skippedMsg =
          files.length > batch.length
            ? ` (đã bỏ qua ${files.length - batch.length} tệp do chạm mức tối đa ${HERO_DISPLAY_LIMITS.maxCustomSlides} ảnh tải lên)`
            : '';
        setGalleryFeedback({
          type: 'success',
          message: `Đã tải thêm ${uploadedCount} ảnh mới và đồng bộ vào trình chiếu${skippedMsg}.`,
        });
      } else if (uploadedCount > 0 && errors.length > 0) {
        setGalleryFeedback({
          type: 'error',
          message: `Đã tải ${uploadedCount} ảnh, nhưng có ${errors.length} ảnh lỗi: ${errors[0]}`,
        });
      } else if (errors.length > 0) {
        setGalleryFeedback({
          type: 'error',
          message: errors[0],
        });
      }
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleSave = async () => {
    if (!isAdmin || savingConfig || !hasUnsavedChanges) return;
    setSavingConfig(true);
    setSaveError(null);
    try {
      await onSaveDisplayConfig(draftConfig);
      setIsEditorOpen(false);
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Không thể lưu cấu hình hiển thị lúc này.'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const scrimBase = effectiveConfig.scrimOpacity / 100;
  const scrimTop = Number(Math.min(0.82, scrimBase * 1.0).toFixed(3));
  const scrimMid = Number(Math.min(0.65, scrimBase * 0.35).toFixed(3));
  const scrimBottom = Number(Math.min(0.88, scrimBase * 1.28).toFixed(3));

  const headerStyle = {
    '--hero-glass-blur': `${effectiveConfig.glassBlurPx}px`,
    '--hero-glass-opacity': Number((effectiveConfig.glassOpacity / 100).toFixed(2)),
  } as CSSProperties;

  const activeImgStyle = {
    objectPosition: `${activeCrop.posX}% ${activeCrop.posY}%`,
    transformOrigin: `${activeCrop.posX}% ${activeCrop.posY}%`,
    '--slide-zoom': activeCrop.zoom,
    ...(isEditorOpen ? {} : { animationPlayState: isAnimating ? 'running' : 'paused' }),
  } as CSSProperties;

  const prevImgStyle = prevCrop
    ? ({
        objectPosition: `${prevCrop.posX}% ${prevCrop.posY}%`,
        transformOrigin: `${prevCrop.posX}% ${prevCrop.posY}%`,
        '--slide-zoom': prevCrop.zoom,
      } as CSSProperties)
    : undefined;

  const canDeleteMoreSlides = activeGallerySlides.length > 1;
  const canUploadMoreSlides =
    customSlides.length < HERO_DISPLAY_LIMITS.maxCustomSlides;

  return (
    <>
      <header
        style={headerStyle}
        className="relative overflow-hidden rounded-[1.125rem] border border-[#CBD5E1] bg-gradient-to-br from-[#1E293B] via-[#27364B] to-[#1E293B] shadow-[0_18px_38px_-16px_rgba(15,23,42,0.28)] min-h-[268px] sm:min-h-[388px] lg:min-h-[416px] p-4 sm:p-7 pb-10 sm:pb-12 flex flex-col justify-between gap-4 sm:gap-6"
      >
        {/* Top Institutional Accent Bar */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 z-20 h-[3.5px] bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]"
        />

        {/* Layer 0: Background Slideshow with Crossfade + Subtle Zoom */}
        <div
          aria-hidden="true"
          className="absolute inset-0 z-0 overflow-hidden select-none pointer-events-none"
        >
          {!isEditorOpen && previousSlide && !failedSrcs[previousSlide.src] && (
            <img
              src={previousSlide.src}
              alt=""
              referrerPolicy="no-referrer"
              decoding="async"
              style={prevImgStyle}
              className="absolute inset-0 w-full h-full object-cover hero-slide-prev-img"
            />
          )}

          {activeSlide && !failedSrcs[activeSlide.src] && (
            <img
              key={isEditorOpen ? `edit-${activeSlide.id}` : `${activeSlide.id}-${cycleKey}`}
              src={activeSlide.src}
              alt={activeSlide.alt}
              referrerPolicy="no-referrer"
              loading="eager"
              decoding="async"
              onError={() => handleImageError(activeSlide.src)}
              style={activeImgStyle}
              className={`absolute inset-0 w-full h-full object-cover ${
                isEditorOpen ? 'hero-slide-editing-img' : 'hero-slide-active-img'
              }`}
            />
          )}

          {/* Adjustable Edge Contrast Scrim */}
          <div
            className="absolute inset-0 transition-opacity duration-200"
            style={{
              backgroundImage: `linear-gradient(180deg, rgba(15, 23, 42, ${scrimTop}) 0%, rgba(15, 23, 42, ${scrimMid}) 50%, rgba(15, 23, 42, ${scrimBottom}) 100%)`,
            }}
          />
        </div>

        {/* Layer 1: Light Frosted-Glass Executive Content */}
        <div className="relative z-10 flex-1 flex flex-col justify-between gap-4 sm:gap-6">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 sm:gap-4">
            {/* Frosted-Glass Title Panel */}
            <div className="hero-glass-surface rounded-2xl px-3.5 py-3 sm:px-5 sm:py-4 w-fit max-w-full">
              <div className="text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-[#991B1B]">
                Đảng bộ tỉnh Quảng Trị · Đảng ủy xã Hướng Lập
              </div>
              <h1 className="text-lg sm:text-[26px] font-extrabold tracking-tight text-[#09090B] mt-0.5 sm:mt-1 leading-snug">
                Tổng quan thực hiện nhiệm vụ
              </h1>
            </div>

            {/* Frosted-Glass Compact Executive Completion Meter */}
            <div className="hero-glass-surface rounded-2xl flex flex-nowrap items-center justify-between gap-3.5 sm:gap-4 px-3.5 py-2.5 sm:px-5 sm:py-3.5 w-full lg:w-auto shrink-0">
              <div className="pr-3.5 sm:pr-4 border-r border-[#CBD5E1]/90 shrink-0">
                <div className="text-[11px] sm:text-[11.5px] font-bold uppercase tracking-wider text-[#334155] whitespace-nowrap">
                  Tổng nhiệm vụ
                </div>
                <div className="font-mono text-xl sm:text-2xl font-extrabold tabular-nums text-[#09090B] mt-0.5">
                  {totalTasks}
                </div>
              </div>
              <div className="flex-1 min-w-0 sm:min-w-[156px]">
                <div className="flex items-baseline justify-between gap-2 sm:gap-3">
                  <span className="text-[11px] sm:text-[11.5px] font-bold uppercase tracking-wider text-[#334155] whitespace-nowrap">
                    Tỷ lệ hoàn thành
                  </span>
                  <span className="font-mono text-base sm:text-lg font-extrabold tabular-nums text-[#166534] shrink-0">
                    {completionRate}%
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full rounded-sm bg-[#CBD5E1]/80 overflow-hidden">
                  <div
                    style={{ width: `${completionRate}%` }}
                    className="h-full bg-gradient-to-r from-[#15803D] to-[#16A34A] transition-all duration-300"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Row: Standing Leader Scope Switcher (Left) + Admin Customize Trigger (Right) */}
          <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-2.5 sm:gap-3">
            <div className="hero-glass-surface rounded-2xl px-3 py-2 sm:px-3.5 sm:py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 w-full xl:w-auto max-w-full min-w-0">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#334155] shrink-0 whitespace-nowrap">
                Thường trực phụ trách:
              </span>
              <ScrollableSegmentedTrack
                activeKey={selectedLeader}
                role="group"
                aria-label="Phân loại theo đồng chí Thường trực chủ trì"
                className="hero-glass-track w-full sm:w-auto sm:flex-initial"
              >
                <button
                  type="button"
                  aria-pressed={selectedLeader === ''}
                  onClick={() => onSelectLeader('')}
                  className={`segmented-3d-btn px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap ${
                    selectedLeader === ''
                      ? 'segmented-3d-btn-active'
                      : 'segmented-3d-btn-idle'
                  }`}
                >
                  Tất cả <span className="font-mono tabular-nums ml-1">{leaderCounts['']}</span>
                </button>
                {STANDING_LEADERS.map((leader) => (
                  <button
                    key={leader}
                    type="button"
                    aria-pressed={selectedLeader === leader}
                    onClick={() => onSelectLeader(leader)}
                    className={`segmented-3d-btn px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-sm whitespace-nowrap ${
                      selectedLeader === leader
                        ? 'segmented-3d-btn-active'
                        : 'segmented-3d-btn-idle'
                    }`}
                  >
                    {leader}{' '}
                    <span className="font-mono tabular-nums ml-1">
                      {leaderCounts[leader] ?? 0}
                    </span>
                  </button>
                ))}
              </ScrollableSegmentedTrack>
            </div>

            {isAdmin && (
              <div className="flex items-center justify-end shrink-0 self-end xl:self-auto">
                <button
                  type="button"
                  onClick={handleToggleEditor}
                  aria-expanded={isEditorOpen}
                  aria-label="Tùy chỉnh độ mờ kính, căn chỉnh và quản lý ảnh nền dành cho Quản trị viên"
                  className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-bold border transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer shadow-sm ${
                    isEditorOpen
                      ? 'bg-[#991B1B] text-white border-[#7F1D1D]'
                      : 'hero-glass-surface text-[#991B1B] border-white/75 hover:bg-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Tùy chỉnh</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Standard Web Carousel Pagination Dots (Centered Along Bottom Edge) */}
        {playlist.length > 1 && (
          <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-4 pointer-events-none">
            <div
              role="tablist"
              aria-label="Chọn ảnh nền trình chiếu xã Hướng Lập"
              className="hero-carousel-dots-wrap pointer-events-auto inline-flex items-center gap-0.5 max-w-full overflow-x-auto rounded-full bg-[#0F172A]/42 backdrop-blur-md border border-white/15 px-2.5 py-1 shadow-[0_4px_14px_rgba(15,23,42,0.28)]"
            >
              {playlist.map((slide, idx) => {
                const isActive = idx === currentIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-current={isActive ? 'true' : undefined}
                    aria-label={`Ảnh ${idx + 1}/${playlist.length}: ${slide.alt}`}
                    title={`${idx + 1}/${playlist.length} · ${slide.alt}`}
                    onClick={() => jumpToPlaylistIndex(idx)}
                    className="group p-1 inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90 rounded-full"
                  >
                    <span
                      className={`block h-2 rounded-full transition-all duration-200 ${
                        isActive
                          ? 'w-6 bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]'
                          : 'w-2 bg-white/50 group-hover:bg-white/85'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom Edge 10-Second Visual Rhythm Bar */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 z-20 h-[2.5px] bg-white/20 overflow-hidden pointer-events-none"
        >
          <div
            key={`progress-${cycleKey}`}
            style={{
              animationPlayState: isAnimating ? 'running' : 'paused',
            }}
            className="h-full w-full bg-gradient-to-r from-[#F59E0B] via-[#DC2626] to-[#991B1B] hero-slide-progress-bar"
          />
        </div>
      </header>

      {/* Admin-Only Live WYSIWYG Glass, Per-Slide Framing & Photo Library Panel */}
      {isAdmin && isEditorOpen && (
        <section
          aria-label="Bảng tùy chỉnh hiệu ứng kính mờ, căn chỉnh và kho ảnh nền"
          className="card-panel p-5 sm:p-6 bg-white space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
            <div>
              <h2 className="text-base font-extrabold text-[#09090B]">
                Tùy chỉnh hiệu ứng kính mờ, căn chỉnh & kho ảnh nền
              </h2>
              <p className="text-[13px] text-[#475569] mt-0.5">
                Trình chiếu đang tạm dừng để xem trước trực tiếp ở khung phía trên ·{' '}
                {isCloudActive
                  ? 'Khi bấm Lưu sẽ đồng bộ Firestore cho toàn bộ tài khoản'
                  : 'Đang ở chế độ xem thử cục bộ (lưu trên trình duyệt này)'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggleEditor}
              aria-label="Đóng bảng tùy chỉnh"
              className="btn-3d-secondary px-3 py-1.5 text-xs gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Column 1: Frosted Glass & Backdrop Scrim Controls */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#991B1B]">
                  1. Độ mờ thẻ kính & lớp phủ nền
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {GLASS_QUICK_PRESETS.map((preset) => {
                  const isActive =
                    draftConfig.glassBlurPx === preset.glassBlurPx &&
                    draftConfig.glassOpacity === preset.glassOpacity &&
                    draftConfig.scrimOpacity === preset.scrimOpacity;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          glassBlurPx: preset.glassBlurPx,
                          glassOpacity: preset.glassOpacity,
                          scrimOpacity: preset.scrimOpacity,
                        }))
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-[#FFF5F5] border-[#991B1B] text-[#991B1B]'
                          : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <div className="flex items-center justify-between text-[13px] mb-0.5">
                    <label htmlFor="hero-glass-blur" className="font-semibold text-[#1E293B]">
                      Độ mờ kính (Blur)
                    </label>
                    <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                      {draftConfig.glassBlurPx}px
                    </span>
                  </div>
                  <input
                    id="hero-glass-blur"
                    type="range"
                    min={HERO_DISPLAY_LIMITS.glassBlurPx.min}
                    max={HERO_DISPLAY_LIMITS.glassBlurPx.max}
                    step={1}
                    value={draftConfig.glassBlurPx}
                    style={
                      getSliderTrackStyle(
                        draftConfig.glassBlurPx,
                        HERO_DISPLAY_LIMITS.glassBlurPx.min,
                        HERO_DISPLAY_LIMITS.glassBlurPx.max
                      ) as CSSProperties
                    }
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        glassBlurPx: Number(e.target.value),
                      }))
                    }
                    className="slider-modern"
                  />
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>0px (Trong suốt)</span>
                    <span>28px (Mờ sâu)</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[13px] mb-0.5">
                    <label htmlFor="hero-glass-opacity" className="font-semibold text-[#1E293B]">
                      Độ đục thẻ kính sáng
                    </label>
                    <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                      {draftConfig.glassOpacity}%
                    </span>
                  </div>
                  <input
                    id="hero-glass-opacity"
                    type="range"
                    min={HERO_DISPLAY_LIMITS.glassOpacity.min}
                    max={HERO_DISPLAY_LIMITS.glassOpacity.max}
                    step={1}
                    value={draftConfig.glassOpacity}
                    style={
                      getSliderTrackStyle(
                        draftConfig.glassOpacity,
                        HERO_DISPLAY_LIMITS.glassOpacity.min,
                        HERO_DISPLAY_LIMITS.glassOpacity.max
                      ) as CSSProperties
                    }
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        glassOpacity: Number(e.target.value),
                      }))
                    }
                    className="slider-modern"
                  />
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>35% (Xuyên nền mạnh)</span>
                    <span>96% (Rõ chữ tối đa)</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[13px] mb-0.5">
                    <label htmlFor="hero-scrim-opacity" className="font-semibold text-[#1E293B]">
                      Độ tối lớp phủ ảnh nền
                    </label>
                    <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                      {draftConfig.scrimOpacity}%
                    </span>
                  </div>
                  <input
                    id="hero-scrim-opacity"
                    type="range"
                    min={HERO_DISPLAY_LIMITS.scrimOpacity.min}
                    max={HERO_DISPLAY_LIMITS.scrimOpacity.max}
                    step={1}
                    value={draftConfig.scrimOpacity}
                    style={
                      getSliderTrackStyle(
                        draftConfig.scrimOpacity,
                        HERO_DISPLAY_LIMITS.scrimOpacity.min,
                        HERO_DISPLAY_LIMITS.scrimOpacity.max
                      ) as CSSProperties
                    }
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        scrimOpacity: Number(e.target.value),
                      }))
                    }
                    className="slider-modern"
                  />
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>0% (Sáng nguyên bản)</span>
                    <span>70% (Trầm dịu mắt)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Column 2: Per-Slide Framing (X%, Y%, Zoom + 9-Point Grid + Slide Picker) */}
            <div className="lg:col-span-7 lg:border-l lg:border-[#E2E8F0] lg:pl-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#991B1B]">
                  2. Căn chỉnh riêng từng ảnh đang chiếu
                </span>
                <span className="text-xs text-[#475569] font-medium">
                  Đã tùy chỉnh{' '}
                  <strong className="font-mono tabular-nums text-[#09090B]">
                    {customizedSlideCount}/{activeGallerySlides.length}
                  </strong>{' '}
                  ảnh
                </span>
              </div>

              {/* Slide Switcher Row */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={playlist.length <= 1}
                    onClick={() => advanceSlide(-1)}
                    aria-label="Chọn ảnh trước để căn chỉnh"
                    className="btn-3d-secondary px-2.5 py-2 text-xs whitespace-nowrap shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={playlist.length <= 1}
                    onClick={() => advanceSlide(1)}
                    aria-label="Chọn ảnh tiếp theo để căn chỉnh"
                    className="btn-3d-secondary px-2.5 py-2 text-xs whitespace-nowrap shrink-0"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <select
                  aria-label="Chọn nhanh một ảnh đang chiếu để căn chỉnh"
                  value={activeSlide.id}
                  onChange={(e) => jumpToSlideById(e.target.value)}
                  className="input-modern px-3 py-2 text-[13px] font-medium flex-1 min-w-0"
                >
                  {activeGallerySlides.map((slide, idx) => {
                    const num = String(idx + 1).padStart(2, '0');
                    const edited = isSlideCropCustomized(slide, draftConfig);
                    const tag = slide.isCustom ? ' [Tải lên]' : '';
                    return (
                      <option key={slide.id} value={slide.id}>
                        Ảnh {num}/{activeGallerySlides.length}
                        {edited ? ' ★' : ''}
                        {tag} — {slide.alt}
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  disabled={!activeSlideCustomized}
                  onClick={handleResetCurrentSlide}
                  className="btn-3d-secondary px-3 py-2 text-xs gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Đặt lại</span>
                </button>

                <button
                  type="button"
                  disabled={!canDeleteMoreSlides || deletingCustomId === activeSlide.id}
                  onClick={() => handleRequestRemoveSlide(activeSlide)}
                  title={
                    canDeleteMoreSlides
                      ? 'Xóa ảnh đang chiếu khỏi trình chiếu'
                      : 'Cần giữ lại tối thiểu 1 ảnh'
                  }
                  className="btn-3d-outline-crimson px-3 py-2 text-xs gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa ảnh này</span>
                </button>
              </div>

              {/* 9-Point Focal Grid + X/Y/Zoom Fine Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                <div className="sm:col-span-4 space-y-1.5">
                  <div className="text-xs font-semibold text-[#334155]">
                    Chọn nhanh 9 điểm tiêu cự
                  </div>
                  <div
                    role="group"
                    aria-label="Lưới 9 điểm căn khung ảnh"
                    className="grid grid-cols-3 gap-1.5 p-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] w-full max-w-[168px]"
                  >
                    {FOCAL_GRID_PRESETS.map((pt) => {
                      const isNear =
                        Math.abs(activeCrop.posX - pt.posX) <= 6 &&
                        Math.abs(activeCrop.posY - pt.posY) <= 6;
                      return (
                        <button
                          key={pt.label}
                          type="button"
                          title={`${pt.label} (${pt.posX}%, ${pt.posY}%)`}
                          aria-label={`Căn khung ${pt.label}`}
                          aria-pressed={isNear}
                          onClick={() =>
                            updateCurrentSlideCrop({ posX: pt.posX, posY: pt.posY })
                          }
                          className={`h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                            isNear
                              ? 'bg-[#991B1B] border-[#7F1D1D] text-white'
                              : 'bg-white border-[#CBD5E1] text-[#64748B] hover:border-[#991B1B] hover:text-[#991B1B]'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isNear ? 'bg-white' : 'bg-current'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="sm:col-span-8 space-y-2.5">
                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-0.5">
                      <label htmlFor="hero-crop-x" className="font-semibold text-[#1E293B]">
                        Căn ngang (Trái ↔ Phải)
                      </label>
                      <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                        {activeCrop.posX}%
                      </span>
                    </div>
                    <input
                      id="hero-crop-x"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={activeCrop.posX}
                      style={getSliderTrackStyle(activeCrop.posX, 0, 100) as CSSProperties}
                      onChange={(e) =>
                        updateCurrentSlideCrop({ posX: Number(e.target.value) })
                      }
                      className="slider-modern"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-0.5">
                      <label htmlFor="hero-crop-y" className="font-semibold text-[#1E293B]">
                        Căn dọc (Trên ↕ Dưới)
                      </label>
                      <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                        {activeCrop.posY}%
                      </span>
                    </div>
                    <input
                      id="hero-crop-y"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={activeCrop.posY}
                      style={getSliderTrackStyle(activeCrop.posY, 0, 100) as CSSProperties}
                      onChange={(e) =>
                        updateCurrentSlideCrop({ posY: Number(e.target.value) })
                      }
                      className="slider-modern"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-0.5">
                      <label htmlFor="hero-crop-zoom" className="font-semibold text-[#1E293B]">
                        Mức phóng to ảnh
                      </label>
                      <span className="px-2 py-0.5 rounded-md bg-[#FFF5F5] border border-[#F3C6C6] font-mono text-xs tabular-nums font-bold text-[#991B1B]">
                        {activeCrop.zoom.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      id="hero-crop-zoom"
                      type="range"
                      min={HERO_DISPLAY_LIMITS.zoom.min}
                      max={HERO_DISPLAY_LIMITS.zoom.max}
                      step={0.05}
                      value={activeCrop.zoom}
                      style={
                        getSliderTrackStyle(
                          activeCrop.zoom,
                          HERO_DISPLAY_LIMITS.zoom.min,
                          HERO_DISPLAY_LIMITS.zoom.max
                        ) as CSSProperties
                      }
                      onChange={(e) =>
                        updateCurrentSlideCrop({ zoom: Number(e.target.value) })
                      }
                      className="slider-modern"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Photo Library Manager (Upload from Computer, Delete Any Photo, Restore Built-ins) */}
          <div className="pt-5 border-t border-[#E2E8F0] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#991B1B]">
                  3. Quản lý kho ảnh trình chiếu (Tải thêm & xóa ảnh)
                </div>
                <p className="text-xs text-[#475569] mt-1 font-medium">
                  Đang chiếu{' '}
                  <strong className="font-mono tabular-nums text-[#09090B]">
                    {activeGallerySlides.length}
                  </strong>{' '}
                  ảnh · Ảnh tải lên{' '}
                  <strong className="font-mono tabular-nums text-[#09090B]">
                    {customSlides.length}/{HERO_DISPLAY_LIMITS.maxCustomSlides}
                  </strong>
                  {hiddenBuiltInSlides.length > 0 && (
                    <>
                      {' '}
                      · Đã gỡ{' '}
                      <strong className="font-mono tabular-nums text-[#09090B]">
                        {hiddenBuiltInSlides.length}
                      </strong>{' '}
                      ảnh mặc định
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  onChange={handleUploadFilesChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingPhotos || !canUploadMoreSlides}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-3d-primary px-3.5 py-2 text-xs gap-1.5 whitespace-nowrap shrink-0"
                >
                  {uploadingPhotos ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {uploadingPhotos ? 'Đang nén & tải ảnh…' : 'Tải ảnh từ máy'}
                  </span>
                </button>
              </div>
            </div>

            {/* Inline Delete Confirmation for Custom Uploaded Photo */}
            {confirmDeleteCustomSlide && (
              <div
                role="alert"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA]"
              >
                <div className="text-[13px] text-[#7F1D1D]">
                  Xóa vĩnh viễn ảnh tải lên{' '}
                  <strong className="font-bold">"{confirmDeleteCustomSlide.alt}"</strong>{' '}
                  khỏi hệ thống?
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={deletingCustomId !== null}
                    onClick={() => setConfirmDeleteCustomSlide(null)}
                    className="btn-3d-secondary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={deletingCustomId !== null}
                    onClick={handleConfirmDeleteCustomSlide}
                    className="btn-3d-danger px-3 py-1.5 text-xs gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {deletingCustomId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>{deletingCustomId ? 'Đang xóa…' : 'Xác nhận xóa'}</span>
                  </button>
                </div>
              </div>
            )}

            {galleryFeedback && (
              <div
                role={galleryFeedback.type === 'error' ? 'alert' : 'status'}
                className={`px-3.5 py-2.5 rounded-xl border text-[13px] font-medium ${
                  galleryFeedback.type === 'error'
                    ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                    : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                }`}
              >
                {galleryFeedback.message}
              </div>
            )}

            {/* Active Gallery Thumbnail Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
              {activeGallerySlides.map((slide, idx) => {
                const isSelected = slide.id === activeSlide.id;
                const crop = resolveSlideCrop(slide, draftConfig);
                const isEdited = isSlideCropCustomized(slide, draftConfig);
                return (
                  <div
                    key={slide.id}
                    className={`group relative rounded-lg overflow-hidden border transition-all ${
                      isSelected
                        ? 'border-[#991B1B] ring-2 ring-[#991B1B] ring-offset-1'
                        : 'border-[#CBD5E1] hover:border-[#64748B]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => jumpToSlideById(slide.id)}
                      aria-label={`Chọn xem trước ảnh ${idx + 1}: ${slide.alt}`}
                      className="block w-full aspect-[16/10] bg-[#1E293B] overflow-hidden cursor-pointer focus-visible:outline-none"
                    >
                      <img
                        src={slide.src}
                        alt={slide.alt}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        style={{ objectPosition: `${crop.posX}% ${crop.posY}%` }}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    </button>

                    {/* Subtle Index / Source Marker */}
                    <span className="pointer-events-none absolute left-1.5 bottom-1 px-1.5 py-0.5 rounded bg-[#0F172A]/75 text-[10px] font-mono tabular-nums font-bold text-white">
                      {String(idx + 1).padStart(2, '0')}
                      {slide.isCustom ? ' · Mới' : ''}
                      {isEdited ? ' ★' : ''}
                    </span>

                    {/* Compact Delete Trigger */}
                    <button
                      type="button"
                      disabled={!canDeleteMoreSlides || deletingCustomId === slide.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRequestRemoveSlide(slide);
                      }}
                      aria-label={`Xóa ảnh ${slide.alt}`}
                      title={
                        canDeleteMoreSlides
                          ? slide.isCustom
                            ? 'Xóa ảnh tải lên'
                            : 'Gỡ ảnh mặc định khỏi trình chiếu'
                          : 'Cần giữ lại tối thiểu 1 ảnh'
                      }
                      className="absolute top-1 right-1 w-6 h-6 rounded-md bg-[#0F172A]/75 text-white hover:bg-[#DC2626] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Restorable Hidden Built-In Photos Bar */}
            {hiddenBuiltInSlides.length > 0 && (
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#334155]">
                    Ảnh mặc định đã gỡ ({hiddenBuiltInSlides.length}) — bấm để khôi phục lại:
                  </span>
                  <button
                    type="button"
                    onClick={handleRestoreAllBuiltInSlides}
                    className="btn-3d-secondary px-2.5 py-1 text-xs gap-1 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Khôi phục tất cả ảnh mặc định</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hiddenBuiltInSlides.map((slide) => (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => handleRestoreBuiltInSlide(slide.id)}
                      title={`Khôi phục: ${slide.alt}`}
                      className="group relative w-20 aspect-[16/10] rounded-lg overflow-hidden border border-[#CBD5E1] hover:border-[#991B1B] cursor-pointer"
                    >
                      <img
                        src={slide.src}
                        alt={slide.alt}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-cover opacity-65 group-hover:opacity-100 transition-opacity"
                      />
                      <span className="absolute inset-0 bg-[#0F172A]/35 group-hover:bg-[#991B1B]/45 flex items-center justify-center text-[10px] font-bold text-white transition-colors">
                        Khôi phục
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {saveError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[13px] font-medium text-[#991B1B]"
            >
              {saveError}
            </div>
          )}

          {/* Footer Action Row */}
          <div className="pt-4 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleResetAllDefaults}
              className="btn-3d-secondary px-3.5 py-2 text-xs gap-1.5 self-start whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Khôi phục toàn bộ mặc định</span>
            </button>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingConfig}
                onClick={handleToggleEditor}
                className="btn-3d-secondary px-4 py-2 text-sm whitespace-nowrap shrink-0"
              >
                Hủy thay đổi
              </button>
              <button
                type="button"
                disabled={savingConfig || !hasUnsavedChanges}
                onClick={handleSave}
                className="btn-3d-primary px-4 py-2 text-sm gap-1.5 whitespace-nowrap shrink-0"
              >
                <Check className="w-4 h-4" />
                <span>
                  {savingConfig ? 'Đang lưu…' : 'Lưu cấu hình chung'}
                </span>
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
